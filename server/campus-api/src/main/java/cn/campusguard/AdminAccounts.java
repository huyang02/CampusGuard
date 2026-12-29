package cn.campusguard;

import com.ruoyi.common.utils.SecurityUtils;
import java.io.Serializable;
import java.util.*;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.*;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.stereotype.Service;

@Service
class AdminAccounts implements AuthenticationProvider {
    record Identity(long user,long account) implements Serializable {}
    record Profile(String id,String name,List<Map<String,String>> grants,List<String> permissions) {}
    private record Candidate(Identity identity,String hash) {}

    private final JdbcTemplate sql;
    private final CampusMapper db;
    private final StringRedisTemplate redis;
    private final String fallback=SecurityUtils.encryptPassword(UUID.randomUUID().toString());
    private static final DefaultRedisScript<Long> ATTEMPT=new DefaultRedisScript<>("""
        local n=redis.call('incr',KEYS[1])
        if n==1 then redis.call('expire',KEYS[1],600) end
        return n
        """,Long.class);

    AdminAccounts(JdbcTemplate sql,CampusMapper db,StringRedisTemplate redis) {
        this.sql=sql;
        this.db=db;
        this.redis=redis;
    }

    // A RuoYi permission and an approved campus identity are both mandatory.
    private static final String ACCESS="""
        FROM sys_user u JOIN ci_account c ON c.sys_user_id=u.user_id
        WHERE u.status='0' AND u.del_flag='0' AND c.binding='approved'
          AND EXISTS(SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.role_id=ur.role_id
            JOIN sys_role_menu rm ON rm.role_id=r.role_id JOIN sys_menu m ON m.menu_id=rm.menu_id
            WHERE ur.user_id=u.user_id AND r.status='0' AND r.del_flag='0'
              AND m.status='0' AND m.perms IN ('campus:task:read','campus:people:read','campus:point:read','campus:standard:read','campus:report:read','campus:order:read','campus:statistics:read','campus:audit:read'))
          AND EXISTS(SELECT 1 FROM ci_account_role ar JOIN ci_account_area g ON g.account_role_id=ar.id
            WHERE ar.user_id=c.id AND ar.role_code='admin')
        """;

    @Override public boolean supports(Class<?> type) {
        return UsernamePasswordAuthenticationToken.class.isAssignableFrom(type);
    }

    @Override public Authentication authenticate(Authentication input) {
        String name=input.getName().trim();
        String raw=String.valueOf(input.getCredentials());
        if(name.isBlank()||name.length()>30||raw.isBlank()||raw.getBytes(java.nio.charset.StandardCharsets.UTF_8).length>72)
            throw new BadCredentialsException("invalid");
        String key="campus:web:attempt:"+name.toLowerCase(Locale.ROOT);
        if(redis.execute(ATTEMPT,List.of(key))>5) throw new LockedException("throttled");
        var users=sql.query("SELECT u.user_id,c.id,u.password "+ACCESS+"""
             AND BINARY u.user_name=BINARY ? AND (SELECT COUNT(*) FROM sys_user x
             WHERE x.user_name=u.user_name AND x.del_flag='0')=1
            """,(rs,n)->new Candidate(new Identity(rs.getLong(1),rs.getLong(2)),rs.getString(3)),name);
        var found=users.size()==1?users.get(0):null;
        if(!SecurityUtils.matchesPassword(raw,found==null?fallback:found.hash())||found==null)
            throw new BadCredentialsException("invalid");
        redis.delete(key);
        return UsernamePasswordAuthenticationToken.authenticated(found.identity(),null,
            List.of(new SimpleGrantedAuthority("campus:admin:session")));
    }

    Profile profileForAccount(long account) {
        var users=sql.queryForList("SELECT sys_user_id FROM ci_account WHERE id=? AND sys_user_id IS NOT NULL",Long.class,account);
        return users.size()==1?profile(new Identity(users.get(0),account)):null;
    }

    Profile profile(Identity who) {
        var names=sql.queryForList("SELECT c.display_name "+ACCESS+" AND u.user_id=? AND c.id=?",
            String.class,who.user(),who.account());
        if(names.size()!=1) return null;
        var grants=db.grants(who.account()).stream().filter(g->"admin".equals(g.get("role"))).toList();
        var permissions=sql.queryForList("""
            SELECT DISTINCT m.perms FROM sys_user_role ur JOIN sys_role r ON r.role_id=ur.role_id
            JOIN sys_role_menu rm ON rm.role_id=r.role_id JOIN sys_menu m ON m.menu_id=rm.menu_id
            WHERE ur.user_id=? AND r.status='0' AND r.del_flag='0' AND m.status='0'
              AND m.perms IN ('campus:task:read','campus:plan:read','campus:plan:create',
                              'campus:plan:publish','campus:plan:pause','campus:task:cancel',
                              'campus:people:read','campus:people:create','campus:people:grant','campus:people:appoint','campus:people:disable','campus:people:transfer','campus:binding:review',
                              'campus:point:read','campus:area:edit','campus:point:edit','campus:point:print','campus:point:reissue',
                              'campus:standard:read','campus:standard:publish','campus:route:publish','campus:route:retire',
                              'campus:report:read','campus:report:evidence','campus:report:decide',
                              'campus:order:read','campus:order:evidence','campus:order:assign','campus:order:transfer','campus:order:review',
                              'campus:order:merge','campus:order:void','campus:statistics:read','campus:statistics:export','campus:audit:read')
            ORDER BY m.perms
            """,String.class,who.user());
        if(grants.isEmpty()||Collections.disjoint(permissions,List.of("campus:task:read","campus:people:read","campus:point:read","campus:standard:read","campus:report:read","campus:order:read","campus:statistics:read","campus:audit:read"))) return null;
        return new Profile(Long.toString(who.account()),names.get(0),grants,permissions);
    }
}
