package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import cn.campusguard.CampusMapper.Filter;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
public class Verification {
    private final JdbcTemplate sql;
    private final PointCatalog catalog;
    private final ObjectMapper json;
    private final CampusMapper db;

    private final org.apache.ibatis.session.SqlSession session;
    public Verification(org.apache.ibatis.session.SqlSession session,JdbcTemplate sql,PointCatalog catalog,ObjectMapper json,CampusMapper db) {
        this.session=session;
        this.sql=sql;
        this.catalog=catalog;
        this.json=json;
        this.db=db;
    }

    public Map<String,Object> present(Map<String,Object> point,boolean mine) {
        point.put("overdue",((Number)point.get("overdue")).intValue()!=0);
        point.put("actions",PointChanges.actions(point,mine));
        Object abnormal=point.get("abnormal");
        point.put("abnormal",Boolean.TRUE.equals(abnormal)||(abnormal instanceof Number n&&n.intValue()!=0));
        for(String key:List.of("active","scannable","unfinished","started","rawStatus","extra")) point.remove(key);
        if(mine) {
            point.remove("assigneeId");
            point.remove("assigneeName");
        }
        try {
            Object files=point.remove("blockFiles");
            if(files!=null) point.put("blockFileIds",json.readTree(files.toString()));
            var snapshot=json.readTree(point.remove("snapshot").toString());
            point.put("name",snapshot.get("name"));
            point.put("items",snapshot.get("items"));
        } catch(java.io.IOException e) {throw new IllegalStateException(e);}
        return point;
    }

    record LockedPoint(long task,long physical,long qr,long version,Filter filter,Map<String,Object> target) {}

    // Both operations lock account, shift, assigned stop and physical point in that order.
    LockedPoint lockPoint(long actor,long id) {
        return lockPoint(actor,id,"inspector");
    }

    LockedPoint lockPoint(long actor,long id,String role) {
        catalog.lock(actor);
        var tasks=sql.queryForList("SELECT task_id FROM ci_task_point WHERE id=?",Long.class,id);
        if(tasks.isEmpty()) throw new Problem(404,"RESOURCE_MISSING","点位任务不存在");
        long task=tasks.get(0);
        sql.queryForObject("SELECT id FROM ci_task WHERE id=? FOR UPDATE",Long.class,task);
        var row=sql.queryForMap("SELECT point_id,version FROM ci_task_point WHERE id=? FOR UPDATE",id);
        long physical=((Number)row.get("point_id")).longValue();
        long qr=sql.queryForObject("SELECT qr_version FROM ci_point WHERE id=? FOR UPDATE",Long.class,physical);
        var filter=new Filter(actor,role,null,null,null,null,null,task,0,1,false);
        var target=db.points(filter).stream().filter(p->String.valueOf(id).equals(p.get("id")))
            .findFirst().orElseThrow(()->new Problem(403,"OUT_OF_SCOPE","没有该点位的操作权限"));
        return new LockedPoint(task,physical,qr,((Number)row.get("version")).longValue(),filter,target);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object verify(long actor,long id,MobileApi.Scan body) {
        var locked=lockPoint(actor,id);
        var target=locked.target();
        String op="verifyPoint/"+id;
        String payload=body.version()+":"+body.qrContent();
        if(body.accuracy()!=null) payload+=":"+body.accuracy()+":"+body.distance();
        if(!MessageDigest.isEqual(catalog.content(locked.physical(),locked.qr()).getBytes(StandardCharsets.UTF_8),
                                  body.qrContent().getBytes(StandardCharsets.UTF_8)))
            throw new Problem(422,"QR_MISMATCH","二维码不匹配或已换发，请核对点位");
        if(((Number)target.get("active")).intValue()==0)
            throw new Problem(409,"POINT_UNAVAILABLE","当前班次或点位不可核验，请刷新");
        Object previous=catalog.receipt(actor,op,body.requestId(),payload);
        if(previous!=null) return previous;
        if(((Number)target.get("scannable")).intValue()==0 ||
            locked.version()!=body.version())
            throw new Problem(409,"VERSION_CONFLICT","点位状态已变化，请刷新");
        sql.update("""
            UPDATE ci_task_point SET status='verified',verified_by=?,verified_at=UTC_TIMESTAMP(3),
              verified_qr_version=?,location_accuracy=?,location_distance=?,version=version+1 WHERE id=?
            """,actor,locked.qr(),body.accuracy(),body.accuracy()==null?null:body.distance(),id);
        sql.update("UPDATE ci_task SET status='in_progress',version=version+1 WHERE id=? AND status='pending'",locked.task());
        // JdbcTemplate writes do not evict the MyBatis transaction cache.
        session.clearCache();
        var result=present(db.points(locked.filter()).stream().filter(p->String.valueOf(id).equals(p.get("id"))).findFirst().orElseThrow(),true);
        try {
            sql.update("""
                INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary,result_id,response_snapshot)
                VALUES(?,?,?,SHA2(?,256),?,JSON_OBJECT('response',CAST(? AS JSON)))
                """,actor,op,body.requestId(),payload,id,json.writeValueAsString(result));
        } catch(java.io.IOException e) {throw new IllegalStateException(e);}
        return result;
    }
}
