package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly=true)
public class PlanQueries {
    private final JdbcTemplate sql;
    private final ObjectMapper json;
    private final PointCatalog areas;
    private final Dispatch dispatch;
    public PlanQueries(JdbcTemplate sql,ObjectMapper json,PointCatalog areas,Dispatch dispatch) {
        this.sql=sql;
        this.json=json;
        this.areas=areas;
        this.dispatch=dispatch;
    }

    private static final String PLANS="""
        SELECT CAST(t.id AS CHAR) AS id,t.version,CAST(t.area_id AS CHAR) AS areaId,
          CAST(t.route_id AS CHAR) AS routeId,t.route_version AS routeVersion,CAST(t.owner_id AS CHAR) AS ownerId,t.shift_key AS shiftKey,t.status,
          TIME_FORMAT(t.start_local,'%H:%i') AS startLocal,TIME_FORMAT(t.end_local,'%H:%i') AS endLocal,
          t.schedule_kind AS kind,DATE_FORMAT(t.start_date,'%Y-%m-%d') AS startDate,
          DATE_FORMAT(t.end_date,'%Y-%m-%d') AS endDate,t.weekdays,
          (SELECT COUNT(*) FROM ci_plan_point x WHERE x.plan_id=t.id) AS pointCount
        """;
    private static final String TEMPLATES="""
        SELECT CAST(t.id AS CHAR) AS id,t.version,CAST(t.area_id AS CHAR) AS areaId,t.name,
          (SELECT CAST(v.id AS CHAR) FROM ci_template_version v WHERE v.template_id=t.id
           ORDER BY v.revision DESC LIMIT 1) AS latestVersionId
        """;

    private Object parse(Object raw) {
        try {return json.readTree(raw.toString());}
        catch(java.io.IOException e) {throw new IllegalStateException(e);}
    }

    private void schedule(Map<String,Object> row) {
        Object type=row.remove("kind"),start=row.remove("startDate"),end=row.remove("endDate"),days=row.remove("weekdays");
        row.put("schedule","once".equals(type)?Map.of("type",type,"serviceDate",start):
            Map.of("type",type,"from",start,"to",end,"weekdays",parse(days)));
    }

    private Map<String,Object> page(String select,String from,Object[] args,int page,int size) {
        return page(select,from,args,page,size,"t.id");
    }

    private Map<String,Object> page(String select,String from,Object[] args,int page,int size,String order) {
        if(page<1||size<1||size>100) throw new Problem(422,"INVALID_INPUT","分页参数有误");
        var params=new ArrayList<>(Arrays.asList(args));
        params.add(size);
        params.add((page-1L)*size);
        var items=sql.queryForList(PointCatalog.SCOPE+select+from+" ORDER BY "+order+" DESC LIMIT ? OFFSET ?",params.toArray());
        for(var row:items) {
            if(row.containsKey("kind")) schedule(row);
            if(row.containsKey("items")) row.put("items",parse(row.get("items")));
            if(row.containsKey("points")) row.put("points",parse(row.get("points")));
            row.values().removeIf(Objects::isNull);
        }
        var total=sql.queryForObject(PointCatalog.SCOPE+"SELECT COUNT(*) "+from,Long.class,args);
        return Map.of("items",items,"total",total,"page",page);
    }

    public Object list(long admin,Long area,int page,int size,boolean plans) {
        if(area!=null) areas.requireArea(admin,area);
        String from=" FROM "+(plans?"ci_plan":"ci_template")+" t JOIN managed m ON m.id=t.area_id WHERE (? IS NULL OR t.area_id=?)";
        return page(plans?PLANS:TEMPLATES,from,new Object[]{admin,area,area},page,size);
    }

    public Object versions(long admin,long id,int page,int size) {
        return page("""
            SELECT CAST(t.id AS CHAR) AS id,t.revision,t.items_json AS items
            """," FROM ci_template_version t JOIN ci_template a ON t.template_id=a.id JOIN managed m ON m.id=a.area_id WHERE a.id=?",
            new Object[]{admin,id},page,size);
    }

    // Supply version names for pinned stops without downloading each template's full checklist.
    public Object templateIndex(long admin,int page,int size) {
        return page("""
            SELECT CAST(t.id AS CHAR) AS id,CAST(t.template_id AS CHAR) AS templateId,t.revision
            """," FROM ci_template_version t JOIN ci_template a ON t.template_id=a.id JOIN managed m ON m.id=a.area_id",
            new Object[]{admin},page,size);
    }

    record PointLabel(String areaId,String name,String code,boolean enabled) {}
    record StandardLabel(String name,int revision) {}

    private <T> Map<String,T> labels(long admin,Set<Long> ids,String select,org.springframework.jdbc.core.RowMapper<T> mapper) {
        var result=new LinkedHashMap<String,T>();
        if(ids.isEmpty())return result;
        var args=new ArrayList<Long>();
        args.add(admin);
        args.addAll(ids);
        String slots=String.join(",",Collections.nCopies(ids.size(),"?"));
        sql.query(PointCatalog.SCOPE+select+" ("+slots+")",
            rs->{result.put(rs.getString(1),mapper.mapRow(rs,result.size()));},args.toArray());
        return result;
    }

