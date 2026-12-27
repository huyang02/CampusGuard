package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import cn.campusguard.Planning.Change;
import cn.campusguard.PlanningInputs.Stop;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
class CatalogMaintenance {
    private final JdbcTemplate sql;
    private final Planning planning;
    private final PointCatalog catalog;

    CatalogMaintenance(JdbcTemplate sql,Planning planning,PointCatalog catalog) {
        this.sql=sql;
        this.planning=planning;
        this.catalog=catalog;
    }

    record AddArea(@NotBlank @Size(max=80) String requestId,
            @NotNull @Pattern(regexp="[1-9][0-9]{0,18}") String parentId,
            @NotBlank @Size(max=64) String code,@NotBlank @Size(max=100) String name) {}
    record Rename(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version,
            @NotBlank @Size(max=100) String name,@NotBlank @Size(max=500) String reason) {}

    private Problem stale(){return new Problem(409,"VERSION_CONFLICT","记录已变化，请刷新后核对");}

    Object areas(long actor,int page,int size){
        if(page<1||size<1||size>100)throw new Problem(422,"INVALID_INPUT","请检查分页条件");
        var items=sql.queryForList(PointCatalog.SCOPE+"""
            SELECT CAST(a.id AS CHAR) AS id,a.kind AS type,a.area_code AS code,a.name,a.version,
                   CAST(p.id AS CHAR) AS parentId
            FROM ci_area a JOIN managed m ON m.id=a.id LEFT JOIN managed p ON p.id=a.parent_id
            ORDER BY a.id LIMIT ? OFFSET ?
            """,actor,size,(page-1L)*size);
        items.forEach(row->row.values().removeIf(Objects::isNull));
        return Map.of("page",page,"items",items,"total",sql.queryForObject(PointCatalog.SCOPE+
            "SELECT COUNT(*) FROM managed",Long.class,actor));
    }

    private String kind(long actor,long id){
        catalog.requireArea(actor,id);
        return sql.queryForObject("SELECT kind FROM ci_area WHERE id=?",String.class,id);
    }

    Object add(long actor,AddArea input){
        long parent=Long.parseLong(input.parentId());
        return planning.write(actor,parent,"createArea",input.requestId(),input,()->{
            String type=switch(kind(actor,parent)){
                case "campus"->"building";
                case "building"->"floor";
                default->throw new Problem(422,"INVALID_PARENT","楼层下只能新增点位");
            };
            try{
                sql.update("INSERT INTO ci_area(parent_id,kind,name,area_code) VALUES(?,?,?,?)",
                    parent,type,input.name().strip(),input.code().strip());
            }catch(DuplicateKeyException e){throw new Problem(409,"CODE_EXISTS","区域编号已使用");}
            return new Change(sql.queryForObject("SELECT LAST_INSERT_ID()",Long.class),0,"created");
        });
    }

    Object create(long actor,PointCatalog.Create input){
        if(!"floor".equals(kind(actor,Long.parseLong(input.areaId()))))
            throw new Problem(422,"INVALID_PARENT","请先选择点位所属楼层");
        return catalog.create(actor,input);
    }

    private record Point(long area,long version,long qr,boolean enabled){}
    private Point point(long actor,long id,boolean lock){
        var rows=sql.query(PointCatalog.SCOPE+"""
            SELECT p.area_id,p.version,p.qr_version,p.enabled FROM ci_point p
            JOIN managed m ON m.id=p.area_id WHERE p.id=?
            """+(lock?" FOR UPDATE OF p":""),(rs,n)->new Point(rs.getLong(1),rs.getLong(2),
                rs.getLong(3),rs.getBoolean(4)),actor,id);
        if(rows.isEmpty())throw new Problem(403,"OUT_OF_SCOPE","无权管理此点位");
        return rows.get(0);
    }

    Object rename(long actor,long id,Rename input,boolean area){
        long scope=area?id:point(actor,id,true).area();
        return planning.write(actor,scope,(area?"renameArea/":"renamePoint/")+id,input.requestId(),input,()->{
            String query=area?"UPDATE ci_area SET name=?,version=version+1 WHERE id=? AND version=?":
                "UPDATE ci_point SET label=?,version=version+1 WHERE id=? AND version=?";
            if(sql.update(query,input.name().strip(),id,input.version())!=1)throw stale();
            return new Change(id,input.version()+1,"renamed");
        });
    }

    Object label(long actor,long id,long version){
        var p=point(actor,id,false);
        if(!p.enabled()||p.version()!=version)throw stale();
        return Map.of("pointId",Long.toString(id),"version",version,"qrVersion",p.qr(),
                "qrContent",catalog.content(id,p.qr()));
    }

    record Impact(int routes,int plans,int tasks,int reports,int orders,int drafts) {
        boolean blocked(){return routes+plans+tasks+reports+orders>0;}
    }
    Impact impact(long actor,long id){
        point(actor,id,false);
        // Counts only. A route or task may also visit other administrators' buildings.
        return sql.queryForObject("""
            SELECT
            (SELECT COUNT(*) FROM ci_route r JOIN ci_route_revision v ON v.route_id=r.id AND v.revision=r.version
             WHERE r.active AND JSON_CONTAINS(v.points_json,JSON_OBJECT('pointId',CAST(? AS CHAR)))),
            (SELECT COUNT(*) FROM ci_plan_point x JOIN ci_plan p ON p.id=x.plan_id WHERE x.point_id=?
             AND p.status='active' AND p.end_date>=DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR)),
            (SELECT COUNT(*) FROM ci_task_point x JOIN ci_task t ON t.id=x.task_id WHERE x.point_id=?
             AND x.status<>'inspected' AND t.status IN ('pending','in_progress')),
            (SELECT COUNT(*) FROM ci_report WHERE point_id=? AND status='pending'),
            (SELECT COUNT(*) FROM ci_work_order WHERE point_id=? AND status NOT IN ('closed','void')),
            (SELECT COUNT(*) FROM ci_plan_point x JOIN ci_plan p ON p.id=x.plan_id WHERE x.point_id=? AND p.status='draft')
            """,(rs,n)->new Impact(rs.getInt(1),rs.getInt(2),rs.getInt(3),rs.getInt(4),rs.getInt(5),rs.getInt(6)),
            id,id,id,id,id,id);
    }

    Object toggle(long actor,long id,Stop input,boolean enable){
        var p=point(actor,id,true);
        return planning.write(actor,p.area(),(enable?"enablePoint/":"disablePoint/")+id,input.requestId(),input,()->{
            if(p.version()!=input.version()||p.enabled()==enable)throw stale();
            if(!enable&&impact(actor,id).blocked())
                throw new Problem(409,"POINT_IN_USE","请先处理关联路线、计划、班次、上报或工单");
            if(sql.update("""
                UPDATE ci_point SET enabled=?,version=version+1,qr_version=qr_version+?
                WHERE id=? AND version=?
                """,enable,enable?0:1,id,input.version())!=1)throw stale();
            return new Change(id,input.version()+1,enable?"enabled":"disabled");
        });
    }
}
