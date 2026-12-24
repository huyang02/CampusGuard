package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import com.fasterxml.jackson.databind.ObjectMapper;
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

    private final JdbcTemplate sql;
    private final ObjectMapper json;
    private final PointCatalog catalog;
    private final ReportQueries queries;
    public Orders(JdbcTemplate sql,ObjectMapper json,PointCatalog catalog,ReportQueries queries){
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
        if(old!=null)notify(old,id,event,"整改工单已转派给其他人");
        var result=Map.of("id",String.valueOf(id),"status","assigned","version",version+1,"eventId",event);
        sql.update("""
            INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary,result_id,response_snapshot)
            VALUES(?,?,?,SHA2(?,256),?,JSON_OBJECT('response',CAST(? AS JSON)))
            """,actor,op,request,payload,id,json.writeValueAsString(result));
        return result;
    }

    private Problem invalid(String message){return new Problem(422,"INVALID_INPUT",message);}
    private void notify(long recipient,long order,String event,String title){
        sql.update("INSERT INTO ci_notice(recipient_id,event_key,title,target_type,target_id) VALUES(?,?,?,'order',?)",
            recipient,"order-event:"+event,title,order);
    }
}