    public Object routeVersions(long admin,long id,int page,int size,boolean withLabels) {
        var history=page("""
            SELECT CAST(t.revision AS CHAR) AS id,t.revision,t.name,t.points_json AS points
            """," FROM ci_route_revision t JOIN ci_route r ON r.id=t.route_id JOIN managed m ON m.id=r.area_id WHERE r.id=?",
            new Object[]{admin,id},page,size,"t.revision");
        if(!withLabels)return history;
        var points=new LinkedHashSet<Long>();
        var versions=new LinkedHashSet<Long>();
        for(Object item:(List<?>)history.get("items")){
            for(JsonNode stop:(JsonNode)((Map<?,?>)item).get("points")){
                points.add(stop.get("pointId").asLong());
                versions.add(stop.get("templateVersionId").asLong());
            }
        }
        // Scope both references independently, even for a visible historical route.
        var result=new LinkedHashMap<>(history);
        result.put("pointLabels",labels(admin,points,"""
            SELECT p.id,p.area_id,p.label,p.code,p.enabled
            FROM ci_point p JOIN managed m ON m.id=p.area_id WHERE p.id IN
            """,(rs,n)->new PointLabel(rs.getString(2),rs.getString(3),rs.getString(4),rs.getBoolean(5))));
        result.put("standardLabels",labels(admin,versions,"""
            SELECT v.id,t.name,v.revision FROM ci_template_version v JOIN ci_template t ON t.id=v.template_id
            JOIN managed m ON m.id=t.area_id WHERE v.id IN
            """,(rs,n)->new StandardLabel(rs.getString(2),rs.getInt(3))));
        return result;
    }

    // Return only tasks with an assigned stop in the administrator's scope.
    public Object overlaps(long admin,long id,java.time.LocalDate from,java.time.LocalDate to) {
        if(to.isBefore(from)||to.isAfter(from.plusDays(30)))
            throw new Problem(422,"INVALID_WINDOW","单次核对范围须为 1 至 31 天");
        return sql.queryForList(PointCatalog.SCOPE+"""
            SELECT DISTINCT CAST(t.id AS CHAR) AS id,
              DATE_FORMAT(t.start_at,'%Y-%m-%dT%H:%i:%sZ') AS startAt,
              DATE_FORMAT(t.due_at,'%Y-%m-%dT%H:%i:%sZ') AS dueAt
            FROM ci_plan p JOIN managed a ON a.id=p.area_id
            JOIN ci_task_point x ON x.assignee_id=p.owner_id
            JOIN ci_point q ON q.id=x.point_id JOIN managed b ON b.id=q.area_id
            JOIN ci_task t ON t.id=x.task_id
            WHERE p.id=? AND t.plan_id<>p.id AND t.status<>'cancelled'
              AND t.service_date BETWEEN DATE_SUB(?,INTERVAL 1 DAY) AND DATE_ADD(?,INTERVAL 1 DAY)
            ORDER BY startAt,id
            """,admin,id,from,to);
    }

    public Map<String,Object> labeledDetail(long admin,long id) {
        var plan=detail(admin,id);
        var result=new LinkedHashMap<String,Object>();
        result.put("plan",plan);
        long area=Long.parseLong(plan.get("areaId").toString());
        var name=dispatch.inspectorName(Long.parseLong(plan.get("ownerId").toString()),area);
        if(name!=null)result.put("ownerName",name);
        if(plan.containsKey("routeId")){
            var routes=sql.queryForList(PointCatalog.SCOPE+"""
                SELECT v.name FROM ci_route r JOIN managed m ON m.id=r.area_id
                JOIN ci_route_revision v ON v.route_id=r.id
                WHERE r.id=? AND v.revision=?
                """,String.class,admin,plan.get("routeId"),plan.get("routeVersion"));
            if(!routes.isEmpty())result.put("routeName",routes.get(0));
        }
        var names=new LinkedHashMap<String,String>();
        sql.query(PointCatalog.SCOPE+"""
            SELECT q.id,q.label FROM ci_plan_point p JOIN ci_point q ON q.id=p.point_id
            JOIN managed m ON m.id=q.area_id WHERE p.plan_id=?
            """,rs->{names.put(rs.getString(1),rs.getString(2));},admin,id);
        result.put("pointNames",names);
        return result;
    }

    public Map<String,Object> detail(long admin,long id) {
        var rows=sql.queryForList(PointCatalog.SCOPE+PLANS+" FROM ci_plan t JOIN managed m ON m.id=t.area_id WHERE t.id=?",admin,id);
        if(rows.isEmpty()) throw new Problem(404,"RESOURCE_MISSING","没有可查看的计划");
        var row=rows.get(0);
        schedule(row);
        row.values().removeIf(Objects::isNull);
        row.put("points",sql.queryForList("""
            SELECT CAST(point_id AS CHAR) AS pointId,CAST(template_version_id AS CHAR) AS templateVersionId,seq
              FROM ci_plan_point WHERE plan_id=? ORDER BY seq
            """,id));
        return row;
    }
}
