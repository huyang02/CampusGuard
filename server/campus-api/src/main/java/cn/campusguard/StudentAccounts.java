package cn.campusguard;

import java.security.*;
import java.time.Duration;
import java.util.*;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import cn.campusguard.MobileApi.Problem;

@Service
class StudentAccounts {
    private final JdbcTemplate sql;
    private final StringRedisTemplate redis;
    private final SecureRandom random=new SecureRandom();
    private static final String PREFIX="pbkdf2-sha256$600000$";
    private static final String ELIGIBLE="""
        FROM ci_account u JOIN ci_campus_password p ON p.user_id=u.id
        WHERE u.binding='approved' AND u.binding_key IS NULL
          AND EXISTS (SELECT 1 FROM ci_account_role r JOIN ci_account_area a ON a.account_role_id=r.id
                      WHERE r.user_id=u.id AND r.role_code=p.login_role)
          AND NOT EXISTS (SELECT 1 FROM ci_account_role r WHERE r.user_id=u.id AND r.role_code<>p.login_role)
          AND NOT EXISTS (
              SELECT 1 FROM ci_account_role r JOIN ci_account_area a ON a.account_role_id=r.id
              JOIN ci_area region ON region.id=a.area_id
              WHERE r.user_id=u.id AND r.role_code='admin' AND region.kind='campus')
        """;
    StudentAccounts(JdbcTemplate sql,StringRedisTemplate redis) {
        this.sql=sql;
        this.redis=redis;
    }

    record Account(long id,int version,boolean initial,String role) {
        String session(){ return "student:"+id+":"+version+":"+role; }
    }

    Account active(String session) {
        String[] parts=session.split(":");
        if((parts.length==3||parts.length==4) && "student".equals(parts[0])) {
            // Pre-migration sessions were issued exclusively to students.
            String role=parts.length==3?"student":parts[3];
            long id=Long.parseLong(parts[1]);
            int version=Integer.parseInt(parts[2]);
            if(sql.queryForObject("SELECT COUNT(*) "+ELIGIBLE+" AND u.id=? AND p.version=? AND p.login_role=?",Integer.class,id,version,role)==1)
                return new Account(id,version,false,role);
        }
        throw new Problem(401,"SESSION_REQUIRED","请重新登录");
    }

