package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
class PersonTransfers {
    private static final String ID="[1-9][0-9]{0,18}";
    record Start(@NotNull @PositiveOrZero Integer version,
                 @NotNull @Pattern(regexp=ID) String targetId,@NotNull @Pattern(regexp=ID) String receiverId,
                 @NotBlank @Size(max=80) String requestId,@NotBlank @Size(max=500) String reason) {}
    record Decision(@NotNull @Pattern(regexp="accept|reject|withdraw") String action,
                    @NotBlank @Size(max=80) String requestId,@NotBlank @Size(max=500) String reason) {}
    private record Ticket(long person,int version,long source,long target,long sender,long receiver,
                          String roles,boolean pending) {}
    private final JdbcTemplate sql;
    private final AdminAccounts accounts;
    private final People people;
    private final PointCatalog catalog;
    private final ObjectMapper json;

    PersonTransfers(JdbcTemplate sql,AdminAccounts accounts,People people,PointCatalog catalog,ObjectMapper json){
        this.sql=sql;
        this.accounts=accounts;
        this.people=people;
        this.catalog=catalog;
        this.json=json;
    }

    private static Problem invalid(){return new Problem(422,"INVALID_INPUT","请核对接收人编号、接收楼栋及双方移交权限");}
    private static Problem stale(){return new Problem(409,"TRANSFER_CONFLICT","移交已处理、已过期或档案与权限发生变化，请刷新核对");}
    private static Problem denied(){return new Problem(403,"OUT_OF_SCOPE","无权处理这项移交");}
    private static long id(String value){
        try{return Long.parseLong(value);}catch(NumberFormatException e){throw invalid();}
    }
    private void lockPerson(long person){
        if(sql.queryForList("SELECT id FROM ci_account WHERE id=? FOR UPDATE",Long.class,person).isEmpty())throw denied();
    }
    private boolean manages(long user,long area){
        return sql.queryForObject(PointCatalog.SCOPE+"SELECT COUNT(*) FROM managed WHERE id=?",Integer.class,user,area)==1;
    }
    private AdminAccounts.Profile operator(long account,long area){
        var profile=accounts.profileForAccount(account);
        return profile!=null&&profile.permissions().containsAll(List.of("campus:people:read","campus:people:transfer"))
            &&manages(account,area)?profile:null;
    }
    private String building(long area){
        var names=sql.queryForList("SELECT name FROM ci_area WHERE id=? AND kind='building'",String.class,area);
        if(names.isEmpty())throw invalid();
        return names.get(0);
    }
    private List<String> roles(People.Person p,long source){
        if(!p.editable()||!"approved".equals(p.binding())||
           p.grants().stream().anyMatch(g->id(g.areaId())!=source||!Set.of("student","inspector","worker").contains(g.role())))
            throw new Problem(409,"TRANSFER_CONFLICT","只能移交全部岗位归属同一楼栋的已审核普通人员");
        return p.grants().stream().map(People.Grant::role).sorted().toList();
    }

    // The person row serializes requests, decisions and ordinary grant edits.
    Object start(long actor,long person,Start input,boolean save) throws Exception {
        long target=id(input.targetId()),receiver=id(input.receiverId());
        if(actor==person)throw denied();
        if(receiver==actor||receiver==person)throw invalid();
        String op="startTransfer/"+person,payload=json.writeValueAsString(input);
        if(save){
            lockPerson(person);
            Object prior=catalog.receipt(actor,op,input.requestId(),payload);
            if(prior!=null)return prior;
        }
        var p=people.detail(actor,person);
        if(!p.editable())throw denied();
        long source=id(p.grants().get(0).areaId());
        var roles=roles(p,source);
        var recipient=operator(receiver,target);
        if(target==source||recipient==null)throw invalid();
        String from=building(source),to=building(target);
        if(sql.queryForObject("""
            SELECT COUNT(*) FROM ci_person_transfer WHERE person_id=? AND status='pending'
            AND created_at>UTC_TIMESTAMP(3)-INTERVAL 7 DAY AND person_version=?
            """,Integer.class,person,p.version())>0)
            throw new Problem(409,"TRANSFER_PENDING","已有待接收的移交，请先在移交记录中核对");
        var impact=people.departure(p,input.version());
        if(!save)return Map.of("source",from,"target",to,"receiver",recipient.name(),"impact",impact);
        people.requireHandedOver(impact);
        sql.update("""
            INSERT INTO ci_person_transfer(person_id,person_version,source_id,target_id,sender_id,receiver_id,roles,reason)
            VALUES(?,?,?,?,?,?,CAST(? AS JSON),?)
            """,person,p.version(),source,target,actor,receiver,json.writeValueAsString(roles),input.reason().strip());
        String ticket=sql.queryForObject("SELECT CAST(LAST_INSERT_ID() AS CHAR)",String.class);
        var result=Map.of("id",ticket,"status","pending");
        people.recordChange(actor,person,op,input.requestId(),payload,input.reason(),p.grants(),p.grants(),result);
        return result;
    }

