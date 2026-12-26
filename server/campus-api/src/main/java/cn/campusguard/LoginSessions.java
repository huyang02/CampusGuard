package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.function.LongFunction;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Service
class LoginSessions {
    private final JdbcTemplate db;
    private final StringRedisTemplate redis;
    private final StudentAccounts students;
    private static final Duration WINDOW=Duration.ofMinutes(2);
    private static final Duration LIFE=Duration.ofHours(1);
    private static final DateTimeFormatter TIME=DateTimeFormatter.ofPattern("MM-dd HH:mm").withZone(ZoneId.of("Asia/Shanghai"));

    private final Subscriptions subscriptions;
    LoginSessions(Subscriptions subscriptions,JdbcTemplate db,StringRedisTemplate redis,StudentAccounts students){
        this.subscriptions=subscriptions;
        this.db=db;
        this.redis=redis;
        this.students=students;
    }

    record Session(long user,long event,String identity,String platform) {}
    private static Problem expired(){return new Problem(401,"SESSION_REQUIRED","请重新登录");}
    private static Problem stale(){return new Problem(409,"CONFIRMATION_EXPIRED","登录状态已变化，请重新登录");}
    private static String platform(String input){
        return input!=null && Set.of("ios","android","ohos","windows","mac","devtools").contains(input)?input:"unknown";
    }
    private static String key(String header){
        if(header==null||!header.matches("Bearer [a-f0-9-]{36}"))throw expired();
        return "cg:login:"+header.substring(7);
    }
    private static String pending(long event){return "cg:pending:"+event;}

    private void lock(long id){
        if(db.queryForList("SELECT id FROM ci_account WHERE id=? FOR UPDATE",Long.class,id).isEmpty())throw expired();
    }
    private long active(long user){
        var ids=db.queryForList("SELECT id FROM ci_login_event WHERE active_user=? AND expires_at>UTC_TIMESTAMP(3) FOR UPDATE",Long.class,user);
        return ids.isEmpty()?0:ids.get(0);
    }

    // Acquire the account lock before checking the session for a password change or a takeover.
    private Session cached(String header){
        String value=redis.opsForValue().get(key(header));
        if(value==null)throw expired();
        return decode(value);
    }

    private Session decode(String value){
        String[] fields=value.split("[|]",4);
        return new Session(Long.parseLong(fields[0]),Long.parseLong(fields[1]),fields[2],fields[3]);
    }

    Session current(String header){
        Session s=cached(header);
        // A business write holds this shared lock until commit. Takeover waits for in-flight writes.
        boolean write=TransactionSynchronizationManager.isActualTransactionActive()
            && !TransactionSynchronizationManager.isCurrentTransactionReadOnly();
        var rows=db.query("""
            SELECT end_reason,ended_at,expires_at>UTC_TIMESTAMP(3) AS fresh FROM ci_login_event
            WHERE id=? AND user_id=?
            """+(write?" FOR SHARE":""),(r,i)->{
                String reason=r.getString("end_reason");
                if("replaced".equals(reason)){
                    var time=r.getObject("ended_at",LocalDateTime.class).toInstant(ZoneOffset.UTC);
                    throw new Problem(401,"SESSION_REPLACED","账号于 "+TIME.format(time)+" 在另一会话登录，本次登录已失效。");
                }
                if(reason!=null||!r.getBoolean("fresh"))throw expired();
                return s;
            },s.event(),s.user());
        if(rows.isEmpty())throw expired();
        if(!s.identity().equals("wechat") && students.active(s.identity()).id()!=s.user())throw expired();
        return s;
    }

    @Transactional
    public Map<String,Object> begin(long user,String identity,Boolean recommend,String device,LongFunction<Map<String,Object>> profile){
        lock(user);
        if(recommend!=null)students.active(identity);
        long event=active(user);
        if(event==0)return open(user,identity,recommend,platform(device),"expired",profile);
        String challenge=UUID.randomUUID().toString();
        redis.opsForValue().set("cg:confirm:"+challenge,user+"|"+event+"|"+identity+"|"+platform(device)+"|"+recommend,WINDOW);
        redis.opsForValue().set(pending(event),challenge,WINDOW);
        throw new Conflict(challenge);
    }
    static final class Conflict extends Problem {
        final String challenge;
        Conflict(String challenge){
            super(409,"SESSION_ACTIVE","账号已有有效登录，继续将退出原会话。");
            this.challenge=challenge;
        }
    }

    @Transactional
    public void cancel(String challenge){
        String key="cg:confirm:"+challenge;
        String value=redis.opsForValue().get(key);
        if(value==null)return;
        String[] parts=value.split("[|]",3);
        lock(Long.parseLong(parts[0]));
        String marker=pending(Long.parseLong(parts[1]));
        if(challenge.equals(redis.opsForValue().get(marker)))redis.delete(marker);
        redis.delete(key);
    }

    @Transactional
    public Map<String,Object> confirm(String challenge,boolean secure,LongFunction<Map<String,Object>> profile){
        String value=redis.opsForValue().get("cg:confirm:"+challenge);
        if(value==null)throw stale();
        String[] fields=value.split("[|]",5);
        long user=Long.parseLong(fields[0]),event=Long.parseLong(fields[1]);
        lock(user);
        if(active(user)!=event || !challenge.equals(redis.opsForValue().get(pending(event))))throw stale();
        Boolean recommend=null;
        if(!"wechat".equals(fields[2])){
            if(!secure)throw new Problem(403,"HTTPS_REQUIRED","请使用 HTTPS 或本机模拟器登录");
            if(students.active(fields[2]).id()!=user)throw expired();
            recommend=Boolean.valueOf(fields[4]);
        }
        var result=open(user,fields[2],recommend,fields[3],"replaced",profile);
        redis.delete(List.of("cg:confirm:"+challenge,pending(event)));
        return result;
    }

