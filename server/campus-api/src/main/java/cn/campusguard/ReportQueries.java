package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import java.util.*;
import java.time.LocalDate;
import java.util.function.Consumer;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly=true)
public class ReportQueries {
    private final JdbcTemplate sql;
    public ReportQueries(JdbcTemplate sql) {this.sql=sql;}

    // Keep role and area together, including for accounts with several campus jobs.
    static final String ACCESS="""
        WITH RECURSIVE allowed(job,area,uid) AS (
          SELECT r.role_code,g.area_id,r.user_id FROM ci_account_role r
          JOIN ci_account_area g ON g.account_role_id=r.id JOIN ci_account u ON u.id=r.user_id
          WHERE u.id=? AND u.binding='approved'
          UNION DISTINCT SELECT a.job,b.id,a.uid FROM allowed a JOIN ci_area b ON b.parent_id=a.area
        )
        """;

    // The map is independent of list pagination. Keep orders without a model anchor in the result.
    public Object orderMap(long actor,boolean managed) {
        String visible=managed?"mgr.area IS NOT NULL":"own.area IS NOT NULL";
        var rows=sql.queryForList(ACCESS+"""
            SELECT CAST(p.id AS CHAR) AS pointId,
              CAST(IF(a.kind='floor',b.id,a.id) AS CHAR) AS buildingId,
              """+PLACE+" AS pointName, "+"""
              COUNT(*) AS openCount,
              SUM(IF(o.status IN ('assigned','review') AND o.due_at<UTC_TIMESTAMP(3),1,0)) AS overdueCount,
              anchor.building_key AS buildingKey,anchor.floor_key AS floorKey,
              anchor.x AS x,anchor.z AS z,p.latitude,p.longitude
            """+ORDER_SCOPE+"""
            LEFT JOIN ci_point_anchor anchor ON anchor.point_id=p.id AND anchor.model_version='mengxi-light-v1'
            WHERE o.status IN ('unassigned','assigned','review') AND """+" "+visible+"""
             GROUP BY p.id,a.id,b.id,anchor.id
             ORDER BY overdueCount DESC,openCount DESC,p.id
            """,actor,actor);
        rows.forEach(row->row.values().removeIf(Objects::isNull));
        return Map.of("modelVersion","mengxi-light-v1","items",rows);
    }

    // One aggregate over authorized rows, independent of pagination in the lists.
    public Map<String,Map<String,Long>> overview(long actor) {
        var counts=new LinkedHashMap<String,Map<String,Long>>();
        sql.query(ACCESS+"""
            SELECT g.job AS job, o.status AS stage, COUNT(*) AS amount
            FROM allowed g JOIN ci_point p ON p.area_id=g.area
            JOIN ci_work_order o ON o.point_id=p.id
            WHERE (g.job='admin' OR (g.job='worker' AND o.assignee_id=g.uid))
              AND o.status<>'void'
            GROUP BY g.job,o.status
            UNION ALL
            SELECT 'student', CASE WHEN r.status='pending' THEN 'pending'
                                   WHEN o.status='closed' THEN 'resolved' ELSE 'handling' END AS stage,
                   COUNT(*)
            FROM allowed g JOIN ci_point p ON p.area_id=g.area
            JOIN ci_report r ON r.point_id=p.id AND r.reporter_id=g.uid
            LEFT JOIN ci_work_order o ON o.id=r.order_id
            WHERE g.job='student' AND r.source='student' AND r.status IN ('pending','linked')
              AND (o.id IS NULL OR o.status<>'void')
            GROUP BY stage
            """,rs->{
                counts.computeIfAbsent(rs.getString(1),k->new LinkedHashMap<>())
                    .put(rs.getString(2),rs.getLong(3));
            },actor);
        return counts;
    }

    void require(long actor,String job,long area) {
        if(sql.queryForObject(ACCESS+"SELECT COUNT(*) FROM allowed WHERE job=? AND area=?",
            Integer.class,actor,job,area)==0) throw denied();
    }

    private Problem denied() {return new Problem(403,"OUT_OF_SCOPE","无权访问该记录");}
    private Problem invalid() {return new Problem(422,"INVALID_INPUT","请检查查询范围、状态和分页");}

