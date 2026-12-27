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

    record Change(long id,Object response) {
        Change(long id,long version,String status) {
            this(id,Map.of("id",Long.toString(id),"version",version,"status",status));
        }
    }

    Object write(long admin,long area,String operation,String requestId,Object input,Supplier<Change> action) {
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
        String reason=input instanceof Stop stop ? stop.reason() : input instanceof CatalogMaintenance.Rename rename ? rename.reason() : null;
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

    public Object locate(long admin,long id,Location input) {
        long area=area("SELECT area_id FROM ci_point WHERE id=?",id);
        return write(admin,area,"locatePoint/"+id,input.requestId(),input,()->{
            boolean clear=Boolean.TRUE.equals(input.clear());
            if((input.latitude()==null)!=clear || (input.longitude()==null)!=clear)
                throw invalid("请同时提供经纬度，或明确清除标定");
            if(sql.update("UPDATE ci_point SET latitude=?,longitude=?,version=version+1 WHERE id=? AND version=?",
                    input.latitude(),input.longitude(),id,input.version())!=1)throw conflict();
            return new Change(id,input.version()+1,clear?"cleared":"located");
        });
    }

    private List<RoutePoint> decodeRoute(String raw) {
        try {return Arrays.asList(json.readValue(raw,RoutePoint[].class));}
        catch(java.io.IOException e) {throw new IllegalStateException(e);}
    }

    private void uniqueStops(List<RoutePoint> stops) {
        Set<String> points=new HashSet<>();
        Set<Integer> seq=new HashSet<>();
        for(RoutePoint p:stops)
            if(!points.add(p.pointId())||!seq.add(p.seq())) throw invalid("点位和顺序均不能重复");
    }

    public Object route(long admin,Long id,Route input) {
        long area=Long.parseLong(input.areaId());
        return write(admin,area,id==null?"createRoute":"reviseRoute/"+id,input.requestId(),input,()->{
            var stops=input.points().stream().sorted(Comparator.comparingInt(RoutePoint::seq)).toList();
            uniqueStops(stops);
            String raw=encode(stops);
            // Hold the point rows until this route revision is committed.
            sql.queryForList("""
                SELECT p.id FROM ci_point p JOIN JSON_TABLE(?, '$[*]' COLUMNS(pid BIGINT PATH '$.pointId')) s
                ON p.id=s.pid ORDER BY p.id FOR SHARE OF p
                """,Long.class,raw);
            Integer valid=sql.queryForObject("""
                WITH RECURSIVE scope(id) AS (
                  SELECT CAST(? AS SIGNED) UNION DISTINCT SELECT a.id FROM ci_area a JOIN scope s ON s.id=a.parent_id
                )
                SELECT COUNT(*) FROM JSON_TABLE(?, '$[*]' COLUMNS(
                  pid BIGINT PATH '$.pointId', tid BIGINT PATH '$.templateVersionId')) AS r
                JOIN ci_point p ON p.id=r.pid AND p.enabled
                JOIN ci_template_version v ON v.id=r.tid JOIN ci_template t ON t.id=v.template_id
                JOIN scope a ON a.id=p.area_id JOIN scope b ON b.id=t.area_id
                """,Integer.class,area,raw);
            if(valid!=stops.size())throw invalid("点位或检查标准无效、已停用或超出路线区域");
            long key;
            String name=input.name().strip();
            if(id==null){
                if(input.version()!=0)throw conflict();
                sql.update("INSERT INTO ci_route(area_id,name) VALUES(?,?)",area,name);
                key=lastId();
            } else {
                key=id;
                if(sql.update("UPDATE ci_route SET name=?,version=version+1 WHERE id=? AND area_id=? AND version=? AND active",
                              name,id,area,input.version())!=1)throw conflict();
            }
            sql.update("INSERT INTO ci_route_revision(route_id,revision,name,points_json,author_id) VALUES(?,?,?,?,?)",
                       key,input.version()+1,name,raw,admin);
            return new Change(key,input.version()+1,"active");
        });
    }

    public Object retireRoute(long admin,long id,Stop input) {
        long area=area("SELECT area_id FROM ci_route WHERE id=?",id);
        return write(admin,area,"retireRoute/"+id,input.requestId(),input,()->{
            if(sql.update("UPDATE ci_route SET active=0,version=version+1 WHERE id=? AND version=? AND active",id,input.version())!=1)
                throw conflict();
            return new Change(id,input.version()+1,"retired");
        });
    }

    public Object routes(long admin,Long area,int page,int size) {
        if(page<1||size<1||size>100)throw invalid("分页参数有误");
        if(area!=null)catalog.requireArea(admin,area);
        String from=" FROM ci_route r JOIN managed m ON r.area_id=m.id WHERE (? IS NULL OR r.area_id=?)";
        var total=sql.queryForObject(PointCatalog.SCOPE+"SELECT COUNT(*)"+from,Long.class,admin,area,area);
        var items=sql.queryForList(PointCatalog.SCOPE+"""
            SELECT CAST(r.id AS CHAR) AS id,CAST(r.area_id AS CHAR) AS areaId,r.name,r.version,
              IF(r.active,'active','retired') AS status
            """+from+" ORDER BY r.id DESC LIMIT ? OFFSET ?",admin,area,area,size,(page-1L)*size);
        return Map.of("total",total,"page",page,"items",items);
    }

    public Object routeDetail(long admin,long id,Integer version) {
        var rows=sql.queryForList(PointCatalog.SCOPE+"""
            SELECT CAST(r.id AS CHAR) AS id,CAST(r.area_id AS CHAR) AS areaId,v.name,v.revision AS version,
              IF(r.active,'active','retired') AS status,v.points_json AS points
            FROM ci_route r JOIN managed m ON r.area_id=m.id JOIN ci_route_revision v ON v.route_id=r.id
            WHERE r.id=? AND (? IS NULL OR v.revision=?) ORDER BY v.revision DESC LIMIT 1
            """,admin,id,version,version);
        if(rows.isEmpty())throw new Problem(404,"RESOURCE_MISSING","未找到授权范围内的路线版本");
        var row=rows.get(0);
        row.put("points",decodeRoute(row.get("points").toString()));
        return row;
    }

    // Pin the requested version under the route lock and copy its stops into the plan.
    private List<RoutePoint> resolveStops(Plan input,long area) {
        if(input.points()!=null && input.routeId()==null && input.routeVersion()==null)return input.points();
        if(input.points()!=null||input.routeId()==null||input.routeVersion()==null)
            throw invalid("请选择一条已发布路线及版本，或提供计划点位");
        var rows=sql.queryForList("""
            SELECT v.points_json FROM ci_route r JOIN ci_route_revision v ON v.route_id=r.id AND v.revision=r.version
            WHERE r.id=? AND r.area_id=? AND r.version=? AND r.active FOR UPDATE OF r
            """,String.class,Long.parseLong(input.routeId()),area,input.routeVersion());
        if(rows.isEmpty())throw conflict();
        return decodeRoute(rows.get(0));
    }

    public Object plan(long admin,Plan input) {
        long area=Long.parseLong(input.areaId());
        return write(admin,area,"createPlan",input.requestId(),input,()->saveDraft(area,null,0,input,false));
    }

    private record DraftEdit(long version,Plan plan) {}

    public Object editDraft(long admin,long id,long version,Plan input) {
        long area=area("SELECT area_id FROM ci_plan WHERE id=?",id);
        return write(admin,area,"editPlan/"+id,input.requestId(),new DraftEdit(version,input),()->{
            if(version<0 || area!=Long.parseLong(input.areaId()))
                throw invalid("请核对草稿版本和计划区域，跨区域请新建计划");
            var rows=sql.queryForList("""
                SELECT route_id,route_version FROM ci_plan
                WHERE id=? AND status='draft' AND version=? FOR UPDATE
                """,id,version);
            if(rows.isEmpty()) throw conflict();
            var row=rows.get(0);
            // A schedule-only edit must not promote or detach an already pinned version.
            boolean keep=input.points()==null && input.routeId()!=null && input.routeVersion()!=null
                && input.routeId().equals(String.valueOf(row.get("route_id")))
                && input.routeVersion().toString().equals(String.valueOf(row.get("route_version")));
            return saveDraft(area,id,version,input,keep);
        });
    }

    private Change saveDraft(long area,Long existing,long version,Plan input,boolean keep) {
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
        var stops=keep?List.<RoutePoint>of():resolveStops(input,area);
        uniqueStops(stops);
        long owner=dispatch.owner(Long.parseLong(input.ownerId()),area);
        long id;
        if(existing==null) {
            sql.update("""
                INSERT INTO ci_plan(area_id,owner_id,shift_key,schedule_kind,start_date,end_date,weekdays,start_local,end_local,route_id,route_version)
                VALUES(?,?,?,?,?,?,?,?,?,?,?)
                """,area,owner,input.shiftKey().strip(),schedule.type(),start,end,
                once?null:encode(days),input.startLocal(),input.endLocal(),input.routeId(),input.routeVersion());
            id=lastId();
        } else {
            id=existing;
            if(sql.update("""
                UPDATE ci_plan SET owner_id=?,shift_key=?,schedule_kind=?,start_date=?,end_date=?,weekdays=?,
                    start_local=?,end_local=?,route_id=?,route_version=?,version=version+1
                WHERE id=? AND status='draft' AND version=?
                """,owner,input.shiftKey().strip(),schedule.type(),start,end,once?null:encode(days),
                input.startLocal(),input.endLocal(),input.routeId(),input.routeVersion(),id,version)!=1)throw conflict();
            if(!keep)sql.update("DELETE FROM ci_plan_point WHERE plan_id=?",id);
        }
        for(RoutePoint p:stops) {
            long point=Long.parseLong(p.pointId()),revision=Long.parseLong(p.templateVersionId());
            if(sql.update("""
                INSERT INTO ci_plan_point(plan_id,point_id,template_version_id,seq)
                SELECT ?,p.id,v.id,? FROM ci_point p CROSS JOIN ci_template_version v
                WHERE p.id=? AND v.id=?
                """,id,p.seq(),point,revision)!=1) throw invalid("点位或模板版本不存在");
        }
        dispatch.validateRoute(id,area);
        return new Change(id,existing==null?0:version+1,"draft");
    }

    public Object resume(long admin,long id,Stop input) {
        long area=area("SELECT area_id FROM ci_plan WHERE id=?",id);
        return write(admin,area,"resumePlan/"+id,input.requestId(),input,()->{
            if(sql.update("""
                UPDATE ci_plan SET status='active',version=version+1 WHERE id=? AND version=? AND status='paused'
                """,id,input.version())!=1) throw conflict();
            dispatch.owner(sql.queryForObject("SELECT owner_id FROM ci_plan WHERE id=?",Long.class,id),area);
            dispatch.validateRoute(id,area);
            return new Change(id,input.version()+1,"active");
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