    private byte[] derive(String password,byte[] salt) {
        var spec=new PBEKeySpec(password.toCharArray(),salt,600000,256);
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
        } catch(GeneralSecurityException ex) {
            throw new IllegalStateException(ex);
        } finally { spec.clearPassword(); }
    }

    private String encode(String password) {
        byte[] salt=new byte[16];
        random.nextBytes(salt);
        return PREFIX+HexFormat.of().formatHex(salt)+"$"+HexFormat.of().formatHex(derive(password,salt));
    }

    private void verify(String number,String password,String hash) {
        String key="cg:student:attempts:"+number;
        redis.opsForValue().setIfAbsent(key,"0",Duration.ofMinutes(5));
        long attempts=redis.opsForValue().increment(key);
        if(attempts==1) redis.expire(key,Duration.ofMinutes(5));
        if(attempts>5) throw new Problem(429,"TOO_MANY_ATTEMPTS","尝试次数过多，请 5 分钟后再试");
        if(!matches(password,hash))throw new Problem(401,"INVALID_CREDENTIALS","学号或密码错误");
        redis.delete(key);
    }

    private boolean matches(String password,String hash){
        boolean present=hash!=null && hash.startsWith(PREFIX);
        var hex=HexFormat.of();
        byte[] salt=present?hex.parseHex(hash.substring(PREFIX.length(),PREFIX.length()+32)):new byte[16];
        byte[] digest=derive(password,salt);
        return present && MessageDigest.isEqual(digest,hex.parseHex(hash.substring(PREFIX.length()+33)));
    }

    private record Credential(Account account,String number,String hash) {}
    private Credential lookup(String filter,Object... values) {
        var rows=sql.query("SELECT u.id,u.person_no,p.login_role,p.version,p.initial_password,p.password_hash "+ELIGIBLE+filter,
            (r,i)->new Credential(new Account(r.getLong("id"),r.getInt("version"),r.getBoolean("initial_password"),r.getString("login_role")),
                                  r.getString("person_no"),r.getString("password_hash")),values);
        return rows.isEmpty()?null:rows.get(0);
    }

    Account authenticate(MobileApi.StudentLogin input) {
        Credential row=lookup(" AND u.person_no=?",input.personNo());
        verify(input.personNo(),input.password(),row==null?null:row.hash());
        return row.account();
    }

    // All assigned areas must fall under a campus administered by this WeChat account.
    private boolean covers(long issuer,long target){
        return Boolean.TRUE.equals(sql.queryForObject("""
            SELECT NOT EXISTS (
              SELECT 1 FROM ci_account_role r JOIN ci_account_area g ON g.account_role_id=r.id
              JOIN ci_area a ON a.id=g.area_id LEFT JOIN ci_area b ON b.id=a.parent_id
              WHERE r.user_id=? AND NOT EXISTS (
                SELECT 1 FROM ci_account_role ar JOIN ci_account_area ag ON ag.account_role_id=ar.id
                JOIN ci_account u ON u.id=ar.user_id JOIN ci_area c ON c.id=ag.area_id
                WHERE u.id=? AND u.binding='approved' AND u.binding_key IS NOT NULL
                  AND ar.role_code='admin' AND c.kind='campus'
                  AND c.id=CASE a.kind WHEN 'campus' THEN a.id WHEN 'building' THEN a.parent_id ELSE b.parent_id END
              )
            )
            """,Boolean.class,target,issuer));
    }

    private static final Duration RESET_WINDOW=Duration.ofMinutes(10);
    private static final org.slf4j.Logger audit=org.slf4j.LoggerFactory.getLogger(StudentAccounts.class);

    private boolean overLimit(String key,int limit){
        long attempts=redis.opsForValue().increment(key);
        if(attempts==1)redis.expire(key,RESET_WINDOW);
        return attempts>limit;
    }

    Map<String,Object> issue(long issuer,String number){
        if(overLimit("cg:reset:issued:"+issuer,20))
            throw new Problem(429,"TOO_MANY_ATTEMPTS","发码过于频繁，请稍后重试");
        Credential row=lookup(" AND u.person_no=? FOR UPDATE",number);
        if(row==null||!covers(issuer,row.account().id()))
            throw new Problem(403,"OUT_OF_SCOPE","请核对学号和校区授权，仅支持独立学号账号");
        String code=String.format(Locale.ROOT,"%05d%05d",random.nextInt(100000),random.nextInt(100000));
        String value=issuer+"|"+row.account().session()+"|"+UUID.randomUUID()+"|"+code;
        redis.opsForValue().set("cg:reset:code:"+number,value,RESET_WINDOW);
        audit.info("Password recovery issued by account {} for account {}",issuer,row.account().id());
        return Map.of("code",code,"expiresIn",RESET_WINDOW.toSeconds());
    }

    private static Problem invalidCode(){
        return new Problem(422,"INVALID_INPUT","学号或重置码无效，请检查或重新领取");
    }

    void recover(MobileApi.Recovery input){
        String number=input.personNo(),key="cg:reset:code:"+number;
        if(redis.opsForValue().get(key)==null)throw invalidCode();
        Credential row=lookup(" AND u.person_no=? FOR UPDATE",number);
        String value=redis.opsForValue().get(key);
        if(row==null||value==null)throw invalidCode();
        String[] fields=value.split("[|]",4);
        long issuer=Long.parseLong(fields[0]);
        Account account=row.account();
        if(overLimit("cg:reset:tries:"+fields[2],5)||!fields[3].equals(input.code())
                ||!account.session().equals(fields[1])||!covers(issuer,account.id()))throw invalidCode();
        if(matches(input.newPassword(),row.hash()))
            throw new Problem(422,"INVALID_INPUT","新密码不能与原密码相同");
        updatePassword(account,input.newPassword());
        sql.update("""
            UPDATE ci_login_event SET end_reason='password',ended_at=UTC_TIMESTAMP(3)
            WHERE active_user=? AND expires_at>UTC_TIMESTAMP(3)
            """,account.id());
        redis.delete(List.of(key,"cg:student:attempts:"+number));
        audit.info("Password recovery redeemed for account {}, issued by {}",account.id(),issuer);
    }

    Account change(String session,MobileApi.ChangePassword input) {
        Account account=active(session);
        Credential row=lookup(" AND u.id=? AND p.version=? AND p.login_role=?",account.id(),account.version(),account.role());
        if(row==null) throw new Problem(401,"SESSION_REQUIRED","请重新登录");
        verify(row.number(),input.currentPassword(),row.hash());
        if(input.currentPassword().equals(input.newPassword()))
            throw new Problem(422,"INVALID_INPUT","新密码不能与当前密码相同");
        return updatePassword(account,input.newPassword());
    }

    private Account updatePassword(Account account,String password){
        if(sql.update("""
            UPDATE ci_campus_password SET password_hash=?,initial_password=0,version=version+1
            WHERE user_id=? AND version=? AND login_role=?
            """,encode(password),account.id(),account.version(),account.role())!=1)
            throw new Problem(409,"PASSWORD_CHANGED","密码已更新，请重新登录");
        return new Account(account.id(),account.version()+1,false,account.role());
    }
}
