package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
public class Orders {
    public record Assign(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version,
        @NotNull @Pattern(regexp="[1-9][0-9]{0,19}") String assigneeId,@NotNull Instant dueAt,
        @NotNull @Pattern(regexp="regular|priority") String priority) {}
    public record Transfer(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version,
        @NotNull @Pattern(regexp="[1-9][0-9]{0,19}") String assigneeId,@NotBlank @Size(max=500) String reason) {}

    public record Round(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version,
        @NotBlank @Size(max=500) String note,
        @NotEmpty @Size(max=6) List<@NotNull @Pattern(regexp="[1-9][0-9]{0,19}") String> fileIds) {}
    public record Decision(@NotNull @Pattern(regexp="approve|return") String decision,@Size(max=500) String reason) {}
    public record Review(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version,
        @NotNull @Valid Decision review) {}

    private final Inspections inspections;
    private final JdbcTemplate sql;
    private final ObjectMapper json;
    private final PointCatalog catalog;
    private final ReportQueries queries;
    private final Subscriptions subscriptions;
    public Orders(Subscriptions subscriptions,JdbcTemplate sql,ObjectMapper json,PointCatalog catalog,ReportQueries queries,Inspections inspections){
        this.subscriptions=subscriptions;
        this.inspections=inspections;
        this.sql=sql;
        this.json=json;
        this.catalog=catalog;
        this.queries=queries;
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object assign(long actor,long id,Assign input) throws Exception {
        return change(actor,id,input.requestId(),input.version(),input.assigneeId(),input);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object transfer(long actor,long id,Transfer input) throws Exception {
        return change(actor,id,input.requestId(),input.version(),input.assigneeId(),input);
    }

    private Object change(long actor,long id,String request,long version,String assignee,Object input) throws Exception {
        // Match the point -> order lock order used when linking reports.
        var rows=sql.queryForList("SELECT point_id FROM ci_work_order WHERE id=?",Long.class,id);
        if(rows.isEmpty())throw new Problem(404,"RESOURCE_MISSING","工单不存在");
        long area=sql.queryForObject("SELECT area_id FROM ci_point WHERE id=? FOR SHARE",Long.class,rows.get(0));
        queries.require(actor,"admin",area);
        var state=sql.queryForMap("SELECT version,status,assignee_id FROM ci_work_order WHERE id=? FOR UPDATE",id);
        boolean assign=input instanceof Assign;
        String action=assign?"assign":"transfer",op=action+"Order/"+id;
        String payload=json.writeValueAsString(input);
        Object prior=catalog.receipt(actor,op,request,payload);
        if(prior!=null)return prior;
        String expected=assign?"unassigned":"assigned";
        if(!expected.equals(state.get("status"))||((Number)state.get("version")).longValue()!=version)
            throw new Problem(409,"VERSION_CONFLICT","工单已变更，请刷新后重新核对");
        long worker;
        try{worker=Long.parseLong(assignee);}
        catch(NumberFormatException e){throw invalid("整改员编号不正确");}
        Long old=state.get("assignee_id") instanceof Number n?n.longValue():null;
        if(old!=null&&old==worker)throw invalid("请选择其他整改员");
        sql.queryForList("SELECT id FROM ci_account WHERE id=? FOR UPDATE",Long.class,worker);
        if(sql.queryForObject(ReportQueries.ACCESS+"SELECT COUNT(*) FROM allowed WHERE job='worker' AND area=?",
            Integer.class,worker,area)==0)throw invalid("整改员不可用或不在点位辖区内");
        String reason=null;
        var details=new LinkedHashMap<String,Object>();
        details.put("assigneeId",assignee);
        if(input instanceof Assign body){
            Instant due=body.dueAt().truncatedTo(ChronoUnit.MILLIS);
            if(!due.isAfter(Instant.now())||!due.isBefore(Instant.parse("+10000-01-01T00:00:00Z")))
                throw invalid("请选择将来的整改期限");
            sql.update("""
                UPDATE ci_work_order SET assignee_id=?,priority=?,due_at=?,status='assigned',version=version+1 WHERE id=?
                """,worker,body.priority(),LocalDateTime.ofInstant(due,ZoneOffset.UTC),id);
            details.put("priority",body.priority());
            details.put("dueAt",due.toString());
        }else{
            reason=((Transfer)input).reason().strip();
            details.put("oldAssigneeId",old.toString());
            sql.update("UPDATE ci_work_order SET assignee_id=?,version=version+1 WHERE id=?",worker,id);
        }
        sql.update("""
            INSERT INTO ci_order_event(order_id,actor_id,action,from_state,to_state,reason,payload)
            VALUES(?,?,?,?,'assigned',?,CAST(? AS JSON))
            """,id,actor,action,expected,reason,json.writeValueAsString(details));
        String event=sql.queryForObject("SELECT LAST_INSERT_ID()",String.class);
        notify(worker,id,event,"收到整改工单，请查看期限");
        subscriptions.enqueue(worker,WeChatPush.Scene.assign,"order-event:"+event,id,version+1);
        if(old!=null)notify(old,id,event,"整改工单已转派给其他人");
        var result=Map.of("id",String.valueOf(id),"status","assigned","version",version+1,"eventId",event);
        return save(actor,op,request,payload,id,result);
    }

    private Object save(long actor,String op,String request,String payload,long id,Object result) throws Exception {
        sql.update("""
            INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary,result_id,response_snapshot)
            VALUES(?,?,?,SHA2(?,256),?,JSON_OBJECT('response',CAST(? AS JSON)))
            """,actor,op,request,payload,id,json.writeValueAsString(result));
        return result;
    }

    public record Merge(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version,
        @NotNull @Pattern(regexp="[1-9][0-9]{0,19}") String targetOrderId,@NotNull @PositiveOrZero Long targetVersion,
        @NotBlank @Size(max=500) String reason) {}
    public record VoidOrder(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version,
        @NotBlank @Size(max=500) String reason) {}

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object merge(long actor,long id,Merge input) throws Exception {
        long target=Long.parseLong(input.targetOrderId());
        if(target==id)throw invalid("不能合并到当前工单");
        return retire(actor,id,input.requestId(),input.version(),input.reason().strip(),input,target);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object voidOrder(long actor,long id,VoidOrder input) throws Exception {
        return retire(actor,id,input.requestId(),input.version(),input.reason().strip(),input,null);
    }

    private record Candidate(long id,String code,String status,String category,long version) {}

    private Object retire(long actor,long id,String key,long version,String reason,Object input,Long target) throws Exception {
        var points=sql.queryForList("SELECT point_id FROM ci_work_order WHERE id=?",Long.class,id);
        if(points.isEmpty())throw new Problem(404,"RESOURCE_MISSING","工单不存在");
        long point=points.get(0);
        // Serialize changes to the report set with report intake on the same point.
        queries.require(actor,"admin",sql.queryForObject("SELECT area_id FROM ci_point WHERE id=? FOR UPDATE",Long.class,point));
        String action=target==null?"void":"merge",op=action+"Order/"+id;
        String payload=json.writeValueAsString(input);
        Object prior=catalog.receipt(actor,op,key,payload);
        if(prior!=null)return prior;
        var rows=sql.query("""
            SELECT id,code,status,category,version FROM ci_work_order
            WHERE point_id=? AND id IN (?,?) ORDER BY id FOR UPDATE
            """,(rs,i)->new Candidate(rs.getLong(1),rs.getString(2),rs.getString(3),rs.getString(4),rs.getLong(5)),point,id,target);
        var source=rows.stream().filter(o->o.id()==id).findFirst().orElseThrow();
        if(!"unassigned".equals(source.status())||source.version()!=version)
            throw new Problem(409,"VERSION_CONFLICT","工单已变更，仅可处理待派单工单");
        var changes=new LinkedHashMap<String,String>();
        changes.put("sourceOrderId",String.valueOf(id));
        changes.put("sourceCode",source.code());
        if(input instanceof Merge merge){
            var dest=rows.stream().filter(o->o.id()==target).findFirst().orElse(null);
            if(dest==null||!dest.category().equals(source.category())||dest.version()!=merge.targetVersion()
                ||!Set.of("unassigned","assigned","review").contains(dest.status()))
                throw new Problem(409,"VERSION_CONFLICT","目标工单不可合并，请重新核对");
            changes.put("targetOrderId",target.toString());
            changes.put("targetCode",dest.code());
            sql.update("UPDATE ci_work_order SET version=version+1 WHERE id=?",target);
            sql.update("""
                INSERT INTO ci_order_event(order_id,actor_id,action,from_state,to_state,reason,payload)
                VALUES(?,?,'merge',?,?,?,CAST(? AS JSON))
                """,target,actor,dest.status(),dest.status(),reason,json.writeValueAsString(changes));
        }
        String history=json.writeValueAsString(changes);
        var reports=sql.queryForList("SELECT id,reporter_id FROM ci_report WHERE order_id=? ORDER BY id FOR UPDATE",id);
        for(var report:reports){
            Object reportId=report.get("id");
            sql.update("UPDATE ci_report SET order_id=?,version=version+1 WHERE id=?",target==null?id:target,reportId);
            sql.update("""
                INSERT INTO ci_report_event(report_id,actor_id,action,from_state,to_state,reason,payload)
                VALUES(?,?,?,'linked','linked',?,CAST(? AS JSON))
                """,reportId,actor,action,reason,history);
            String event=sql.queryForObject("SELECT LAST_INSERT_ID()",String.class);
            sql.update("""
                INSERT INTO ci_notice(recipient_id,event_key,title,target_type,target_id) VALUES(?,?,?,'report',?)
                """,report.get("reporter_id"),"report-event:"+event,target==null?"关联工单已作废":"上报已合并处理",reportId);
        }
        sql.update("UPDATE ci_work_order SET status='void',merged_into_id=?,version=version+1 WHERE id=?",target,id);
        sql.update("""
            INSERT INTO ci_order_event(order_id,actor_id,action,from_state,to_state,reason,payload)
            VALUES(?,?,?,'unassigned','void',?,CAST(? AS JSON))
            """,id,actor,action,reason,history);
        String event=sql.queryForObject("SELECT LAST_INSERT_ID()",String.class);
        return save(actor,op,key,payload,id,Map.of("id",String.valueOf(id),"version",version+1,"status","void","eventId",event));
    }

    private record State(long point,long version,String status,Long worker) {
        void check(String expected,long input){
            if(!expected.equals(status)||input!=version)
                throw new Problem(409,"VERSION_CONFLICT","工单已变更，请刷新后重新核对");
        }
    }

    private State lock(long actor,long id,String role){
        var points=sql.queryForList("SELECT point_id FROM ci_work_order WHERE id=?",Long.class,id);
        if(points.isEmpty())throw new Problem(404,"RESOURCE_MISSING","工单不存在");
        long point=points.get(0);
        queries.require(actor,role,sql.queryForObject("SELECT area_id FROM ci_point WHERE id=? FOR SHARE",Long.class,point));
        return sql.queryForObject("SELECT version,status,assignee_id FROM ci_work_order WHERE id=? FOR UPDATE",
            (rs,i)->new State(point,rs.getLong(1),rs.getString(2),rs.getObject(3,Long.class)),id);
    }

    private boolean involved(long actor,long order){
        return sql.queryForObject("SELECT COUNT(*) FROM ci_repair_round WHERE order_id=? AND worker_id=?",
            Integer.class,order,actor)>0;
    }

    private String event(long actor,long order,long round,String action,String from,String to,String reason){
        sql.update("""
            INSERT INTO ci_order_event(order_id,actor_id,action,from_state,to_state,reason,payload)
            VALUES(?,?,?,?,?,?,JSON_OBJECT('roundId',?))
            """,order,actor,action,from,to,reason,String.valueOf(round));
        return sql.queryForObject("SELECT LAST_INSERT_ID()",String.class);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object submitRound(long actor,long id,Round input) throws Exception {
        var state=lock(actor,id,"worker");
        if(!Objects.equals(state.worker(),actor))throw new Problem(403,"OUT_OF_SCOPE","仅当前负责人可提交整改");
        String op="submitRound/"+id,payload=json.writeValueAsString(input);
        Object prior=catalog.receipt(actor,op,input.requestId(),payload);
        if(prior!=null)return prior;
        state.check("assigned",input.version());
        var files=new TreeSet<Long>();
        try{
            for(String file:input.fileIds())if(!files.add(Long.valueOf(file)))throw invalid("照片不能重复");
        }catch(NumberFormatException e){throw invalid("照片编号不正确");}
        inspections.claim(actor,files);
        int number=sql.queryForObject("SELECT COALESCE(MAX(round_no),0)+1 FROM ci_repair_round WHERE order_id=?",Integer.class,id);
        sql.update("""
            INSERT INTO ci_repair_round(order_id,round_no,worker_id,note,submitted_at)
            VALUES(?,?,?,?,UTC_TIMESTAMP(3))
            """,id,number,actor,input.note().strip());
        long round=sql.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
        for(String file:input.fileIds())sql.update(
            "INSERT INTO ci_attachment_ref(file_id,owner_type,owner_id) VALUES(?,'round',?)",Long.valueOf(file),round);
        sql.update("UPDATE ci_work_order SET status='review',version=version+1 WHERE id=?",id);
        String event=event(actor,id,round,"submit","assigned","review",null);
        for(long manager:inspections.managers(state.point()))
            if(!involved(manager,id)){
                notify(manager,id,event,"整改已提交，请复查");
                subscriptions.enqueue(manager,WeChatPush.Scene.review,"order-event:"+event,id,state.version()+1);
            }
        return save(actor,op,input.requestId(),payload,id,Map.of("orderId",String.valueOf(id),
            "version",state.version()+1,"roundId",String.valueOf(round),"roundNo",number));
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object reviewRound(long actor,long round,Review input) throws Exception {
        var ids=sql.queryForList("SELECT order_id FROM ci_repair_round WHERE id=?",Long.class,round);
        if(ids.isEmpty())throw new Problem(404,"RESOURCE_MISSING","整改轮次不存在");
        long id=ids.get(0);
        var state=lock(actor,id,"admin");
        if(involved(actor,id))throw new Problem(403,"OUT_OF_SCOPE","参与过该工单整改，不能复查");
        String op="reviewRound/"+round,payload=json.writeValueAsString(input);
        Object prior=catalog.receipt(actor,op,input.requestId(),payload);
        if(prior!=null)return prior;
        state.check("review",input.version());
        if(sql.queryForObject("""
            SELECT r.id FROM ci_repair_round r
            WHERE r.order_id=? ORDER BY r.round_no DESC LIMIT 1
            """,Long.class,id)!=round || sql.queryForObject("SELECT COUNT(*) FROM ci_review WHERE round_id=?",Integer.class,round)>0)
            throw new Problem(409,"VERSION_CONFLICT","该轮整改已处理");
        String decision=input.review().decision(),reason=input.review().reason();
        boolean approve="approve".equals(decision);
        if((!approve && reason==null) || (reason!=null && reason.isBlank()))throw invalid("请填写复查意见，退回时需说明原因");
        if(reason!=null)reason=reason.strip();
        String status=approve?"closed":"assigned";
        sql.update("""
            INSERT INTO ci_review(round_id,reviewer_id,decision,reason,reviewed_at)
            VALUES(?,?,?,?,UTC_TIMESTAMP(3))
            """,round,actor,decision,reason);
        sql.update("UPDATE ci_work_order SET status=?,closed_at=IF(?,UTC_TIMESTAMP(3),NULL),version=version+1 WHERE id=?",
            status,approve,id);
        String event=event(actor,id,round,decision,"review",status,reason);
        notify(state.worker(),id,event,approve?"复查通过，工单已关闭":"复查退回，请补充整改");
        if(!approve)subscriptions.enqueue(state.worker(),WeChatPush.Scene.returned,"order-event:"+event,id,state.version()+1);
        return save(actor,op,input.requestId(),payload,id,Map.of("id",String.valueOf(id),
            "version",state.version()+1,"status",status,"eventId",event));
    }

    private Problem invalid(String message){return new Problem(422,"INVALID_INPUT",message);}
    private void notify(long recipient,long order,String event,String title){
        sql.update("INSERT INTO ci_notice(recipient_id,event_key,title,target_type,target_id) VALUES(?,?,?,'order',?)",
            recipient,"order-event:"+event,title,order);
    }
}