    private Object page(String select,String from,List<Object> args,String sort,int page,int size,
                        Consumer<Map<String,Object>> format) {
        if(page<1||size<1||size>100) throw invalid();
        long count=sql.queryForObject(ACCESS+"SELECT COUNT(*) "+from,Long.class,args.toArray());
        args.add(size);
        args.add((page-1L)*size);
        var rows=sql.queryForList(ACCESS+select+from+" ORDER BY "+sort+" LIMIT ? OFFSET ?",args.toArray());
        rows.forEach(format);
        return Map.of("page",page,"total",count,"items",rows);
    }

    static final String PLACE="CONCAT_WS(' · ',IF(a.kind='floor',b.name,NULL),a.name,p.label)";
    public Object points(long actor,Long area,int page,int size) {
        var args=new ArrayList<Object>(List.of(actor));
        var from="""
            FROM ci_point p JOIN ci_area a ON a.id=p.area_id LEFT JOIN ci_area b ON b.id=a.parent_id
            JOIN allowed g ON g.area=p.area_id AND g.job='student' WHERE p.enabled=1
            """;
        if(area!=null){from+=" AND p.area_id=?";args.add(area);}
        return page("SELECT CAST(p.id AS CHAR) AS id,"+PLACE+" AS name ",from,args,"p.area_id,p.id",page,size,row->{});
    }

    private static final String REPORT="""
        SELECT CAST(r.id AS CHAR) AS id,r.version,CAST(r.point_id AS CHAR) AS pointId,
          r.source,r.category,r.note,r.status,r.reporter_id AS reporter,
          DATE_FORMAT(r.created_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS createdAt,
          DATE_FORMAT(r.decided_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS decidedAt,
          CASE WHEN r.status IN ('invalid','withdrawn') THEN r.decision_reason END AS publicReply,
          CASE WHEN r.status='pending' THEN 'received' WHEN r.status='invalid' THEN 'rejected'
               WHEN r.status='withdrawn' THEN 'withdrawn' WHEN o.status='closed' THEN 'resolved'
               WHEN o.status='unassigned' THEN 'accepted' WHEN o.status='void' THEN 'rejected'
               ELSE 'handling' END AS progress,
          (SELECT GROUP_CONCAT(file_id ORDER BY id) FROM ci_attachment_ref
           WHERE owner_type='report' AND owner_id=r.id) AS files,
          mgr.area AS managed,
        """+PLACE+" AS pointName ";
    private static final String FROM="""
        FROM ci_report r JOIN ci_point p ON p.id=r.point_id JOIN ci_area a ON a.id=p.area_id
        LEFT JOIN ci_area b ON b.id=a.parent_id LEFT JOIN ci_work_order o ON o.id=r.order_id
        LEFT JOIN allowed mgr ON mgr.job='admin' AND mgr.area=p.area_id
        LEFT JOIN allowed own ON own.area=p.area_id
          AND own.job=IF(r.source='student','student','inspector') AND r.reporter_id=?
        """;

    private void format(Map<String,Object> row,long actor,boolean manage) {
        boolean manager=row.remove("managed")!=null;
        boolean mine=((Number)row.remove("reporter")).longValue()==actor;
        var actions=new ArrayList<String>();
        if("pending".equals(row.get("status"))) {
            if(manager&&manage)actions.addAll(List.of("accept","link","reject"));
            if(mine&&"student".equals(row.get("source")))actions.add("withdraw");
        }
        row.put("actions",actions);
        files(row);
    }

    public Object list(long actor,String scope,String status,int page,int size) {
        boolean inbox="inbox".equals(scope);
        if(!inbox&&!"mine".equals(scope))throw invalid();
        var args=new ArrayList<Object>(List.of(actor,actor));
        String from=FROM+(inbox?" WHERE mgr.area IS NOT NULL":" WHERE own.area IS NOT NULL");
        if(status!=null){
            if(!Set.of("pending","linked","invalid","withdrawn").contains(status))throw invalid();
            from+=" AND r.status=?";
            args.add(status);
        }
        return page(REPORT,from,args,"r.created_at DESC,r.id DESC",page,size,row->format(row,actor,inbox));
    }

    // Web never falls back to personal access, even for an administrator with another campus job.
    private static final String MANAGED_REPORT=REPORT+
        ", CAST(o.id AS CHAR) AS orderId,o.code AS orderCode,o.status AS orderStatus,r.decision_reason AS reason ";
    private void managedRow(Map<String,Object> row,long actor) {
        format(row,actor,false);
        row.remove("actions");
        row.remove("publicReply");
    }

