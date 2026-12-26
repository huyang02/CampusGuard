package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import com.fasterxml.jackson.databind.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
public class Inspections {
    public record Submission(@NotBlank @Size(max=80) String requestId,
                             @NotNull @PositiveOrZero Long version,
                             @NotEmpty List<@NotNull @Valid Result> items,
                             @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                             @Min(1) @Max(100000) Integer accuracy,
                             @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                             @Min(0) @Max(20100000) Integer distance) {}
    public record Result(@NotBlank @Size(max=128) String key,
                         @NotNull @Pattern(regexp="normal|abnormal") String verdict,
                         @Size(max=500) String note,
                         @Size(max=6) List<@NotNull @Pattern(regexp="[1-9][0-9]{0,19}") String> fileIds) {}

    private final JdbcTemplate sql;
    private final ObjectMapper json;
    private final PointCatalog catalog;
    private final Verification verification;
    private final MissedStops missed;

    public Inspections(MissedStops missed,JdbcTemplate sql,ObjectMapper json,PointCatalog catalog,Verification verification) {
        this.missed=missed;
        this.sql=sql;
        this.json=json;
        this.catalog=catalog;
        this.verification=verification;
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object submit(long actor,long id,Submission body) throws Exception {
        var point=verification.lockPoint(actor,id);
        String operation="submitInspection/"+id;
        String payload=json.writeValueAsString(body);
        Object previous=catalog.receipt(actor,operation,body.requestId(),payload);
        if(previous!=null) return previous;

        // The scoped query hides stale QR verification. The database also constrains
        // verified_by to equal the assigned inspector on verified and inspected rows.
        var target=point.target();
        if(point.version()!=body.version() || !"verified".equals(target.get("status"))
            || ((Number)target.get("active")).intValue()==0)
            throw new Problem(409,"VERSION_CONFLICT","请刷新班次，确认点位仍在核验有效期内");

        if(body.distance()!=null && body.accuracy()==null)throw invalid("请同时提供定位精度");
        var definitions=new LinkedHashMap<String,JsonNode>();
        for(var item:json.readTree(target.get("snapshot").toString()).required("items"))
            definitions.put(item.required("key").asText(),item);
        var answers=validate(body.items(),definitions);
        claimPhotos(actor,body.items());

        var submitted=Instant.now().truncatedTo(ChronoUnit.MILLIS);
        sql.update("INSERT INTO ci_inspection(task_point_id,inspector_id,submitted_at) VALUES(?,?,?)",
            id,actor,java.sql.Timestamp.from(submitted));
        long inspection=lastId();
        var reports=new ArrayList<Map<String,String>>();
        for(var entry:definitions.entrySet()) {
            Result answer=answers.get(entry.getKey());
            String note=answer.note()==null?null:answer.note().strip();
            sql.update("INSERT INTO ci_item_result(inspection_id,item_key,verdict,note) VALUES(?,?,?,?)",
                inspection,answer.key(),answer.verdict(),note);
            if("abnormal".equals(answer.verdict())) {
                long item=lastId();
                String category=entry.getValue().required("category").asText();
                reports.add(report(actor,point.physical(),item,category,answer));
            }
        }
        // Preserve any location already attached during QR verification.
        if(body.accuracy()!=null)sql.update("""
            UPDATE ci_task_point SET location_accuracy=?,location_distance=?
            WHERE id=? AND location_accuracy IS NULL
            """,body.accuracy(),body.distance(),id);
        sql.update("UPDATE ci_task_point SET status='inspected',version=version+1 WHERE id=?",id);
        missed.record(point.task());
        int remaining=sql.queryForObject("""
            SELECT COUNT(*) FROM ci_task_point p LEFT JOIN ci_inspection i ON i.task_point_id=p.id
            WHERE p.task_id=? AND i.id IS NULL
            """,Integer.class,point.task());
        if(remaining==0) sql.update("""
            UPDATE ci_task SET status='completed',completed_at=?,version=version+1 WHERE id=?
            """,java.sql.Timestamp.from(submitted),point.task());

        var receipt=Map.of("inspectionId",String.valueOf(inspection),"taskPointId",String.valueOf(id),
            "submittedAt",submitted.toString(),"remaining",remaining,"reports",reports);
        sql.update("""
            INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary,result_id,response_snapshot)
            VALUES(?,?,?,SHA2(?,256),?,JSON_OBJECT('response',CAST(? AS JSON)))
            """,actor,operation,body.requestId(),payload,inspection,json.writeValueAsString(receipt));
        return receipt;
    }

    private Map<String,Result> validate(List<Result> items,Map<String,JsonNode> definitions) {
        var answers=new HashMap<String,Result>();
        if(items.size()!=definitions.size()) throw invalid("请填写全部检查项");
        for(var item:items) {
            var definition=definitions.get(item.key());
            if(definition==null || answers.put(item.key(),item)!=null)
                throw invalid("检查项重复或不属于当前点位");
            int count=item.fileIds()==null?0:item.fileIds().size();
            if("normal".equals(item.verdict())) {
                if(item.note()!=null || count!=0) throw invalid("正常项无需说明或附件");
            } else if(item.note()==null || item.note().isBlank() ||
                      count<definition.required("minAbnormalPhotos").asInt()) {
                throw invalid("请补全异常说明和现场照片");
            }
        }
        return answers;
    }

    private void claimPhotos(long actor,List<Result> items) {
        var ids=new TreeSet<Long>();
        for(var item:items) {
            if(item.fileIds()==null) continue;
            for(String file:item.fileIds())
                if(!ids.add(Long.valueOf(file))) throw invalid("每张照片只能用于一个检查项");
        }
        claim(actor,ids);
    }

    void claim(long actor,Collection<Long> ids) {
        for(long id:ids) {
            int count=sql.update("""
                UPDATE ci_attachment SET status='bound',version=version+1
                WHERE id=? AND uploader_id=? AND status='ready' AND expires_at>UTC_TIMESTAMP(3)
                """,id,actor);
            if(count!=1) throw invalid("照片已失效或不可用，请重新拍摄");
        }
    }

    private Map<String,String> report(long actor,long point,long item,String category,Result answer) {
        var result=new LinkedHashMap<String,String>();
        result.put("itemKey",answer.key());
        int matches=sql.queryForObject("""
            SELECT COUNT(*) FROM ci_work_order WHERE point_id=? AND category=?
              AND status IN ('unassigned','assigned','review')
            """,Integer.class,point,category);
        Long order=null;
        if(matches==0) {
            sql.update("INSERT INTO ci_work_order(code,point_id,category) VALUES(?,?,?)","CG-I-"+item,point,category);
            order=lastId();
            sql.update("INSERT INTO ci_order_event(order_id,actor_id,action,to_state) VALUES(?,?,'create','unassigned')",
                order,actor);
            result.put("orderId",order.toString());
        }
        String status=order==null?"pending":"linked";
        sql.update("""
            INSERT INTO ci_report(reporter_id,source,item_result_id,point_id,category,note,status,order_id)
            VALUES(?,'inspection',?,?,?,?,?,?)
            """,actor,item,point,category,answer.note().strip(),status,order);
        long report=lastId();
        result.put("reportId",String.valueOf(report));
        sql.update("INSERT INTO ci_report_event(report_id,actor_id,action,to_state) VALUES(?,?,'submit',?)",
            report,actor,status);
        for(String file:answer.fileIds())
            sql.update("INSERT INTO ci_attachment_ref(file_id,owner_type,owner_id) VALUES(?,'item',?),(?,'report',?)",
                Long.valueOf(file),item,Long.valueOf(file),report);

        for(long user:managers(point))
            sql.update("INSERT INTO ci_notice(recipient_id,event_key,title,target_type,target_id) VALUES(?,?,?,?,?)",
                user,"inspection-report:"+report,order==null?"巡检异常待核实":"巡检工单待派发",
                order==null?"report":"order",order==null?report:order);
        return result;
    }

    @Transactional(readOnly=true)
    public Object detail(long actor,long id) throws Exception {
        var rows=sql.queryForList("""
            SELECT p.id AS stop,p.task_id,q.area_id,i.inspector_id,
              DATE_FORMAT(i.submitted_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS submitted
            FROM ci_inspection i JOIN ci_task_point p ON p.id=i.task_point_id
            JOIN ci_point q ON q.id=p.point_id WHERE i.id=?
            """,id);
        if(rows.isEmpty()) throw new Problem(404,"RESOURCE_MISSING","实查记录不存在");
        var row=rows.get(0);
        requireReader(actor,row.get("area_id"),row.get("inspector_id"));
        var items=new LinkedHashMap<Long,Map<String,Object>>();
        var reports=new ArrayList<Map<String,String>>();
        var evidence=new HashMap<Long,List<String>>();
        sql.query("""
            SELECT r.id,r.item_key,r.verdict,r.note,f.file_id,b.id AS report_id,b.order_id
            FROM ci_item_result r
            LEFT JOIN ci_attachment_ref f ON f.owner_type='item' AND f.owner_id=r.id
            LEFT JOIN ci_report b ON b.item_result_id=r.id
            WHERE r.inspection_id=? ORDER BY r.id,f.id
            """,rs->{
                long result=rs.getLong("id");
                if(!items.containsKey(result)) {
                    var item=new LinkedHashMap<String,Object>();
                    item.put("key",rs.getString("item_key"));
                    item.put("verdict",rs.getString("verdict"));
                    if("abnormal".equals(rs.getString("verdict"))) {
                        item.put("note",rs.getString("note"));
                        evidence.put(result,new ArrayList<>());
                        item.put("fileIds",evidence.get(result));
                        var report=new LinkedHashMap<String,String>();
                        report.put("itemKey",rs.getString("item_key"));
                        report.put("reportId",rs.getString("report_id"));
                        if(rs.getString("order_id")!=null) report.put("orderId",rs.getString("order_id"));
                        reports.add(report);
                    }
                    items.put(result,item);
                }
                if(rs.getString("file_id")!=null && evidence.containsKey(result))
                    evidence.get(result).add(rs.getString("file_id"));
            },id);
        var saved=sql.queryForList("""
            SELECT response_snapshot->'$.response' FROM ci_request_log
            WHERE user_id=? AND operation=? AND result_id=?
            """,String.class,row.get("inspector_id"),"submitInspection/"+row.get("stop"),id);
        Object receipt;
        if(!saved.isEmpty()) receipt=json.readTree(saved.get(0));
        else {
            // Seed records predate request receipts. Recover the count as of submission.
            int remaining=sql.queryForObject("""
                SELECT COUNT(*) FROM ci_task_point p LEFT JOIN ci_inspection i ON i.task_point_id=p.id
                JOIN ci_inspection original ON original.id=?
                WHERE p.task_id=? AND (i.id IS NULL OR (i.submitted_at,i.id)>(original.submitted_at,original.id))
                """,Integer.class,id,row.get("task_id"));
            receipt=Map.of("inspectionId",String.valueOf(id),"taskPointId",row.get("stop").toString(),
                "submittedAt",row.get("submitted"),"reports",reports,"remaining",remaining);
        }
        return Map.of("receipt",receipt,"items",items.values());
    }

    List<Long> managers(long point) {
        return sql.queryForList("""
            WITH RECURSIVE areas(id) AS (
              SELECT area_id FROM ci_point WHERE id=?
              UNION DISTINCT SELECT a.parent_id FROM ci_area a JOIN areas b ON b.id=a.id WHERE a.parent_id IS NOT NULL
            )
            SELECT DISTINCT r.user_id FROM areas a JOIN ci_account_area g ON g.area_id=a.id
              JOIN ci_account_role r ON r.id=g.account_role_id AND r.role_code='admin'
              JOIN ci_account u ON u.id=r.user_id AND u.binding='approved'
            ORDER BY r.user_id
            """,Long.class,point);
    }

    void requireReader(long actor,Object area,Object inspector) {
        int grants=sql.queryForObject("""
            WITH RECURSIVE areas(id) AS (
              SELECT CAST(? AS SIGNED)
              UNION DISTINCT SELECT a.parent_id FROM ci_area a JOIN areas b ON b.id=a.id WHERE a.parent_id IS NOT NULL
            )
            SELECT COUNT(*) FROM areas a JOIN ci_account_area g ON g.area_id=a.id
              JOIN ci_account_role r ON r.id=g.account_role_id
              JOIN ci_account u ON u.id=r.user_id AND u.binding='approved'
            WHERE r.user_id=? AND (r.role_code='admin' OR (r.role_code='inspector' AND r.user_id=?))
            """,Integer.class,area,actor,inspector);
        if(grants==0) throw new Problem(403,"OUT_OF_SCOPE","无权查看这条实查记录");
    }

    private Problem invalid(String message) {return new Problem(422,"INVALID_INPUT",message);}
    private long lastId() {return sql.queryForObject("SELECT LAST_INSERT_ID()",Long.class);}
}
