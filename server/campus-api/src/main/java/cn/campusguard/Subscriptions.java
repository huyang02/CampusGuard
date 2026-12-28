package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import cn.campusguard.WeChatPush.Scene;
import jakarta.annotation.PreDestroy;
import jakarta.validation.constraints.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
class Subscriptions {
    record Choice(@NotNull Scene scene,@NotBlank @Size(max=128) String templateId,
                  @NotNull Boolean active,@NotNull @PositiveOrZero Long version){}
    private final JdbcTemplate db;
    private final WeChatPush wx;
    private final TransactionTemplate tx;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final AtomicBoolean running=new AtomicBoolean();

    Subscriptions(JdbcTemplate db,WeChatPush wx,PlatformTransactionManager manager){
        this.db=db; this.wx=wx; this.tx=new TransactionTemplate(manager);
    }
    private Problem denied(){return new Problem(403,"OUT_OF_SCOPE","提醒已失效或当前账号无权查看");}
    private Problem stale(){return new Problem(409,"VERSION_CONFLICT","订阅状态已更新，请刷新后再试");}

    private Set<String> roles(LoginSessions.Session actor,String role){
        if(!"wechat".equals(actor.identity()))return Set.of();
        var grants=new HashSet<>(db.queryForList(ReportQueries.ACCESS+"""
            SELECT DISTINCT job FROM allowed JOIN ci_account u ON u.id=uid WHERE u.binding_key IS NOT NULL
            """,String.class,actor.user()));
        if("all".equals(role))return grants;
        if(!grants.contains(role))throw denied();
        return Set.of(role);
    }

    Map<String,Object> options(LoginSessions.Session actor,String role){
        var roles=roles(actor,role);
        var items=new ArrayList<Object>();
        if(!roles.isEmpty())for(Scene scene:Scene.values()){
            var template=wx.template(scene);
            if(template==null||(!scene.role.isEmpty()&&!roles.contains(scene.role)))continue;
            var row=db.queryForMap("""
                SELECT COALESCE(s.version,0) AS version,
                  IF(s.active AND s.valid_until>UTC_TIMESTAMP(3) AND s.template_id=?
                     AND s.binding_hash=SHA2(CONCAT(?,':',u.binding_key),256),1,0) AS enabled
                FROM ci_account u LEFT JOIN ci_subscription s ON u.id=s.user_id AND s.scene=? WHERE u.id=?
                """,template.id(),wx.app(),scene.name(),actor.user());
            items.add(Map.of("scene",scene.name(),"label",scene.label,"templateId",template.id(),
                "active",((Number)row.get("enabled")).intValue()==1,"version",row.get("version")));
        }
        return Map.of("items",items);
    }

    Map<String,Object> choose(LoginSessions.Session actor,String role,Choice c){
        var roles=roles(actor,role);
        var t=wx.template(c.scene());
        if(t==null || roles.isEmpty() || !t.id().equals(c.templateId()) ||
            (!c.scene().role.isEmpty() && !roles.contains(c.scene().role)))throw denied();
        String name=c.scene().name();
        // Serialize the first insert too. Old grant acknowledgements cannot restore consumed consent.
        var hash=db.queryForObject("""
            SELECT SHA2(CONCAT(?,':',binding_key),256) FROM ci_account WHERE id=? FOR UPDATE
            """,String.class,wx.app(),actor.user());
        if(hash==null)throw denied();
        var versions=db.queryForList("SELECT version FROM ci_subscription WHERE user_id=? AND scene=? FOR UPDATE",
            Long.class,actor.user(),name);
        if(versions.isEmpty()){
            if(c.version()!=0||!c.active())throw stale();
            db.update("""
                INSERT INTO ci_subscription(user_id,scene,template_id,binding_hash,valid_until,active)
                VALUES(?,?,?,?,UTC_TIMESTAMP(3)+INTERVAL 1 DAY,1)
                """,actor.user(),name,t.id(),hash);
        }else{
            if(!versions.get(0).equals(c.version()))throw stale();
            db.update("""
                UPDATE ci_subscription SET active=?,template_id=?,binding_hash=?,valid_until=UTC_TIMESTAMP(3)+INTERVAL 1 DAY,
                  version=version+1 WHERE user_id=? AND scene=?
                """,c.active(),t.id(),hash,actor.user(),name);
        }
        return options(actor,role);
    }

    // Called inside the same transaction as the source event. Never queue a historical reminder.
    void enqueue(long user,Scene scene,String key,long target,long version){
        var template=wx.template(scene);
        if(template==null)return;
        db.update("""
            INSERT INTO ci_push_job(user_id,scene,event_key,target_id,target_version,grant_version,binding_hash)
            SELECT user_id,scene,?,?,?,version,binding_hash FROM ci_subscription
            WHERE user_id=? AND scene=? AND template_id=? AND active AND valid_until>UTC_TIMESTAMP(3)
            """,key,target,version,user,scene.name(),template.id());
    }

