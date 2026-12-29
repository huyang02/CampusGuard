package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
class People {
    private static final String ORDINARY="student|worker|inspector";
    record Create(@NotBlank @Size(max=80) String name,
                  @NotNull @Pattern(regexp="[A-Za-z0-9][A-Za-z0-9._-]{0,63}") String personNo,
                  @NotNull @Pattern(regexp="[1-9][0-9]{0,18}") String areaId,
                  @NotEmpty @Size(max=3) List<@NotNull @Pattern(regexp=ORDINARY) String> roles,
                  @NotBlank @Size(max=80) String requestId,@NotBlank @Size(max=500) String reason) {}
    record Grant(@NotNull @Pattern(regexp=ORDINARY+"|admin") String role,
                 @NotNull @Pattern(regexp="[1-9][0-9]{0,18}") String areaId) {}
    record Change(@NotNull @PositiveOrZero Integer version,
                  @NotEmpty @Size(max=100) List<@NotNull @Valid Grant> grants,
                  @NotBlank @Size(max=80) String requestId,@NotBlank @Size(max=500) String reason) {}
    record Person(String id,String name,String number,String binding,int version,String loginRole,
                  boolean editable,List<Grant> grants) {}
    record Impact(List<Grant> added,List<Grant> removed,List<String> tasks,List<String> plans,List<String> orders) {}

    private final JdbcTemplate sql;
    private final PointCatalog catalog;
    private final ObjectMapper json;

    People(JdbcTemplate sql,PointCatalog catalog,ObjectMapper json) {
        this.sql=sql;
        this.catalog=catalog;
        this.json=json;
    }

    private static final String VISIBLE="""
        FROM ci_account u
        WHERE EXISTS (SELECT 1 FROM ci_account_role r JOIN ci_account_area g ON g.account_role_id=r.id
          JOIN managed m ON m.id=g.area_id WHERE r.user_id=u.id)
        """;
    private static final String FULL="""
        u.sys_user_id IS NULL AND NOT EXISTS(
          SELECT 1 FROM ci_account_role r LEFT JOIN ci_account_area g ON g.account_role_id=r.id
          LEFT JOIN managed m ON m.id=g.area_id
          WHERE r.user_id=u.id AND (m.id IS NULL OR (r.role_code='admin' AND
            (?=0 OR EXISTS (SELECT 1 FROM ci_area a WHERE a.id=g.area_id AND a.kind='campus')))))
        """;
    static String masked(String value) {
        return value.startsWith("wx:")||value.startsWith("web:")||value.length()<5?"****":"****"+value.substring(value.length()-4);
    }

    Object list(long actor,String search,int page,int size) {
        if(page<1||size<1||size>100||search.length()>80)throw invalid("分页或查询条件有误");
        String from=VISIBLE+" AND (INSTR(u.display_name,?)>0 OR CAST(u.id AS CHAR)=?)";
        var items=sql.query(PointCatalog.SCOPE+"SELECT u.id,u.display_name,u.binding,u.person_no "+from+
            " ORDER BY (CAST(u.id AS CHAR)=?) DESC,u.id LIMIT ? OFFSET ?",(rs,n)->Map.of("id",rs.getString(1),"name",rs.getString(2),
            "binding",rs.getString(3),"number",masked(rs.getString(4))),actor,search,search,search,size,(page-1L)*size);
        long total=sql.queryForObject(PointCatalog.SCOPE+"SELECT COUNT(*) "+from,Long.class,actor,search,search);
        return Map.of("page",page,"items",items,"total",total);
    }

    Person detail(long actor,long id) {
        return detail(actor,id,false,false);
    }

    // Transfer and disable always use the ordinary scope, even for an appointing operator.
    Person grantDetail(long actor,long id,boolean appoint) {
        return detail(actor,id,false,appoint);
    }

