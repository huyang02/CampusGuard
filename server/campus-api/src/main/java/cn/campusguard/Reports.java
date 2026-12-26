package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
@Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
public class Reports {
    public record Create(@NotBlank @Size(max=80) String requestId,
        @NotNull @Pattern(regexp="[1-9][0-9]{0,19}") String pointId,
        @NotBlank @Size(max=128) String category,@NotBlank @Size(max=500) String note,
        @NotEmpty @Size(max=6) List<@NotNull @Pattern(regexp="[1-9][0-9]{0,19}") String> fileIds) {}
    public record Accept(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version) {}
    public record Decision(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version,
        @NotBlank @Size(max=500) String reason) {}
    public record Link(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version,
        @NotBlank @Size(max=500) String reason,@NotNull @Pattern(regexp="[1-9][0-9]{0,19}") String orderId,
        @NotNull @PositiveOrZero Long orderVersion) {}

    private final JdbcTemplate sql;
    private final Inspections inspections;
    private final PointCatalog catalog;
    private final ObjectMapper json;
    private final ReportQueries queries;
    private final Subscriptions subscriptions;
    public Reports(Subscriptions subscriptions,JdbcTemplate sql,Inspections inspections,PointCatalog catalog,ObjectMapper json,ReportQueries queries){
        this.subscriptions=subscriptions;
        this.sql=sql;
        this.inspections=inspections;
        this.catalog=catalog;
        this.json=json;
        this.queries=queries;
    }

    public Object create(long actor,Create body) throws Exception {
        long point=Long.parseLong(body.pointId());
        var areas=sql.queryForList("SELECT area_id FROM ci_point WHERE id=? FOR UPDATE",Long.class,point);
        if(areas.isEmpty())throw new Problem(404,"RESOURCE_MISSING","找不到该点位");
        catalog.lock(actor);
        queries.require(actor,"student",areas.get(0));
        String payload=json.writeValueAsString(body);
        Object prior=catalog.receipt(actor,"createReport",body.requestId(),payload);
        if(prior!=null)return prior;
        if(!sql.queryForObject("SELECT enabled FROM ci_point WHERE id=?",Boolean.class,point))
            throw new Problem(409,"POINT_UNAVAILABLE","点位已停用，请重新选择");
        var ids=new TreeSet<Long>();
        for(String file:body.fileIds())if(!ids.add(Long.valueOf(file)))
            throw new Problem(422,"INVALID_INPUT","请不要重复添加同一张照片");
        inspections.claim(actor,ids);
        sql.update("""
            INSERT INTO ci_report(reporter_id,source,point_id,category,note)
            VALUES(?,'student',?,?,?)
            """,actor,point,body.category().strip(),body.note().strip());
        long id=lastId();
        for(String file:body.fileIds())sql.update(
            "INSERT INTO ci_attachment_ref(file_id,owner_type,owner_id) VALUES(?,'report',?)",Long.valueOf(file),id);
        sql.update("INSERT INTO ci_report_event(report_id,actor_id,action,to_state) VALUES(?,?,'submit','pending')",id,actor);
        long event=lastId();
        for(long admin:inspections.managers(point)){
            notice(admin,id,event,"收到师生上报，待受理");
            subscriptions.enqueue(admin,WeChatPush.Scene.report,"report-event:"+event,id,0);
        }
        return save(actor,"createReport",body.requestId(),payload,id,queries.detail(actor,id));
    }

    public Object accept(long actor,long id,Accept body) throws Exception {
        return decide(actor,id,"accept",body.requestId(),body.version(),null,body);
    }
    public Object link(long actor,long id,Link body) throws Exception {
        return decide(actor,id,"link",body.requestId(),body.version(),body.reason().strip(),body);
    }
    public Object resolve(long actor,long id,String action,Decision body) throws Exception {
        return decide(actor,id,action,body.requestId(),body.version(),body.reason().strip(),body);
    }