    // Only the named parties can read the handover. Never expose the personnel number or work details.
    Object list(long actor,int page,int size){
        if(page<1||size<1||size>100)throw invalid();
        String from="""
            FROM ci_person_transfer t JOIN ci_account p ON p.id=t.person_id
            JOIN ci_area s ON s.id=t.source_id JOIN ci_area d ON d.id=t.target_id
            JOIN managed m ON m.id=IF(t.sender_id=?,s.id,d.id)
            WHERE t.sender_id=? OR t.receiver_id=?
            """;
        var items=sql.queryForList(PointCatalog.SCOPE+"""
            SELECT CAST(t.id AS CHAR) AS id,CAST(t.person_id AS CHAR) AS personId,p.display_name AS name,
              s.name AS source,d.name AS target,CAST(t.sender_id AS CHAR) AS senderId,
              CAST(t.receiver_id AS CHAR) AS receiverId,JSON_UNQUOTE(t.roles) AS jobs,
              t.reason,COALESCE(t.decision_reason,'') AS decisionReason,
              DATE_FORMAT(t.created_at,'%Y-%m-%dT%H:%i:%sZ') AS createdAt,
              CASE WHEN t.status<>'pending' THEN t.status
                   WHEN t.created_at<=UTC_TIMESTAMP(3)-INTERVAL 7 DAY THEN 'expired'
                   WHEN t.person_version<>p.version THEN 'stale' ELSE 'pending' END AS state
            """+from+" ORDER BY (state='pending') DESC,t.id DESC LIMIT ? OFFSET ?",
            actor,actor,actor,actor,size,(page-1L)*size);
        for(var item:items){
            try{item.put("roles",json.readValue((String)item.remove("jobs"),String[].class));}
            catch(java.io.IOException e){throw new IllegalStateException(e);}
        }
        long total=sql.queryForObject(PointCatalog.SCOPE+"SELECT COUNT(*) "+from,Long.class,actor,actor,actor,actor);
        return Map.of("page",page,"items",items,"total",total);
    }

    Object decide(long actor,long ticket,Decision input) throws Exception {
        boolean withdraw=input.action().equals("withdraw"),accept=input.action().equals("accept");
        var rows=sql.query("""
            SELECT person_id,person_version,source_id,target_id,sender_id,receiver_id,roles,
                   status='pending' AND created_at>UTC_TIMESTAMP(3)-INTERVAL 7 DAY
            FROM ci_person_transfer WHERE id=? FOR UPDATE
            """,(rs,n)->new Ticket(rs.getLong(1),rs.getInt(2),rs.getLong(3),rs.getLong(4),rs.getLong(5),
                    rs.getLong(6),rs.getString(7),rs.getBoolean(8)),ticket);
        if(rows.isEmpty())throw denied();
        var t=rows.get(0);
        if(actor!=(withdraw?t.sender():t.receiver())||!manages(actor,withdraw?t.source():t.target()))throw denied();
        String op=input.action()+"Transfer/"+t.person(),payload=ticket+"/"+json.writeValueAsString(input);
        Object prior=catalog.receipt(actor,op,input.requestId(),payload);
        if(prior!=null)return prior;
        if(!t.pending())throw stale();
        lockPerson(t.person());
        if(sql.queryForObject("SELECT version FROM ci_account WHERE id=?",Integer.class,t.person())!=t.version())throw stale();
        String status=accept?"accepted":withdraw?"withdrawn":"rejected";
        if(sql.update("""
            UPDATE ci_person_transfer SET status=?,decision_reason=?,decided_at=UTC_TIMESTAMP(3)
            WHERE id=? AND status='pending' AND created_at>UTC_TIMESTAMP(3)-INTERVAL 7 DAY
            """,status,input.reason().strip(),ticket)!=1)throw stale();
        if(accept){
            if(operator(t.sender(),t.source())==null)throw stale();
            var p=people.detail(t.sender(),t.person());
            var roles=roles(p,t.source());
            if(!roles.equals(Arrays.asList(json.readValue(t.roles(),String[].class))))throw stale();
            people.requireHandedOver(people.departure(p,t.version()));
            var desired=roles.stream().map(role->new People.Grant(role,Long.toString(t.target()))).toList();
            var impact=new People.Impact(desired,p.grants(),List.of(),List.of(),List.of());
            return people.replace(actor,p,impact,desired,op,input.requestId(),payload,input.reason(),status);
        }
        var result=Map.of("id",Long.toString(t.person()),"version",t.version(),"status",status);
        people.recordChange(actor,t.person(),op,input.requestId(),payload,input.reason(),List.of(),List.of(),result);
        return result;
    }
}
