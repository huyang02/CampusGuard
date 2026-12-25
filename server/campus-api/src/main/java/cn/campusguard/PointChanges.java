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
public class PointChanges {
    public record Block(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version,
                        @NotBlank @Size(max=500) String reason,
                        @NotNull @Size(max=6) List<@NotNull @Pattern(regexp="[1-9][0-9]{0,19}") String> fileIds) {}
    public record Assign(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Long version,
                         @NotBlank @Size(max=500) String reason,
                         @NotNull @Pattern(regexp="[1-9][0-9]{0,19}") String assigneeId) {}

    private final Verification verification;
    private final Inspections inspections;
    private final Dispatch dispatch;
    private final MissedStops missed;
    private final PointCatalog catalog;
    private final JdbcTemplate sql;
    private final ObjectMapper json;

    public PointChanges(Verification verification,Inspections inspections,Dispatch dispatch,
                        MissedStops missed,PointCatalog catalog,JdbcTemplate sql,ObjectMapper json) {
        this.verification=verification;
        this.inspections=inspections;
        this.dispatch=dispatch;
        this.missed=missed;
        this.catalog=catalog;
        this.sql=sql;
        this.json=json;
    }

    private static boolean flag(Map<String,Object> row,String field) {
        Object value=row.get(field);
        return Boolean.TRUE.equals(value)||value instanceof Number n&&n.intValue()!=0;
    }

    // The client and all three writes use the same eligibility rules.
    static List<String> actions(Map<String,Object> row,boolean mine) {
        if(!flag(row,"unfinished")) return List.of();
        boolean blocked="blocked".equals(row.get("rawStatus"));
        boolean late=flag(row,"overdue")&&!flag(row,"extra");
        if(!mine) return blocked||late?List.of("makeup"):List.of("transfer");
        if(blocked||!flag(row,"started")) return List.of();
        var actions=new ArrayList<String>();
        if(flag(row,"scannable")) actions.add("verify");
        if(flag(row,"active")&&"verified".equals(row.get("status"))) actions.add("fill");
        actions.add("block");
        return actions;
    }

    public Object block(long actor,long id,Block body) throws Exception {
        return change(actor,id,"block",body.version(),body.requestId(),body.reason(),null,body.fileIds(),body);
    }

    public Object assign(long actor,long id,String action,Assign body) throws Exception {
        return change(actor,id,action,body.version(),body.requestId(),body.reason(),
            Long.valueOf(body.assigneeId()),List.of(),body);
    }

    private Object change(long actor,long id,String action,long version,String request,String reason,
                          Long next,List<String> files,Object body) throws Exception {
        boolean block=next==null;
        var point=verification.lockPoint(actor,id,block?"inspector":"admin");
        var row=point.target();
        String operation=action+"Point/"+id;
        String payload=json.writeValueAsString(body);
        var previous=catalog.receipt(actor,operation,request,payload);
        if(previous!=null) return previous;
        if(version!=point.version()||!actions(row,block).contains(action))
            throw new Problem(409,"VERSION_CONFLICT","点位状态已变化，请刷新班次");
        long owner=Long.parseLong(row.get("assigneeId").toString());
        String status;
        var photos=new TreeSet<Long>();
        if(block) {
            for(String file:files)
                if(!photos.add(Long.valueOf(file))) throw new Problem(422,"INVALID_INPUT","请勿重复附加同一张照片");
            inspections.claim(actor,photos);
            status="blocked";
        } else {
            if("transfer".equals(action)&&next==owner)
                throw new Problem(422,"INVALID_OWNER","请选择另一位巡检员");
            dispatch.owner(next,Long.parseLong(row.get("pointAreaId").toString()));
            status="makeup".equals(action)||flag(row,"extra")?"makeup":"pending";
        }
        // Attribute any missed obligation before changing its owner.
        missed.record(point.task());
        sql.update("""
            UPDATE ci_task_point SET status=?,assignee_id=?,verified_by=NULL,verified_at=NULL,
              verified_qr_version=NULL,location_accuracy=NULL,location_distance=NULL,version=version+1 WHERE id=?
            """,status,block?owner:next,id);
        if(block) sql.update("UPDATE ci_task SET status='in_progress',version=version+1 WHERE id=? AND status='pending'",point.task());
        sql.update("""
            INSERT INTO ci_task_event(task_id,task_point_id,action,actor_id,old_owner,new_owner,reason)
            VALUES(?,?,?,?,?,?,?)
            """,point.task(),id,action,actor,owner,next,reason.strip());
        long event=sql.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
        for(long file:photos)
            sql.update("INSERT INTO ci_attachment_ref(file_id,owner_type,owner_id) VALUES(?,'task_event',?)",file,event);
        if(block) {
            for(long admin:inspections.managers(point.physical())) notifyUser(admin,event,point.task(),"点位无法进入，待安排补巡");
        } else {
            notifyUser(next,event,point.task(),"makeup".equals(status)?"收到补巡任务":"收到交接任务");
            if(owner!=next) notifyUser(owner,event,point.task(),"点位已转交其他巡检员");
        }
        var result=Map.of("id",String.valueOf(id),"version",version+1,"status",status,"eventId",String.valueOf(event));
        sql.update("""
            INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary,result_id,response_snapshot)
            VALUES(?,?,?,SHA2(?,256),?,JSON_OBJECT('response',CAST(? AS JSON)))
            """,actor,operation,request,payload,id,json.writeValueAsString(result));
        return result;
    }

    private void notifyUser(long user,long event,long task,String title) {
        sql.update("INSERT INTO ci_notice(recipient_id,event_key,title,target_type,target_id) VALUES(?,?,?,'task',?)",
            user,"task-event:"+event,title,task);
    }
}
