package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class Bindings {
    private final JdbcTemplate sql;
    public Bindings(JdbcTemplate sql) { this.sql=sql; }

    private Problem conflict() {
        return new Problem(409,"BINDING_CONFLICT","申请已处理或人员信息不匹配，请刷新后核对");
    }
    private Problem denied() {
        return new Problem(403,"OUT_OF_SCOPE","当前身份无审核权限");
    }

    // Unknown WeChat users never inherit a roster record merely by typing its number.
    @Transactional
    public long resolve(String key) {
        var ids=sql.queryForList("SELECT id FROM ci_account WHERE binding_key=?",Long.class,key);
        if(!ids.isEmpty()) return ids.get(0);
        sql.update("""
            INSERT INTO ci_account(person_no,display_name,binding_key,binding)
            VALUES (?, '待绑定用户', ?, 'unbound') ON DUPLICATE KEY UPDATE version=version
            ""","wx:"+UUID.randomUUID(),key);
        return sql.queryForObject("SELECT id FROM ci_account WHERE binding_key=? FOR UPDATE",Long.class,key);
    }

    public List<Map<String,Object>> organizations() {
        return sql.queryForList("""
            SELECT CAST(id AS CHAR) AS id,name FROM ci_area
            WHERE kind IN ('campus','building') ORDER BY id
            """);
    }

    private static final String SCOPE="""
        WITH RECURSIVE managed(id) AS (
          SELECT a.area_id FROM ci_account_role r JOIN ci_account_area a ON a.account_role_id=r.id
          WHERE r.user_id=? AND r.role_code='admin'
          UNION DISTINCT SELECT a.id FROM ci_area a JOIN managed m ON m.id=a.parent_id
        )
        """;
    private static final String QUEUE="""
        FROM ci_binding b JOIN managed m ON m.id=b.organization_id
        WHERE b.status='pending'
        """;

    public Object queue(long admin,int page,int size) {
        if(page<1||size<1||size>100) throw new Problem(422,"INVALID_INPUT","分页参数有误");
        var items=sql.queryForList(SCOPE+"""
            SELECT CAST(b.id AS CHAR) AS id,b.version,CAST(b.organization_id AS CHAR) AS organizationId,
              b.person_no AS personNo,b.status
            """+QUEUE+" ORDER BY b.id LIMIT ? OFFSET ?",admin,size,(page-1L)*size);
        return Map.of("items",items,"total",sql.queryForObject(SCOPE+"SELECT COUNT(*) "+QUEUE,Long.class,admin),"page",page);
    }

    private record Receipt(String id,int version,String status) {}

    // Lock the requesting account before looking up its request receipt.
    private String lock(long user) {
        return sql.queryForObject("SELECT binding FROM ci_account WHERE id=? FOR UPDATE",String.class,user);
    }

    private Receipt replay(long user,String op,String request,String payload) {
        var previous=sql.query("""
            SELECT result_id,response_snapshot->>'$.version',response_snapshot->>'$.status',
                payload_summary=SHA2(?,256) FROM ci_request_log
            WHERE user_id=? AND operation=? AND request_id=?
            """,(rs,n)->{
                if(!rs.getBoolean(4)) throw conflict();
                return new Receipt(rs.getString(1),rs.getInt(2),rs.getString(3));
            },payload,user,op,request);
        return previous.isEmpty()?null:previous.get(0);
    }

    private Receipt save(long user,String op,String request,String payload,long id,int version,String status) {
        sql.update("""
            INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary,result_id,response_snapshot)
            VALUES(?,?,?,SHA2(?,256),?,JSON_OBJECT('id',CAST(? AS CHAR),'version',?,'status',?))
            """,user,op,request,payload,id,id,version,status);
        return new Receipt(Long.toString(id),version,status);
    }

    @Transactional
    public Object apply(long user, MobileApi.Application input) {
        String state=lock(user);
        String payload=input.organizationId()+":"+input.personNo().strip();
        var prior=replay(user,"applyBinding",input.requestId(),payload);
        if(prior!=null) return prior;
        if(!Set.of("unbound","rejected").contains(state)) throw conflict();
        if(sql.update("""
            INSERT INTO ci_binding(user_id,organization_id,person_no,status)
            SELECT ?,id,?,'pending' FROM ci_area WHERE id=? AND kind IN ('campus','building')
            """,user,input.personNo().strip(),Long.valueOf(input.organizationId()))!=1)
            throw new Problem(422,"INVALID_INPUT","请重新选择所属区域");
        long id=sql.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
        sql.update("UPDATE ci_account SET binding='pending',version=version+1 WHERE id=?",user);
        return save(user,"applyBinding",input.requestId(),payload,id,0,"pending");
    }

    @Transactional
    public Object review(long admin,long id,MobileApi.Review input) {
        if(!"approved".equals(lock(admin))) throw denied();
        String op="reviewBinding/"+id;
        String payload=input.version()+":"+input.decision()+":"+input.reason();
        var prior=replay(admin,op,input.requestId(),payload);
        if(prior!=null) return prior;
        var rows=sql.queryForList(SCOPE+"""
            SELECT b.user_id,b.person_no,b.organization_id,b.status,b.version
            FROM ci_binding b JOIN managed m ON m.id=b.organization_id WHERE b.id=? FOR UPDATE
            """,admin,id);
        if(rows.isEmpty()) throw denied();
        var row=rows.get(0);
        long applicant=((Number)row.get("user_id")).longValue();
        if(applicant==admin) throw denied();
        if(!"pending".equals(row.get("status")) || ((Number)row.get("version")).intValue()!=input.version()
            || !"pending".equals(lock(applicant))) throw conflict();
        boolean approve=input.decision().equals("approve");
        if(approve) {
            // Only roster entries with no existing identity and no out-of-area or admin posts.
            var targets=sql.queryForList("""
                SELECT u.id FROM ci_account u WHERE u.person_no=? AND u.binding_key IS NULL AND NOT EXISTS (SELECT 1 FROM ci_campus_password WHERE user_id=u.id)
                  AND u.binding IN ('unbound','approved') AND u.id<>?
                  AND EXISTS (SELECT 1 FROM ci_account_role r JOIN ci_account_area a
                    ON a.account_role_id=r.id WHERE r.user_id=u.id AND a.area_id=?)
                  AND NOT EXISTS (SELECT 1 FROM ci_account_role r LEFT JOIN ci_account_area a
                    ON a.account_role_id=r.id WHERE r.user_id=u.id AND (r.role_code='admin' OR a.area_id<>?))
                FOR UPDATE
                """,Long.class,row.get("person_no"),admin,row.get("organization_id"),row.get("organization_id"));
            if(targets.size()!=1) throw conflict();
            String key=sql.queryForObject("SELECT binding_key FROM ci_account WHERE id=?",String.class,applicant);
            if(key==null) throw conflict();
            sql.update("UPDATE ci_account SET binding_key=NULL,binding='disabled',version=version+1 WHERE id=?",applicant);
            sql.update("UPDATE ci_account SET binding_key=?,binding='approved',version=version+1 WHERE id=?",key,targets.get(0));
        } else {
            sql.update("UPDATE ci_account SET binding='rejected',version=version+1 WHERE id=?",applicant);
        }
        String status=approve?"approved":"rejected";
        sql.update("""
            UPDATE ci_binding SET status=?,reason=?,reviewer_id=?,reviewed_at=UTC_TIMESTAMP(3),version=version+1 WHERE id=?
            """,status,input.reason(),admin,id);
        return save(admin,op,input.requestId(),payload,id,input.version()+1,status);
    }
}
