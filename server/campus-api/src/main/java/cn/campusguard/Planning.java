package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import cn.campusguard.PlanningInputs.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.function.Supplier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
public class Planning {
    private final JdbcTemplate sql;
    private final ObjectMapper json;
    private final PointCatalog catalog;
    private final Dispatch dispatch;

    public Planning(JdbcTemplate sql,ObjectMapper json,PointCatalog catalog,Dispatch dispatch) {
        this.sql=sql;
        this.json=json;
        this.catalog=catalog;
        this.dispatch=dispatch;
    }

    private static Problem invalid(String message) { return new Problem(422,"INVALID_INPUT",message); }
    private static Problem conflict() { return new Problem(409,"VERSION_CONFLICT","状态或版本已变化，请刷新"); }

    private String encode(Object value) {
        try { return json.writeValueAsString(value); }
        catch(java.io.IOException e) { throw new IllegalStateException(e); }
    }

    private record Change(long id,Object response) {
        Change(long id,long version,String status) {
            this(id,Map.of("id",Long.toString(id),"version",version,"status",status));
        }
    }

    private Object write(long admin,long area,String operation,String requestId,Object input,Supplier<Change> action) {
        // Serialize writes from the same operator before taking the transaction's first snapshot.
        catalog.lock(admin);
        catalog.requireArea(admin,area);
        String payload=encode(input);
        var rows=sql.query("""
            SELECT payload_summary=SHA2(?,256),response_snapshot->'$.response'
            FROM ci_request_log WHERE user_id=? AND operation=? AND request_id=?
            """,(rs,n)->{
                if(!rs.getBoolean(1)) throw new Problem(409,"REQUEST_CONFLICT","请求号已用于其他内容");
                try { return json.readTree(rs.getString(2)); }
                catch(java.io.IOException e) { throw new IllegalStateException(e); }
            },payload,admin,operation,requestId);
        if(!rows.isEmpty()) return rows.get(0);
        Change change=action.get();
        String reason=input instanceof Stop stop ? stop.reason() : null;
        sql.update("""
            INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary,result_id,response_snapshot)
            VALUES(?,?,?,SHA2(?,256),?,JSON_OBJECT('response',CAST(? AS JSON),'reason',?))
            """,admin,operation,requestId,payload,change.id(),encode(change.response()),reason);
        return change.response();
    }

    private long lastId() { return sql.queryForObject("SELECT LAST_INSERT_ID()",Long.class); }

    private long area(String query,long id) {
        var areas=sql.queryForList(query,Long.class,id);
        if(areas.isEmpty()) throw new Problem(404,"RESOURCE_MISSING","记录不存在");
        return areas.get(0);
    }


    public Object assignees(long admin,Long area,String role,int page,int size) {
        if(page<1||size<1||size>100||role!=null&&!Set.of("inspector","worker","admin","student").contains(role))
            throw invalid("分页或岗位无效");
        if(area!=null) catalog.requireArea(admin,area);
        // Expand the candidate's grants separately, then intersect with the admin's scope.
        String cte=PointCatalog.SCOPE.stripTrailing()+"""
            , candidates(id,role,area_id) AS (
              SELECT r.user_id,r.role_code,a.area_id FROM ci_account_role r
              JOIN ci_account_area a ON a.account_role_id=r.id
              UNION DISTINCT SELECT c.id,c.role,a.id FROM candidates c JOIN ci_area a ON a.parent_id=c.area_id
            ), available AS (
              SELECT DISTINCT u.id,u.display_name,c.role FROM candidates c
              JOIN managed m ON m.id=c.area_id JOIN ci_account u ON u.id=c.id
              WHERE u.binding='approved' AND (? IS NULL OR c.area_id=?) AND (? IS NULL OR c.role=?)
            )
            """;
        long total=sql.queryForObject(cte+"SELECT COUNT(*) FROM available",Long.class,admin,area,area,role,role);
        var items=sql.queryForList(cte+"""
            SELECT CAST(id AS CHAR) AS id,display_name AS name,role FROM available
            ORDER BY available.id,role LIMIT ? OFFSET ?
            """,admin,area,area,role,role,size,(page-1L)*size);
        return Map.of("page",page,"total",total,"items",items);
    }

    public Object template(long admin,Template input) {
        long area=Long.parseLong(input.areaId());
        return write(admin,area,"createTemplate",input.requestId(),input,()->{
            sql.update("INSERT INTO ci_template(area_id,name) VALUES(?,?)",area,input.name().strip());
            return new Change(lastId(),0,"draft");
        });
    }