    public Object managedList(long actor,String status,Long id,int page,int size) {
        var args=new ArrayList<Object>(List.of(actor,actor));
        String from=FROM+" WHERE mgr.area IS NOT NULL";
        if(status!=null){
            if(!Set.of("pending","linked","invalid","withdrawn").contains(status))throw invalid();
            from+=" AND r.status=?";
            args.add(status);
        }
        if(id!=null){
            if(id<1)throw invalid();
            from+=" AND r.id=?";
            args.add(id);
        }
        return page(MANAGED_REPORT,from,args,"r.created_at DESC,r.id DESC",page,size,row->managedRow(row,actor));
    }

    public Map<String,Object> managedReport(long actor,long id) {
        var rows=sql.queryForList(ACCESS+MANAGED_REPORT+FROM+
            " WHERE mgr.area IS NOT NULL AND r.id=?",actor,actor,id);
        if(rows.isEmpty())throw new Problem(404,"RESOURCE_MISSING","当前辖区内未找到上报");
        var row=rows.get(0);
        managedRow(row,actor);
        return row;
    }

    public Map<String,Object> detail(long actor,long id) {
        var rows=sql.queryForList(ACCESS+REPORT+FROM+
            " WHERE r.id=? AND (mgr.area IS NOT NULL OR own.area IS NOT NULL)",actor,actor,id);
        if(rows.isEmpty()){
            if(sql.queryForObject("SELECT COUNT(*) FROM ci_report WHERE id=?",Integer.class,id)==0)
                throw new Problem(404,"RESOURCE_MISSING","上报不存在");
            throw denied();
        }
        var row=rows.get(0);
        format(row,actor,true);
        return row;
    }

    static final String ORDER="""
        SELECT CAST(o.id AS CHAR) AS id,o.code,o.version,CAST(o.point_id AS CHAR) AS pointId,
          o.category,o.status,o.priority,CAST(o.assignee_id AS CHAR) AS assigneeId,
          DATE_FORMAT(o.due_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS dueAt,
          IF(o.due_at<UTC_TIMESTAMP(3) AND o.status IN ('assigned','review'),1,0) AS overdue
        """;

    static void formatOrder(Map<String,Object> row) {
        row.values().removeIf(Objects::isNull);
        row.put("overdue",((Number)row.get("overdue")).intValue()!=0);
        boolean admin=row.remove("managed")!=null;
        String status=(String)row.get("status");
        boolean owner=row.remove("owned")!=null;
        boolean involved=row.remove("involved") instanceof Number n && n.intValue()!=0;
        var actions=new ArrayList<String>();
        if(admin&&"unassigned".equals(status))actions.addAll(List.of("assign","merge","void"));
        if(admin&&"assigned".equals(status))actions.add("transfer");
        if(owner&&"assigned".equals(status))actions.add("submit");
        if(admin&&!involved&&"review".equals(status))actions.add("review");
        row.put("actions",actions);
    }

    private static final String ORDER_SCOPE="""
        FROM ci_work_order o JOIN ci_point p ON p.id=o.point_id
        JOIN ci_area a ON a.id=p.area_id LEFT JOIN ci_area b ON b.id=a.parent_id
        LEFT JOIN ci_account person ON person.id=o.assignee_id
        LEFT JOIN allowed mgr ON mgr.area=p.area_id AND mgr.job='admin'
        LEFT JOIN allowed own ON own.area=p.area_id AND own.job='worker' AND o.assignee_id=?
        """;
    private static final String ORDER_INFO=ORDER+", "+PLACE+" AS pointName, "+"""
        CAST(p.area_id AS CHAR) AS areaId,person.display_name AS assigneeName,mgr.area AS managed,own.area AS owned,
        (SELECT COUNT(*) FROM ci_repair_round rr WHERE rr.order_id=o.id AND rr.worker_id=mgr.uid) AS involved
        """;

    public Object orders(long actor,String scope,Long point,String category,String status,boolean open,Boolean overdue,String keyword,LocalDate start,LocalDate end,int page,int size) {
        return orders(actor,scope,point,category,status,open,overdue,keyword,start,end,page,size,row->{});
    }

