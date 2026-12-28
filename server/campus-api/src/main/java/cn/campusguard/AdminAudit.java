package cn.campusguard;

import cn.campusguard.AdminAccounts.Identity;
import cn.campusguard.MobileApi.Problem;
import jakarta.servlet.http.HttpSession;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(AdminSecurity.ROOT)
@Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
class AdminAudit {
    private final AdminApi admin;
    private final JdbcTemplate sql;
    private static final ZoneId LOCAL=ZoneId.of("Asia/Shanghai");

    AdminAudit(AdminApi admin,JdbcTemplate sql) {
        this.admin=admin;
        this.sql=sql;
    }

    // Project a fixed set of fields. No free text, request bodies, QR data or response JSON leaves SQL.
    // Native events take precedence over request receipts to avoid counting the same action twice.
    private static final String PREFIX=PointCatalog.SCOPE+"""
        , history(kind,object_id,code,origin,seq,happened,actor,action,old_state,new_state,stop_id) AS (
        """;
    // Only fixed projections enter the CTE. Typed searches skip unrelated tables and JSON grants.
    private static final Map<String,String> HISTORY;
    private static final String ALL;
    static {
        var sources=new LinkedHashMap<String,String>();
        sources.put("order","""
          SELECT 'order',o.id,o.code,'order',e.id,e.created_at,e.actor_id,e.action,e.from_state,e.to_state,NULL
          FROM ci_order_event e JOIN ci_work_order o ON o.id=e.order_id
          JOIN ci_point p ON p.id=o.point_id JOIN managed m ON m.id=p.area_id
        """);
        sources.put("report","""
          SELECT 'report',r.id,NULL,'report',e.id,e.created_at,e.actor_id,e.action,e.from_state,e.to_state,NULL
          FROM ci_report_event e JOIN ci_report r ON r.id=e.report_id
          JOIN ci_point p ON p.id=r.point_id JOIN managed m ON m.id=p.area_id
        """);
        sources.put("task","""
          SELECT 'task',t.id,NULL,'task',e.id,e.created_at,e.actor_id,e.action,NULL,NULL,e.task_point_id
          FROM ci_task_event e JOIN ci_task t ON t.id=e.task_id
          LEFT JOIN ci_task_point s ON s.id=e.task_point_id LEFT JOIN ci_point p ON p.id=s.point_id
          JOIN managed m ON m.id=IF(e.task_point_id IS NULL,t.area_id,p.area_id)
          UNION ALL
          SELECT 'task',t.id,NULL,'inspection',i.id,i.submitted_at,i.inspector_id,'inspect',NULL,'inspected',s.id
          FROM ci_inspection i JOIN ci_task_point s ON s.id=i.task_point_id
          JOIN ci_task t ON t.id=s.task_id JOIN ci_point p ON p.id=s.point_id JOIN managed m ON m.id=p.area_id
          UNION ALL
          SELECT 'task',t.id,NULL,'receipt',l.id,l.created_at,l.user_id,'verify',NULL,'verified',s.id
          FROM ci_request_log l JOIN ci_task_point s ON s.id=l.result_id
          JOIN ci_task t ON t.id=s.task_id JOIN ci_point p ON p.id=s.point_id JOIN managed m ON m.id=p.area_id
          WHERE l.operation=CONCAT('verifyPoint/',s.id)
        """);
        sources.put("binding","""
          SELECT 'binding',b.id,NULL,'binding',b.id,b.reviewed_at,b.reviewer_id,'reviewBinding','pending',b.status,NULL
          FROM ci_binding b JOIN managed m ON m.id=b.organization_id
          WHERE b.status IN ('approved','rejected') AND b.reviewed_at IS NOT NULL
        """);
        sources.put("person","""
          SELECT 'person',l.result_id,NULL,'receipt',l.id,l.created_at,l.user_id,SUBSTRING_INDEX(l.operation,'/',1),
            JSON_LENGTH(l.response_snapshot,'$.before'),JSON_LENGTH(l.response_snapshot,'$.after'),NULL
          FROM ci_request_log l
          JOIN JSON_TABLE(JSON_MERGE_PRESERVE(l.response_snapshot->'$.before',l.response_snapshot->'$.after'),
              '$[*]' COLUMNS(area_key VARCHAR(64) PATH '$.areaId' NULL ON ERROR)) g
          JOIN managed m ON CAST(m.id AS CHAR)=g.area_key
          WHERE JSON_TYPE(l.response_snapshot->'$.before')='ARRAY' AND JSON_TYPE(l.response_snapshot->'$.after')='ARRAY'
            AND ((l.operation='createPerson' AND JSON_LENGTH(l.response_snapshot,'$.before')=0
                   AND JSON_LENGTH(l.response_snapshot,'$.after')>0)
              OR (JSON_LENGTH(l.response_snapshot,'$.before')>0 AND (
                   (l.operation=CONCAT('grantPerson/',l.result_id) OR l.operation=CONCAT('acceptTransfer/',l.result_id)) AND JSON_LENGTH(l.response_snapshot,'$.after')>0
                OR l.operation=CONCAT('disablePerson/',l.result_id) AND JSON_LENGTH(l.response_snapshot,'$.after')=0)))
          GROUP BY l.id
          HAVING COUNT(*)=MAX(JSON_LENGTH(l.response_snapshot,'$.before')+JSON_LENGTH(l.response_snapshot,'$.after'))
        """);
        sources.put("area","""
          SELECT 'area',m.id,NULL,'receipt',l.id,l.created_at,l.user_id,SUBSTRING_INDEX(l.operation,'/',1),NULL,NULL,NULL
          FROM ci_request_log l JOIN managed m ON m.id=l.result_id
          WHERE l.operation IN ('createArea',CONCAT('renameArea/',m.id))
        """);
        sources.put("point","""
          SELECT 'point',p.id,NULL,'receipt',l.id,l.created_at,l.user_id,SUBSTRING_INDEX(l.operation,'/',1),NULL,NULL,NULL
          FROM ci_request_log l JOIN ci_point p ON p.id=l.result_id JOIN managed m ON m.id=p.area_id
          WHERE l.operation IN ('createPoint',CONCAT('renamePoint/',p.id),CONCAT('locatePoint/',p.id),
            CONCAT('enablePoint/',p.id),CONCAT('disablePoint/',p.id),CONCAT('reissuePoint/',p.id))
        """);
        sources.put("plan","""
          SELECT 'plan',p.id,NULL,'receipt',l.id,l.created_at,l.user_id,SUBSTRING_INDEX(l.operation,'/',1),NULL,NULL,NULL
          FROM ci_request_log l JOIN ci_plan p ON p.id=l.result_id JOIN managed m ON m.id=p.area_id
          WHERE l.operation IN ('createPlan',CONCAT('editPlan/',p.id),CONCAT('publishPlan/',p.id),
            CONCAT('pausePlan/',p.id),CONCAT('resumePlan/',p.id))
        """);
        sources.put("route","""
          SELECT 'route',r.id,NULL,'receipt',l.id,l.created_at,l.user_id,SUBSTRING_INDEX(l.operation,'/',1),NULL,NULL,NULL
          FROM ci_request_log l JOIN ci_route r ON r.id=l.result_id JOIN managed m ON m.id=r.area_id
          WHERE l.operation IN ('createRoute',CONCAT('reviseRoute/',r.id),CONCAT('retireRoute/',r.id))
        """);
        sources.put("template","""
          SELECT 'template',t.id,NULL,'receipt',l.id,l.created_at,l.user_id,'createTemplate',NULL,NULL,NULL
          FROM ci_request_log l JOIN ci_template t ON t.id=l.result_id JOIN managed m ON m.id=t.area_id
          WHERE l.operation='createTemplate'
          UNION ALL
          SELECT 'template',t.id,NULL,'receipt',l.id,l.created_at,l.user_id,'publishTemplate',NULL,NULL,NULL
          FROM ci_request_log l JOIN ci_template_version v ON v.id=l.result_id
          JOIN ci_template t ON t.id=v.template_id JOIN managed m ON m.id=t.area_id
          WHERE l.operation=CONCAT('publishTemplate/',t.id)
        """);
        ALL=PREFIX+String.join(" UNION ALL ",sources.values())+") ";
        sources.replaceAll((kind,source)->PREFIX+source+") ");
        HISTORY=Map.copyOf(sources);
    }