    record Job(long id,long user,Scene scene,long target,long version,long grant,String recipient,Instant at){}
    private Job load(long id){
        var rows=db.query("""
            SELECT j.*,u.binding_key FROM ci_push_job j JOIN ci_account u ON u.id=j.user_id
            WHERE j.id=? AND u.binding='approved' AND j.binding_hash=SHA2(CONCAT(?,':',u.binding_key),256)
            """,(r,i)->new Job(id,r.getLong("user_id"),Scene.valueOf(r.getString("scene")),
                r.getLong("target_id"),r.getLong("target_version"),r.getLong("grant_version"),r.getString("binding_key"),
                r.getObject("created_at",LocalDateTime.class).toInstant(ZoneOffset.UTC)),id,wx.app());
        return rows.isEmpty()?null:rows.get(0);
    }

    private boolean current(Job job){
        if(job.scene()==Scene.security)return db.queryForObject("""
            SELECT COUNT(*) FROM ci_login_event WHERE id=? AND user_id=? AND method='wechat'
            """,Integer.class,job.target(),job.user())==1;
        String query=switch(job.scene()){
            case report -> "ci_report t WHERE t.source='student' AND t.status='pending'";
            case review -> "ci_work_order t WHERE t.status='review' AND NOT EXISTS "+
                "(SELECT 1 FROM ci_repair_round r WHERE r.order_id=t.id AND r.worker_id=g.uid)";
            default -> "ci_work_order t WHERE t.status='assigned' AND t.assignee_id=g.uid";
        };
        return db.queryForObject(ReportQueries.ACCESS+"SELECT COUNT(*) FROM allowed g JOIN ci_point p ON g.area=p.area_id JOIN "+
            query+" AND g.job=? AND t.point_id=p.id AND t.id=? AND t.version=?",Integer.class,
            job.user(),job.scene().role,job.target(),job.version())>0;
    }

    Object target(LoginSessions.Session actor,long id){
        if(!"wechat".equals(actor.identity()))throw denied();
        var job=load(id);
        if(job==null||actor.user()!=job.user()||!current(job))throw denied();
        return Map.of("scene",job.scene().name(),"targetId",String.valueOf(job.target()));
    }

    @Scheduled(fixedDelayString="${campus.push.delay-ms:3000}")
    void poll(){
        if(!wx.enabled()||!running.compareAndSet(false,true))return;
        worker.execute(()->{
            long currentJob=0;
            try{
                db.update("UPDATE ci_push_job SET state='unknown' WHERE state='sending' AND updated_at<UTC_TIMESTAMP(3)-INTERVAL 2 MINUTE");
                for(long id:db.queryForList("SELECT id FROM ci_push_job WHERE state='queued' ORDER BY id LIMIT 20",Long.class)){
                    currentJob=id;
                    dispatch(id);
                    if(Thread.currentThread().isInterrupted())break;
                }
            }catch(Exception e){
                if(e instanceof InterruptedException)Thread.currentThread().interrupt();
                Diagnostics.error("push.poll jobId="+currentJob,e);
            }finally{running.set(false);}
        });
    }
    @PreDestroy void stop(){worker.shutdownNow();}

    private Job claim(long id){
        if(db.update("UPDATE ci_push_job SET state='sending' WHERE id=? AND state='queued'",id)!=1)return null;
        Job job=load(id);
        if(job!=null && wx.template(job.scene())!=null && job.at().isAfter(Instant.now().minusSeconds(600)) && current(job)){
            int changed=db.update("""
                UPDATE ci_subscription SET active=0,version=version+1
                WHERE user_id=? AND scene=? AND active AND version=? AND valid_until>UTC_TIMESTAMP(3)
                  AND template_id=? AND binding_hash=SHA2(CONCAT(?,':',?),256)
                """,job.user(),job.scene().name(),job.grant(),wx.template(job.scene()).id(),wx.app(),job.recipient());
            if(changed==1)return job;
        }
        finish(id,"skipped",null);
        return null;
    }
    private void dispatch(long id) throws Exception {
        // Token acquisition is safe to repeat. An ambiguous send must never be retried automatically.
        String access=wx.access();
        var job=tx.execute(status->claim(id));
        if(job==null)return;
        int result;
        try{
            result=wx.send(access,job.recipient(),id,job.scene(),job.at());
        }catch(Exception e){
            if(e instanceof InterruptedException)Thread.currentThread().interrupt();
            Diagnostics.warn("push.unknown jobId="+id,e);
            finish(id,"unknown",null);
            return;
        }
        finish(id,result==0?"sent":"failed",result);
        if(result!=0)org.slf4j.LoggerFactory.getLogger(getClass()).warn("operation=push.rejected jobId={} result={}",id,result);
    }
    private void finish(long id,String state,Integer code){
        db.update("UPDATE ci_push_job SET state=?,result_code=? WHERE id=? AND state='sending'",state,code,id);
    }
}