    public Object revision(long admin,long id,Revision input) {
        long area=area("SELECT area_id FROM ci_template WHERE id=?",id);
        return write(admin,area,"publishTemplate/"+id,input.requestId(),input,()->{
            Set<String> keys=new HashSet<>();
            for(Check c:input.items())
                if(!c.key().equals(c.key().strip()) || !keys.add(c.key())) throw invalid("检查项键重复或含首尾空格");
            if(sql.update("UPDATE ci_template SET version=version+1 WHERE id=? AND version=?",id,input.version())!=1)
                throw conflict();
            long revision=sql.queryForObject("SELECT COALESCE(MAX(revision),0)+1 FROM ci_template_version WHERE template_id=?",Long.class,id);
            sql.update("INSERT INTO ci_template_version(template_id,revision,items_json) VALUES(?,?,?)",
                id,revision,encode(input.items()));
            return new Change(lastId(),input.version()+1,"published");
        });
    }

    public Object plan(long admin,Plan input) {
        long area=Long.parseLong(input.areaId()),owner=Long.parseLong(input.ownerId());
        return write(admin,area,"createPlan",input.requestId(),input,()->{
            Schedule schedule=input.schedule();
            boolean once=schedule.type().equals("once");
            LocalDate start=once?schedule.serviceDate():schedule.from();
            LocalDate end=once?start:schedule.to();
            List<Integer> days=schedule.weekdays();
            if(start==null||end==null||end.isBefore(start)||input.startLocal().equals(input.endLocal()))
                throw invalid("请检查计划日期和班次时间");
            if(once) {
                if(schedule.from()!=null||schedule.to()!=null||days!=null) throw invalid("单次计划仅填写执行日");
            } else {
                if(schedule.serviceDate()!=null||days==null||days.isEmpty()||days.size()!=new HashSet<>(days).size())
                    throw invalid("请检查每周执行日");
                if(days.stream().noneMatch(d->(d-start.getDayOfWeek().getValue()+7)%7<=ChronoUnit.DAYS.between(start,end)))
                    throw invalid("计划范围内没有执行日");
            }
            Set<String> points=new HashSet<>();
            Set<Integer> seq=new HashSet<>();
            for(RoutePoint p:input.points())
                if(!points.add(p.pointId())||!seq.add(p.seq())) throw invalid("点位和顺序均不能重复");
            sql.update("""
                INSERT INTO ci_plan(area_id,owner_id,shift_key,schedule_kind,start_date,end_date,weekdays,start_local,end_local)
                VALUES(?,?,?,?,?,?,?,?,?)
                """,area,dispatch.owner(owner,area),input.shiftKey().strip(),schedule.type(),start,end,
                once?null:encode(days),input.startLocal(),input.endLocal());
            long id=lastId();
            for(RoutePoint p:input.points()) {
                long point=Long.parseLong(p.pointId()),revision=Long.parseLong(p.templateVersionId());
                if(sql.update("""
                    INSERT INTO ci_plan_point(plan_id,point_id,template_version_id,seq)
                    SELECT ?,p.id,v.id,? FROM ci_point p CROSS JOIN ci_template_version v
                    WHERE p.id=? AND v.id=?
                    """,id,p.seq(),point,revision)!=1) throw invalid("点位或模板版本不存在");
            }
            dispatch.validateRoute(id,area);
            return new Change(id,0,"draft");
        });
    }

    public Object publish(long admin,long id,Publish input) {
        long area=area("SELECT area_id FROM ci_plan WHERE id=?",id);
        return write(admin,area,"publishPlan/"+id,input.requestId(),input,()->{
            long span=ChronoUnit.DAYS.between(input.from(),input.to());
            if(span<0||span>=31) throw invalid("单次发布范围须为 1 至 31 天");
            if(sql.update("""
                UPDATE ci_plan SET status='active',version=version+1 WHERE id=? AND version=? AND status IN ('draft','active')
                """,id,input.version())!=1) throw conflict();
            var ids=dispatch.generate(id,input.from(),input.to(),admin);
            return new Change(id,Map.of("planId",Long.toString(id),"version",input.version()+1,"taskIds",ids));
        });
    }

    public Object pause(long admin,long id,Stop input) {
        long area=area("SELECT area_id FROM ci_plan WHERE id=?",id);
        return write(admin,area,"pausePlan/"+id,input.requestId(),input,()->{
            if(sql.update("UPDATE ci_plan SET status='paused',version=version+1 WHERE id=? AND version=? AND status='active'",
                id,input.version())!=1) throw conflict();
            return new Change(id,input.version()+1,"paused");
        });
    }

    public Object cancel(long admin,long id,Stop input) {
        long area=area("SELECT area_id FROM ci_task WHERE id=?",id);
        return write(admin,area,"cancelTask/"+id,input.requestId(),input,()->{
            if(sql.update("""
                UPDATE ci_task SET status='cancelled',version=version+1 WHERE id=? AND version=?
                  AND status IN ('pending','in_progress')
                  AND NOT EXISTS(SELECT 1 FROM ci_task_point WHERE task_id=? AND status='inspected')
                """,id,input.version(),id)!=1) throw conflict();
            sql.update("INSERT INTO ci_task_event(task_id,action,actor_id,reason) VALUES(?,'cancel',?,?)",id,admin,input.reason());
            return new Change(id,input.version()+1,"cancelled");
        });
    }
}