    private static Map<String,Object> row(ResultSet rs) throws SQLException {
        Map<String,Object> item=new LinkedHashMap<>();
        item.put("id",rs.getString("origin")+"-"+rs.getString("seq"));
        item.put("at",rs.getObject("happened",LocalDateTime.class).toInstant(ZoneOffset.UTC));
        item.put("kind",rs.getString("kind"));
        item.put("objectId",rs.getString("object_id"));
        item.put("action",rs.getString("action"));
        item.put("actorId",rs.getString("actor"));
        item.put("code",rs.getString("code"));
        item.put("taskPointId",rs.getString("stop_id"));
        item.put("before",rs.getString("old_state"));
        item.put("after",rs.getString("new_state"));
        item.values().removeIf(Objects::isNull);
        return item;
    }

    @GetMapping("/audit")
    public Object list(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam(required=false) String kind,@RequestParam(required=false) String number,
            @RequestParam(required=false) LocalDate from,@RequestParam(required=false) LocalDate to,
            @RequestParam(required=false) Instant asOf,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size) {
        admin.require(who,session,"audit:read");
        Instant now=Instant.now();
        if(number!=null)number=number.strip();
        if(kind!=null&&!HISTORY.containsKey(kind)||number!=null&&(number.isEmpty()||number.length()>64)
                ||from!=null&&(from.getYear()<1000||from.getYear()>9999)
                ||to!=null&&(to.getYear()<1000||to.getYear()>9999)
                ||from!=null&&to!=null&&from.isAfter(to)||asOf!=null&&(asOf.isAfter(now)||asOf.isBefore(Instant.EPOCH))
                ||page<1||size<1||size>100)
            throw new Problem(422,"INVALID_INPUT","请核对对象类型、编号、时间和分页");
        Instant cut=(asOf==null?now:asOf).truncatedTo(ChronoUnit.MILLIS);
        String where=" FROM history WHERE happened<=?";
        List<Object> args=new ArrayList<>(List.of(who.account(),LocalDateTime.ofInstant(cut,ZoneOffset.UTC)));
        String history=kind==null?ALL:HISTORY.get(kind);
        if(number!=null){
            where+=" AND (CAST(object_id AS CHAR)=? OR code=?)";
            args.add(number);
            args.add(number);
        }
        if(from!=null){where+=" AND happened>=?";args.add(utc(from));}
        if(to!=null){where+=" AND happened<?";args.add(utc(to.plusDays(1)));}
        String selection=where;
        String query=history+"SELECT *,COUNT(*) OVER() AS matched"+selection+
            " ORDER BY happened DESC,origin,seq DESC LIMIT ? OFFSET ?";
        var params=new ArrayList<>(args);
        params.add(size);
        params.add((page-1L)*size);
        return sql.query(query,rs->{
            List<Map<String,Object>> items=new ArrayList<>();
            long total=0;
            while(rs.next()){
                if(items.isEmpty())total=rs.getLong("matched");
                items.add(row(rs));
            }
            if(page>1&&items.isEmpty())total=sql.queryForObject(history+"SELECT COUNT(*)"+selection,Long.class,args.toArray());
            return Map.of("items",items,"total",total,"page",page,"asOf",cut);
        },params.toArray());
    }

    private static LocalDateTime utc(LocalDate date) {
        return date.atStartOfDay(LOCAL).withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime();
    }
}