    private Object decide(long actor,long id,String action,String request,long version,String reason,Object body) throws Exception {
        // This request key includes the report id. The report lock serializes retries.
        // Do not lock the actor: the competing decision may notify that same account.
        var rows=sql.queryForList("SELECT point_id FROM ci_report WHERE id=?",Long.class,id);
        if(rows.isEmpty())throw new Problem(404,"RESOURCE_MISSING","上报不存在");
        long point=rows.get(0);
        long area=sql.queryForObject("SELECT area_id FROM ci_point WHERE id=? FOR UPDATE",Long.class,point);
        var row=sql.queryForMap("SELECT reporter_id,source,status,category,version FROM ci_report WHERE id=? FOR UPDATE",id);
        long author=((Number)row.get("reporter_id")).longValue();
        boolean withdraw="withdraw".equals(action);
        queries.require(actor,withdraw?"student":"admin",area);
        if(withdraw&&(author!=actor||!"student".equals(row.get("source"))))
            throw new Problem(403,"OUT_OF_SCOPE","只能撤回本人主动上报的记录");

        String op=action+"Report/"+id;
        String payload=json.writeValueAsString(body);
        Object prior=catalog.receipt(actor,op,request,payload);
        if(prior!=null)return prior;
        if(!"pending".equals(row.get("status"))||version!=((Number)row.get("version")).longValue())
            throw new Problem(409,"VERSION_CONFLICT","上报已处理，请刷新进度");

        Long order=null;
        String category=row.get("category").toString();
        boolean accept="accept".equals(action);
        if(accept){
            sql.update("INSERT INTO ci_work_order(code,point_id,category) VALUES(?,?,?)","CG-R-"+id,point,category);
            order=lastId();
            sql.update("""
                INSERT INTO ci_order_event(order_id,actor_id,action,to_state,payload)
                VALUES(?,?,'create','unassigned',JSON_OBJECT('reportId',?))
                """,order,actor,String.valueOf(id));
        }else if(body instanceof Link link){
            order=Long.valueOf(link.orderId());
            // New evidence invalidates pending decisions based on the earlier order.
            var states=sql.queryForList("""
                SELECT status FROM ci_work_order WHERE id=? AND point_id=? AND category=? AND version=?
                 AND status IN ('unassigned','assigned','review') FOR UPDATE
                """,String.class,order,point,category,link.orderVersion());
            if(states.isEmpty())throw new Problem(409,"VERSION_CONFLICT","目标工单不可关联，请刷新候选工单");
            sql.update("UPDATE ci_work_order SET version=version+1 WHERE id=?",order);
            sql.update("""
                INSERT INTO ci_order_event(order_id,actor_id,action,from_state,to_state,payload)
                VALUES(?,?,'link',?,?,JSON_OBJECT('reportId',?))
                """,order,actor,states.get(0),states.get(0),String.valueOf(id));
        }
        String status=order!=null?"linked":withdraw?"withdrawn":"invalid";
        sql.update("""
            UPDATE ci_report SET status=?,order_id=?,decision_reason=?,decided_by=?,decided_at=UTC_TIMESTAMP(3),
              version=version+1 WHERE id=?
            """,status,order,reason,actor,id);
        sql.update("""
            INSERT INTO ci_report_event(report_id,actor_id,action,from_state,to_state,reason,payload)
            VALUES(?,?,?,'pending',?,?,JSON_OBJECT('orderId',?))
            """,id,actor,action,status,reason,order==null?null:order.toString());
        long event=lastId();
        if(withdraw){
            for(long admin:inspections.managers(point))notice(admin,id,event,"师生已撤回上报");
        }else notice(author,id,event,order==null?"上报未受理，请查看原因":"上报已受理，请查看进度");

        Map<String,Object> result;
        if(accept){
            result=sql.queryForMap(ReportQueries.ORDER+"FROM ci_work_order o WHERE o.id=?",order);
            ReportQueries.formatOrder(result);
        }else result=Map.of("id",String.valueOf(id),"version",version+1,"status",status,"eventId",String.valueOf(event));
        return save(actor,op,request,payload,id,result);
    }

    private Object save(long actor,String op,String request,String payload,long id,Object result) throws Exception {
        sql.update("""
            INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary,result_id,response_snapshot)
            VALUES(?,?,?,SHA2(?,256),?,JSON_OBJECT('response',CAST(? AS JSON)))
            """,actor,op,request,payload,id,json.writeValueAsString(result));
        return result;
    }
    private void notice(long user,long id,long event,String title){
        sql.update("INSERT INTO ci_notice(recipient_id,event_key,title,target_type,target_id) VALUES(?,?,?,'report',?)",
            user,"report-event:"+event,title,id);
    }
    private long lastId(){return sql.queryForObject("SELECT LAST_INSERT_ID()",Long.class);}
}