    private Person detail(long actor,long id,boolean allowDisabledReplay,boolean appoint) {
        var grants=sql.query(PointCatalog.SCOPE+"""
            SELECT r.role_code,g.area_id FROM ci_account_role r JOIN ci_account_area g ON g.account_role_id=r.id
            JOIN managed m ON m.id=g.area_id WHERE r.user_id=? ORDER BY r.role_code,g.area_id
            """,(rs,n)->new Grant(rs.getString(1),rs.getString(2)),actor,id);
        if(grants.isEmpty())throw denied();
        var people=sql.query(PointCatalog.SCOPE+"""
            SELECT u.id,u.display_name,u.person_no,u.binding,u.version,
              IFNULL((SELECT p.login_role FROM ci_campus_password p WHERE p.user_id=u.id),''),
            """+FULL+VISIBLE+" AND u.id=?",(rs,n)->new Person(rs.getString(1),rs.getString(2),masked(rs.getString(3)),
            rs.getString(4),rs.getInt(5),rs.getString(6),actor!=id&&rs.getBoolean(7)
                &&(Set.of("approved","unbound").contains(rs.getString(4))
                    ||allowDisabledReplay&&"disabled".equals(rs.getString(4))),grants),actor,appoint?1:0,id);
        if(people.isEmpty())throw denied();
        return people.get(0);
    }

    private Problem denied(){return new Problem(403,"OUT_OF_SCOPE","无权查看或修改该人员");}
    private Problem invalid(String message){return new Problem(422,"INVALID_INPUT",message);}
    private Problem stale(){return new Problem(409,"VERSION_CONFLICT","档案已变化，请刷新并重新核对");}

    // Expand each role separately. Removing a redundant child grant must not orphan work covered by its parent.
    private static final String COVERAGE="""
        WITH RECURSIVE covered(job,area,stage) AS (
          SELECT r.job,r.area,r.stage FROM JSON_TABLE(?, '$[*]' COLUMNS(
            stage FOR ORDINALITY,NESTED PATH '$[*]' COLUMNS(
            job VARCHAR(16) PATH '$.role', area BIGINT PATH '$.areaId'))) r
          UNION DISTINCT SELECT c.job,a.id,c.stage FROM covered c JOIN ci_area a ON a.parent_id=c.area
        )
        """;

    private List<String> missing(String next,boolean disable,String role,long id,String work){
        // A legacy assignment outside today's grants must block deactivation without disclosing its ID.
        var ids=sql.queryForList(COVERAGE+" SELECT DISTINCT IF(old.area IS NULL,NULL,CAST(w.id AS CHAR)) FROM ("+work+
            ") w "+(disable?"LEFT ":"")+"JOIN covered old ON old.area=w.area AND old.job=? AND old.stage=1 "+
            "LEFT JOIN covered c ON c.area=w.area AND c.job=old.job AND c.stage=2 WHERE c.area IS NULL ORDER BY 1",
            String.class,next,id,role);
        if(ids.contains(null))throw new Problem(409,"WORK_PENDING","存在授权范围外的未移交工作，请联系上级管理员核对");
        return ids;
    }

    private Impact inspect(Person person,long version,List<Grant> desired) throws Exception {
        if(!person.editable())throw denied();
        if(person.version()!=version)throw stale();
        if(new HashSet<>(desired).size()!=desired.size())throw invalid("岗位和辖区不能重复");
        if(!person.loginRole().isEmpty()&&desired.stream().map(Grant::role).distinct().count()>1)
            throw invalid("学号账号只能选择一个岗位，可配置多个辖区");
        var added=desired.stream().filter(g->!person.grants().contains(g)).toList();
        var removed=person.grants().stream().filter(g->!desired.contains(g)).toList();
        if(added.isEmpty()&&removed.isEmpty())throw invalid("没有授权变更");
        long id=Long.parseLong(person.id());
        String stages=json.writeValueAsString(List.of(person.grants(),desired));
        boolean disable=desired.isEmpty();
        boolean inspector=disable||removed.stream().anyMatch(g->g.role().equals("inspector"));
        boolean worker=disable||removed.stream().anyMatch(g->g.role().equals("worker"));
        List<String> tasks=inspector?missing(stages,disable,"inspector",id,"""
            SELECT t.id,q.area_id AS area FROM ci_task t JOIN ci_task_point x ON x.task_id=t.id
            JOIN ci_point q ON q.id=x.point_id WHERE x.assignee_id=? AND x.status<>'inspected'
              AND t.status IN ('pending','in_progress')
            """):List.of();
        List<String> plans=inspector?missing(stages,disable,"inspector",id,"""
            SELECT id,area_id AS area FROM ci_plan WHERE owner_id=? AND status='active'
              AND end_date>=DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR)
            """):List.of();
        List<String> orders=worker?missing(stages,disable,"worker",id,"""
            SELECT w.id,q.area_id AS area FROM ci_work_order w JOIN ci_point q ON q.id=w.point_id
            WHERE w.assignee_id=? AND w.status IN ('assigned','review')
            """):List.of();
        return new Impact(added,removed,tasks,plans,orders);
    }

