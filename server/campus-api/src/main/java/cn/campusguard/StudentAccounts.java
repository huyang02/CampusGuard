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
        boolean present=hash!=null && hash.startsWith(PREFIX);
        var hex=HexFormat.of();
        byte[] salt=present?hex.parseHex(hash.substring(PREFIX.length(),PREFIX.length()+32)):new byte[16];
        byte[] digest=derive(password,salt);
        if(!present || !MessageDigest.isEqual(digest,hex.parseHex(hash.substring(PREFIX.length()+33))))
            throw new Problem(401,"INVALID_CREDENTIALS","学号或密码错误");
        redis.delete(key);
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

    Account change(String session,MobileApi.ChangePassword input) {
        Account account=active(session);
        Credential row=lookup(" AND u.id=? AND p.version=? AND p.login_role=?",account.id(),account.version(),account.role());
        if(row==null) throw new Problem(401,"SESSION_REQUIRED","请重新登录");
        verify(row.number(),input.currentPassword(),row.hash());
        if(input.currentPassword().equals(input.newPassword()))
            throw new Problem(422,"INVALID_INPUT","新密码不能与当前密码相同");
        if(sql.update("""
            UPDATE ci_campus_password SET password_hash=?,initial_password=0,version=version+1
            WHERE user_id=? AND version=? AND login_role=?
            """,encode(input.newPassword()),account.id(),account.version(),account.role())!=1)
            throw new Problem(409,"PASSWORD_CHANGED","密码已更新，请重新登录");
        return new Account(account.id(),account.version()+1,false,account.role());
    }
}