    public Object orders(long actor,String scope,Long point,String category,String status,boolean open,Boolean overdue,String keyword,LocalDate start,LocalDate end,int page,int size,
                         Consumer<Map<String,Object>> project) {
        if(scope!=null&&!Set.of("mine","managed").contains(scope))throw invalid();
        var args=new ArrayList<Object>(List.of(actor,actor));
        String from=ORDER_SCOPE+"""
            LEFT JOIN ci_report original ON original.id=(SELECT MIN(r.id) FROM ci_report r WHERE r.order_id=o.id)
              AND mgr.area IS NOT NULL
            """;
        boolean mine="mine".equals(scope);
        from+=mine?" WHERE own.area IS NOT NULL":"managed".equals(scope)?" WHERE mgr.area IS NOT NULL":
            " WHERE (mgr.area IS NOT NULL OR own.area IS NOT NULL)";
        if(keyword!=null && keyword.length()>80 || start!=null && end!=null && start.isAfter(end))throw invalid();
        if(keyword!=null&&!keyword.isBlank()){
            String term=keyword.replaceAll("[\\s·　]+","").toLowerCase(Locale.ROOT);
            if(term.isEmpty())throw invalid();
            from+=" AND (LOCATE(?,LOWER(o.code))>0 OR LOCATE(?,LOWER(REPLACE(REPLACE("+PLACE+",' ',''),'·','')))>0)";
            args.add(term);
            args.add(term);
        }
        if(start!=null){from+=" AND o.created_at>=?";args.add(start.atStartOfDay().minusHours(8));}
        if(end!=null){from+=" AND o.created_at<?";args.add(end.plusDays(1).atStartOfDay().minusHours(8));}
        if(point!=null){if(point<1)throw invalid();from+=" AND o.point_id=?";args.add(point);}
        if(category!=null){if(category.isBlank()||category.length()>128)throw invalid();from+=" AND o.category=?";args.add(category);}
        if(status!=null){
            if(!Set.of("unassigned","assigned","review","closed","void").contains(status))throw invalid();
            from+=" AND o.status=?";
            args.add(status);
        }
        if(open)from+=" AND o.status IN ('unassigned','assigned','review')";
        if(overdue!=null){from+=" AND IF(o.due_at<UTC_TIMESTAMP(3) AND o.status IN ('assigned','review'),1,0)=?";args.add(overdue);}
        String select=ORDER_INFO+"""
            ,original.note AS originalNote,
            DATE_FORMAT(original.created_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS originalTime
            """;
        String sort=mine?"o.status='assigned' DESC,o.due_at,o.id":
            "COALESCE((SELECT MAX(e.created_at) FROM ci_order_event e WHERE e.order_id=o.id),o.created_at) DESC,o.id DESC";
        return page(select,from,args,sort,page,size,row->{
            if(mine){row.remove("managed");row.remove("originalNote");row.remove("originalTime");}
            if("managed".equals(scope))row.remove("owned");
            formatOrder(row);
            project.accept(row);
        });
    }

    public Object candidates(long actor,long point,String category,int page,int size) {
        return candidates(actor,point,category,page,size,null);
    }

    public Object candidates(long actor,long point,String category,int page,int size,Long exclude) {
        var args=new ArrayList<Object>(List.of(actor,actor,point,category));
        String from=ORDER_SCOPE+"""
            LEFT JOIN ci_report original ON original.id=(SELECT MIN(r.id) FROM ci_report r WHERE r.order_id=o.id)
            WHERE mgr.area IS NOT NULL AND o.point_id=? AND o.category=?
              AND o.status IN ('unassigned','assigned','review')
            """;
        if(exclude!=null){
            from+=" AND o.id<>?";
            args.add(exclude);
        }
        return page("""
            SELECT CAST(o.id AS CHAR) AS id,o.code,o.version,o.status,original.note AS originalNote,
              DATE_FORMAT(o.created_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS createdAt
            """,from,args,"o.created_at DESC,o.id DESC",page,size,row->row.values().removeIf(Objects::isNull));
    }

    public Map<String,Object> order(long actor,long id) {
        return order(actor,id,false);
    }

    public Map<String,Object> managedOrder(long actor,long id) {
        return order(actor,id,true);
    }

    // Worker and merge candidate lists only need the authorized order's current scope and stage.
    public Map<String,Object> managedSummary(long actor,long id) {
        return orderInfo(actor,id,true);
    }

    private Map<String,Object> orderInfo(long actor,long id,boolean managedOnly) {
        String access=managedOnly?"mgr.area IS NOT NULL":"(mgr.area IS NOT NULL OR own.area IS NOT NULL)";
        var rows=sql.queryForList(ACCESS+ORDER_INFO+ORDER_SCOPE+" WHERE o.id=? AND "+access,actor,actor,id);
        if(rows.isEmpty()){
            if(managedOnly)throw new Problem(404,"RESOURCE_MISSING","辖区内未找到该工单");
            if(sql.queryForObject("SELECT COUNT(*) FROM ci_work_order WHERE id=?",Integer.class,id)==0)
                throw new Problem(404,"RESOURCE_MISSING","工单不存在");
            throw denied();
        }
        var row=rows.get(0);
        formatOrder(row);
        return row;
    }

