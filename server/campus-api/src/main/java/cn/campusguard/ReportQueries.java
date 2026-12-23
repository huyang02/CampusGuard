package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import java.util.*;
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
        WITH RECURSIVE allowed(job,area) AS (
          SELECT r.role_code,g.area_id FROM ci_account_role r
          JOIN ci_account_area g ON g.account_role_id=r.id JOIN ci_account u ON u.id=r.user_id
          WHERE u.id=? AND u.binding='approved'
          UNION DISTINCT SELECT a.job,b.id FROM allowed a JOIN ci_area b ON b.parent_id=a.area
        )
        """;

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
        row.put("fileIds",Arrays.asList(row.remove("files").toString().split(",")));
        row.values().removeIf(Objects::isNull);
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
          o.category,o.status,CAST(o.assignee_id AS CHAR) AS assigneeId,
          DATE_FORMAT(o.due_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS dueAt,
          IF(o.due_at<UTC_TIMESTAMP(3) AND o.status IN ('assigned','review'),1,0) AS overdue
        """;

    static void formatOrder(Map<String,Object> row) {
        row.values().removeIf(Objects::isNull);
        row.put("overdue",((Number)row.get("overdue")).intValue()!=0);
        row.put("actions",List.of());
    }

    public Object orders(long actor,Long point,String category,String status,boolean open,Boolean overdue,int page,int size) {
        var args=new ArrayList<Object>(List.of(actor,actor));
        String from="""
            FROM ci_work_order o JOIN ci_point p ON p.id=o.point_id
            JOIN ci_area a ON a.id=p.area_id LEFT JOIN ci_area b ON b.id=a.parent_id
            LEFT JOIN ci_report original ON original.id=(SELECT MIN(r.id) FROM ci_report r WHERE r.order_id=o.id)
              AND EXISTS (SELECT 1 FROM allowed admin WHERE admin.area=p.area_id AND admin.job='admin')
            WHERE EXISTS (SELECT 1 FROM allowed g WHERE g.area=p.area_id AND
              (g.job='admin' OR (g.job='worker' AND o.assignee_id=?)))
            """;
        if(point!=null){if(point<1)throw invalid();from+=" AND o.point_id=?";args.add(point);}
        if(category!=null){if(category.isBlank()||category.length()>128)throw invalid();from+=" AND o.category=?";args.add(category);}
        if(status!=null){
            if(!Set.of("unassigned","assigned","review","closed","void").contains(status))throw invalid();
            from+=" AND o.status=?";args.add(status);
        }
        if(open)from+=" AND o.status IN ('unassigned','assigned','review')";
        if(overdue!=null){from+=" AND IF(o.due_at<UTC_TIMESTAMP(3) AND o.status IN ('assigned','review'),1,0)=?";args.add(overdue);}
        // Only area administrators may compare original descriptions before linking.
        String select=ORDER+", "+PLACE+" AS pointName, "+"""
            original.note AS originalNote,
            DATE_FORMAT(original.created_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS originalTime
            """;
        String sort="COALESCE((SELECT MAX(e.created_at) FROM ci_order_event e WHERE e.order_id=o.id),o.created_at) DESC,o.id DESC";
        return page(select,from,args,sort,page,size,ReportQueries::formatOrder);
    }
}