    void requireHandedOver(Impact impact){
        if(!impact.tasks().isEmpty()||!impact.plans().isEmpty()||!impact.orders().isEmpty())
            throw new Problem(409,"WORK_PENDING","请先完成或移交任务、暂停受影响计划并处理工单，再重新核对");
    }

    Object disable(long actor,long id,PlanningInputs.Stop input,boolean save) throws Exception {
        if(id==actor)throw denied();
        if(save&&sql.queryForList("SELECT id FROM ci_account WHERE id=? FOR UPDATE",Long.class,id).isEmpty())throw denied();
        var current=detail(actor,id,save,false);
        if(!current.editable())throw denied();
        String op="disablePerson/"+id;
        String payload=json.writeValueAsString(input);
        if(save){
            Object prior=catalog.receipt(actor,op,input.requestId(),payload);
            if(prior!=null)return prior;
        }
        if("disabled".equals(current.binding()))throw stale();
        // Evaluate the loss of all effective access without deleting the grant history.
        Impact impact=inspect(current,input.version(),List.of());
        if(!save)return impact;
        requireHandedOver(impact);
        if(sql.update("""
            UPDATE ci_account SET binding='disabled',version=version+1
            WHERE id=? AND version=? AND binding IN ('approved','unbound') AND sys_user_id IS NULL
            """,id,input.version())!=1)throw stale();
        sql.update("""
            UPDATE ci_login_event SET end_reason='expired',ended_at=LEAST(UTC_TIMESTAMP(3),expires_at)
            WHERE active_user=?
            """,id);
        var result=Map.of("id",Long.toString(id),"version",input.version()+1,"status","disabled");
        recordChange(actor,id,op,input.requestId(),payload,input.reason(),current.grants(),List.of(),result);
        return result;
    }

    // WeChat applications select exactly one campus or building. Every initial role must match it.
    private void requireOrganization(long actor,String areaId) {
        long area;
        try {area=Long.parseLong(areaId);}
        catch(NumberFormatException e){throw invalid("请核对所属区域");}
        catalog.requireArea(actor,area);
        if(sql.queryForObject("SELECT COUNT(*) FROM ci_area WHERE id=? AND kind IN ('campus','building')",Integer.class,area)!=1)
            throw invalid("待绑定档案只能选择校区或楼栋");
    }

    Object create(long actor,Create input) throws Exception {
        requireOrganization(actor,input.areaId());
        if(input.name().codePoints().anyMatch(c->Character.isISOControl(c)||Character.getType(c)==Character.FORMAT))
            throw invalid("姓名包含不可见字符");
        if(new HashSet<>(input.roles()).size()!=input.roles().size())throw invalid("初始岗位不能重复");
        var grants=input.roles().stream().map(role->new Grant(role,input.areaId())).toList();
        String payload=json.writeValueAsString(input);
        Object prior=catalog.receipt(actor,"createPerson",input.requestId(),payload);
        if(prior!=null)return prior;
        try {
            sql.update("INSERT INTO ci_account(person_no,display_name,binding) VALUES(?,?,'unbound')",
                input.personNo(),input.name().strip());
        } catch(DuplicateKeyException e) {
            throw new Problem(409,"NUMBER_UNAVAILABLE","学号或工号不可用，请核对编号或联系管理员");
        }
        long id=sql.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
        addGrants(id,grants);
        var result=Map.of("id",Long.toString(id),"version",0,"status","unbound");
        recordChange(actor,id,"createPerson",input.requestId(),payload,input.reason(),List.of(),grants,result);
        return result;
    }