    private Map<String,Object> order(long actor,long id,boolean managedOnly) {
        var row=orderInfo(actor,id,managedOnly);
        var sources=sql.queryForList("""
            SELECT CAST(r.id AS CHAR) AS id,r.note,DATE_FORMAT(r.created_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS createdAt,
              (SELECT GROUP_CONCAT(file_id ORDER BY id) FROM ci_attachment_ref
               WHERE owner_type='report' AND owner_id=r.id) AS files
            FROM ci_report r WHERE r.order_id=? ORDER BY r.id
            """,id);
        sources.forEach(ReportQueries::files);
        row.put("reportIds",sources.stream().map(r->r.get("id")).toList());
        row.put("sources",sources);
        var rounds=sql.queryForList("""
            SELECT CAST(r.id AS CHAR) AS id,r.round_no AS roundNo,CAST(r.worker_id AS CHAR) AS workerId,
              u.display_name AS workerName,r.note,DATE_FORMAT(r.submitted_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS submittedAt,
              v.decision,v.reason,DATE_FORMAT(v.reviewed_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS reviewedAt,
              (SELECT GROUP_CONCAT(file_id ORDER BY id) FROM ci_attachment_ref
                WHERE owner_type='round' AND owner_id=r.id) AS files
            FROM ci_repair_round r JOIN ci_account u ON u.id=r.worker_id LEFT JOIN ci_review v ON v.round_id=r.id
            WHERE r.order_id=? ORDER BY r.round_no DESC
            """,id);
        rounds.forEach(ReportQueries::files);
        row.put("rounds",rounds);
        var events=sql.queryForList("""
            SELECT CAST(e.id AS CHAR) AS id,DATE_FORMAT(e.created_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS `at`,
              e.action,COALESCE(u.display_name,'系统') AS actor,e.reason,
              prev.display_name AS oldAssigneeName,dest.display_name AS assigneeName,
              e.payload->>'$.sourceCode' AS sourceCode,e.payload->>'$.targetCode' AS targetCode
            FROM ci_order_event e LEFT JOIN ci_account u ON u.id=e.actor_id
            LEFT JOIN ci_account prev ON prev.id=e.payload->>'$.oldAssigneeId'
            LEFT JOIN ci_account dest ON dest.id=e.payload->>'$.assigneeId'
            WHERE e.order_id=? ORDER BY e.created_at DESC,e.id DESC
            """,id);
        events.forEach(event->event.values().removeIf(Objects::isNull));
        row.put("events",events);
        return row;
    }

    private static void files(Map<String,Object> row) {
        Object ids=row.remove("files");
        row.put("fileIds",ids==null?List.of():Arrays.asList(ids.toString().split(",")));
        row.values().removeIf(Objects::isNull);
    }

    // Check the exact current order association, including after a merge.
    public boolean managedPhoto(long actor,long order,long file) {
        return sql.queryForObject(ACCESS+"""
            SELECT COUNT(*) FROM ci_work_order o JOIN ci_point p ON p.id=o.point_id
            JOIN allowed g ON g.job='admin' AND g.area=p.area_id
            JOIN ci_attachment_ref f ON f.file_id=?
            LEFT JOIN ci_report r ON f.owner_type='report' AND r.id=f.owner_id
            LEFT JOIN ci_repair_round t ON f.owner_type='round' AND t.id=f.owner_id
            WHERE o.id=? AND o.id=COALESCE(r.order_id,t.order_id)
            """,Integer.class,actor,file,order)>0;
    }

    // Re-evaluate ownership at ticket issue AND download, including inspection-origin reports.
    public boolean canReadOrderPhoto(long actor,long file) {
        return sql.queryForObject(ACCESS+"""
            SELECT COUNT(*) FROM ci_attachment_ref f
            LEFT JOIN ci_report r ON f.owner_type='report' AND r.id=f.owner_id
            LEFT JOIN ci_repair_round t ON f.owner_type='round' AND t.id=f.owner_id
            JOIN ci_work_order o ON o.id=COALESCE(r.order_id,t.order_id)
            JOIN ci_point p ON p.id=o.point_id JOIN allowed g ON g.area=p.area_id
            WHERE f.file_id=? AND (g.job='admin' OR (g.job='worker' AND o.assignee_id=?))
            """,Integer.class,actor,file,actor)>0;
    }
}
