package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
public class Notices {
    public record Selection(@Size(min=1,max=100) List<@NotNull @Pattern(regexp="[1-9][0-9]{0,18}") String> ids,
                            Instant through) {}
    public record Mark(@NotBlank @Size(max=80) String requestId,@Valid @NotNull Selection selection) {}
    private final JdbcTemplate sql;
    private final PointCatalog catalog;
    private final ObjectMapper json;

    public Notices(JdbcTemplate sql,PointCatalog catalog,ObjectMapper json){
        this.sql=sql;
        this.catalog=catalog;
        this.json=json;
    }

    int unread(long actor){
        return sql.queryForObject("SELECT COUNT(*) FROM ci_notice WHERE recipient_id=? AND read_at IS NULL",Integer.class,actor);
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Object list(long actor,int page,int size,Boolean unread,String keyword,String type,LocalDate from,LocalDate to){
        if(page<1||size<1||size>100)throw invalid();
        String filter=" WHERE n.recipient_id=?"+(unread==null?"":unread?" AND n.read_at IS NULL":" AND n.read_at IS NOT NULL");
        if(keyword!=null&&keyword.length()>60 || from!=null&&to!=null&&from.isAfter(to))throw invalid();
        List<Object> args=new ArrayList<>();
        args.add(actor);
        if(keyword!=null&&!keyword.isBlank()){filter+=" AND LOCATE(?,n.title)>0";args.add(keyword.strip());}
        if(type!=null){
            if(!Set.of("task","report","order").contains(type))throw invalid();
            filter+=" AND n.target_type=?";
            args.add(type);
        }
        if(from!=null){filter+=" AND n.created_at>=?";args.add(from.atStartOfDay().minusHours(8));}
        if(to!=null){filter+=" AND n.created_at<?";args.add(to.plusDays(1).atStartOfDay().minusHours(8));}
        long total=sql.queryForObject("SELECT COUNT(*) FROM ci_notice n"+filter,Long.class,args.toArray());
        args.add(size);
        args.add((page-1L)*size);
        // Scope only selects the entry point. Each detail endpoint rechecks current access.
        var rows=sql.queryForList("""
            SELECT CAST(n.id AS CHAR) AS id,n.title,n.target_type AS targetType,CAST(n.target_id AS CHAR) AS targetId,
              DATE_FORMAT(n.created_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS createdAt,n.read_at AS readAt,
              CASE WHEN n.target_type='task' AND e.action='block' THEN 'managed'
                   WHEN n.target_type='report' AND (r.reporter_id<>n.recipient_id OR r.status='pending') THEN 'managed'
                   WHEN n.target_type='order' AND (o.assignee_id IS NULL OR o.assignee_id<>n.recipient_id) THEN 'managed'
                   ELSE 'mine' END AS scope
            FROM ci_notice n
            LEFT JOIN ci_task_event e ON n.target_type='task' AND n.event_key LIKE 'task-event:%'
                AND e.id=CAST(SUBSTRING_INDEX(n.event_key,':',-1) AS UNSIGNED)
            LEFT JOIN ci_report r ON n.target_type='report' AND r.id=n.target_id
            LEFT JOIN ci_work_order o ON n.target_type='order' AND o.id=n.target_id
            """+filter+" ORDER BY n.created_at DESC,n.id DESC LIMIT ? OFFSET ?",args.toArray());
        for(var row:rows)row.put("read",row.remove("readAt")!=null);
        return Map.of("items",rows,"page",page,"total",total,"unreadCount",unread(actor));
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object mark(long actor,Mark input) throws Exception {
        var selection=input.selection();
        if((selection.ids()==null)==(selection.through()==null))throw invalid();
        catalog.lock(actor);
        String payload=json.writeValueAsString(input);
        Object prior=catalog.receipt(actor,"markRead",input.requestId(),payload);
        if(prior!=null)return prior;
        var args=new ArrayList<Object>();
        args.add(actor);
        String condition="recipient_id=?";
        if(selection.ids()!=null){
            var ids=new TreeSet<Long>();
            for(String id:selection.ids())ids.add(Long.parseLong(id));
            args.addAll(ids);
            condition+=" AND id IN ("+String.join(",",Collections.nCopies(ids.size(),"?"))+")";
            if(sql.queryForObject("SELECT COUNT(*) FROM ci_notice WHERE "+condition,Integer.class,args.toArray())!=ids.size())
                throw new Problem(404,"RESOURCE_MISSING","消息不存在或不可访问");
        }else{
            if(selection.through().isAfter(Instant.now()))throw invalid();
            condition+=" AND created_at<=?";
            args.add(LocalDateTime.ofInstant(selection.through(),ZoneOffset.UTC));
        }
        int changed=sql.update("UPDATE ci_notice SET read_at=UTC_TIMESTAMP(3),version=version+1 WHERE read_at IS NULL AND "
            +condition,args.toArray());
        var result=Map.of("changed",changed);
        sql.update("""
            INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary,result_id,response_snapshot)
            VALUES(?,'markRead',?,SHA2(?,256),?,JSON_OBJECT('response',CAST(? AS JSON)))
            """,actor,input.requestId(),payload,actor,json.writeValueAsString(result));
        return result;
    }

    private Problem invalid(){return new Problem(422,"INVALID_INPUT","请核对分页、消息编号或已读截止时间");}
}