    private Map<String,Object> open(long user,String identity,Boolean recommend,String device,String reason,
                                    LongFunction<Map<String,Object>> profile){
        var me=profile.apply(user);
        db.update("""
            UPDATE ci_login_event SET end_reason=IF(expires_at<=UTC_TIMESTAMP(3),'expired',?),
              ended_at=LEAST(UTC_TIMESTAMP(3),expires_at) WHERE active_user=?
            """,reason,user);
        Instant now=Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS),end=now.plus(LIFE);
        db.update("""
            INSERT INTO ci_login_event(user_id,method,platform,started_at,expires_at) VALUES(?,?,?,?,?)
            """,user,recommend==null?"wechat":"student",device,LocalDateTime.ofInstant(now,ZoneOffset.UTC),LocalDateTime.ofInstant(end,ZoneOffset.UTC));
        long event=db.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
        if("wechat".equals(identity) && "replaced".equals(reason))
            subscriptions.enqueue(user,WeChatPush.Scene.security,"login:"+event,event,0);
        String token=UUID.randomUUID().toString();
        redis.opsForValue().set("cg:login:"+token,user+"|"+event+"|"+identity+"|"+device,LIFE);
        return credentials(token,end,me,recommend);
    }

    private Map<String,Object> credentials(String token,Instant end,Map<String,Object> me,Boolean recommend){
        Duration remaining=Duration.between(Instant.now(),end);
        if(remaining.toMillis()<=0)throw expired();
        String ticket=UUID.randomUUID().toString();
        redis.opsForValue().set("cg:resume:"+ticket,token+"|"+end.toEpochMilli()+"|"+recommend,remaining);
        Map<String,Object> result=new HashMap<>(Map.of("sessionToken",token,"expiresAt",end,"profile",me,"resumeTicket",ticket));
        if(recommend!=null)result.put("passwordChangeRecommended",recommend);
        return result;
    }

    // Serialize ticket consumption with logout, takeover and password changes.
    @Transactional
    public Map<String,Object> resume(String ticket,LongFunction<Map<String,Object>> profile){
        String key="cg:resume:"+ticket;
        String value=redis.opsForValue().get(key);
        if(value==null)throw expired();
        String[] parts=value.split("[|]",3);
        String header="Bearer "+parts[0];
        lock(cached(header).user());
        if(!value.equals(redis.opsForValue().get(key)))throw expired();
        Session s=current(header);
        var me=profile.apply(s.user());
        Instant end=Instant.ofEpochMilli(Long.parseLong(parts[1]));
        Boolean recommend="wechat".equals(s.identity())?null:Boolean.valueOf(parts[2]);
        if(!Boolean.TRUE.equals(redis.delete(key)))throw expired();
        return credentials(parts[0],end,me,recommend);
    }

    @Transactional
    public Map<String,Object> password(String header,MobileApi.ChangePassword input,LongFunction<Map<String,Object>> profile){
        lock(cached(header).user());
        var s=current(header);
        if("wechat".equals(s.identity()))throw new Problem(403,"OUT_OF_SCOPE","仅学号账号可修改密码");
        var account=students.change(s.identity(),input);
        return open(s.user(),account.session(),false,s.platform(),"password",profile);
    }

    @Transactional
    public void logout(String header){
        String tokenKey=key(header);
        String value=redis.opsForValue().get(tokenKey);
        if(value==null)return;
        var s=decode(value);
        lock(s.user());
        db.update("UPDATE ci_login_event SET ended_at=UTC_TIMESTAMP(3),end_reason='logout' WHERE id=? AND active_user=? AND expires_at>UTC_TIMESTAMP(3)",s.event(),s.user());
        redis.delete(tokenKey);
    }

    @Transactional
    public void revokeOthers(String header){
        lock(cached(header).user());
        Session s=current(header);
        // The unique index excludes a second active session. Cancel any pending takeover, too.
        redis.delete(pending(s.event()));
    }

    Map<String,Boolean> status(Session s){
        return Map.of("pending",Boolean.TRUE.equals(redis.hasKey(pending(s.event()))));
    }

    Map<String,Object> history(Session s){
        var records=db.query("""
            SELECT id,method,platform,started_at,expires_at,
              COALESCE(end_reason,IF(expires_at<=UTC_TIMESTAMP(3),'expired','active')) AS state
            FROM ci_login_event WHERE user_id=? ORDER BY id DESC LIMIT 10
            """,(r,i)->Map.of("current",r.getLong("id")==s.event(),"method",r.getString("method"),
                "platform",r.getString("platform"),"state",r.getString("state"),
                "startedAt",r.getObject("started_at",LocalDateTime.class).toInstant(ZoneOffset.UTC),"expiresAt",r.getObject("expires_at",LocalDateTime.class).toInstant(ZoneOffset.UTC)),s.user());
        return Map.of("items",records,"pending",status(s).get("pending"));
    }
}