    Object change(long actor,long id,Change input,boolean save,boolean appoint) throws Exception {
        if(id==actor)throw denied();
        if(save&&sql.queryForList("SELECT id FROM ci_account WHERE id=? FOR UPDATE",Long.class,id).isEmpty())throw denied();
        var current=grantDetail(actor,id,appoint);
        if(!current.editable())throw denied();
        var allowed=new HashMap<String,String>();
        sql.query(PointCatalog.SCOPE+" SELECT a.id,a.kind FROM ci_area a JOIN managed m ON a.id=m.id",
            rs->{allowed.put(rs.getString(1),rs.getString(2));},actor);
        for(Grant grant:input.grants()){
            String kind=allowed.get(grant.areaId());
            if(kind==null)throw denied();
            if(!grant.role().equals("admin"))continue;
            if(!appoint)throw denied();
            if(!current.binding().equals("approved"))throw invalid("请先完成身份绑定，再任命区域管理员");
            if(!Set.of("building","floor").contains(kind))throw invalid("区域管理员仅可授权楼栋或楼层");
        }
        String op="grantPerson/"+id;
        String payload=json.writeValueAsString(input);
        if(save){
            Object prior=catalog.receipt(actor,op,input.requestId(),payload);
            if(prior!=null)return prior;
        }
        if("unbound".equals(current.binding())){
            String area=input.grants().get(0).areaId();
            if(input.grants().stream().anyMatch(g->!area.equals(g.areaId())))
                throw invalid("待绑定档案的所有岗位须使用同一个所属区域");
            requireOrganization(actor,area);
        }
        Impact impact=inspect(current,input.version(),input.grants());
        if(!save)return impact;
        requireHandedOver(impact);
        String nextRole=input.grants().get(0).role();
        boolean switchLogin=!current.loginRole().isEmpty()&&!current.loginRole().equals(nextRole);
        if(switchLogin&&sql.update("""
            UPDATE ci_campus_password SET login_role=?,version=version+1 WHERE user_id=? AND login_role=?
            """,nextRole,id,current.loginRole())!=1)throw stale();
        if(switchLogin||java.util.stream.Stream.concat(impact.added().stream(),impact.removed().stream())
                .anyMatch(g->g.role().equals("admin"))){
            sql.update("""
                UPDATE ci_login_event SET end_reason='expired',ended_at=LEAST(UTC_TIMESTAMP(3),expires_at)
                WHERE active_user=?
                """,id);
        }
        return replace(actor,current,impact,input.grants(),op,input.requestId(),payload,input.reason(),"updated");
    }

    Impact departure(Person person,int version) throws Exception {
        return inspect(person,version,List.of());
    }

    Object replace(long actor,Person current,Impact impact,List<Grant> desired,String op,String requestId,
                   String payload,String reason,String status) throws Exception {
        long id=Long.parseLong(current.id());
        if(sql.update("UPDATE ci_account SET version=version+1 WHERE id=? AND version=?",id,current.version())!=1)
            throw stale();
        for(Grant g:impact.removed()) {
            sql.update("""
                DELETE g FROM ci_account_area g JOIN ci_account_role r ON r.id=g.account_role_id
                WHERE r.user_id=? AND r.role_code=? AND g.area_id=?
                """,id,g.role(),Long.parseLong(g.areaId()));
        }
        addGrants(id,impact.added());
        sql.update("""
            DELETE r FROM ci_account_role r LEFT JOIN ci_account_area g ON g.account_role_id=r.id
            WHERE r.user_id=? AND g.id IS NULL
            """,id);
        var result=Map.of("id",Long.toString(id),"version",current.version()+1,"status",status);
        recordChange(actor,id,op,requestId,payload,reason,current.grants(),desired,result);
        return result;
    }

    private void addGrants(long id,List<Grant> grants) {
        for(Grant g:grants) {
            sql.update("""
                INSERT INTO ci_account_role(user_id,role_code)
                SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM ci_account_role WHERE user_id=? AND role_code=?)
                """,id,g.role(),id,g.role());
            sql.update("""
                INSERT INTO ci_account_area(account_role_id,area_id)
                SELECT id,? FROM ci_account_role WHERE user_id=? AND role_code=?
                """,Long.parseLong(g.areaId()),id,g.role());
        }
    }

    void recordChange(long actor,long id,String op,String requestId,String payload,String reason,
                              List<Grant> before,List<Grant> after,Object result) throws Exception {
        sql.update("""
            INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary,result_id,response_snapshot)
            VALUES(?,?,?,SHA2(?,256),?,JSON_OBJECT('response',CAST(? AS JSON),'reason',?,
                'before',CAST(? AS JSON),'after',CAST(? AS JSON)))
            """,actor,op,requestId,payload,id,json.writeValueAsString(result),reason,
            json.writeValueAsString(before),json.writeValueAsString(after));
    }
}
