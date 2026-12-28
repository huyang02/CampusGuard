package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.constraints.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Administrator-only resource catalog. Each query starts at this user's admin grants. */
@Service
public class PointCatalog {
    private final JdbcTemplate sql;
    private final ObjectMapper json;
    private final String key;

    public PointCatalog(JdbcTemplate sql, ObjectMapper json, @Value("${campus.qr.key:}") String key) {
        this.sql=sql;
        this.json=json;
        this.key=key;
    }

    public record Create(@NotBlank @Size(max=80) String requestId,
                         @NotNull @Pattern(regexp="[1-9][0-9]{0,18}") String areaId,
                         @NotBlank @Size(max=80) String code, @NotBlank @Size(max=100) String name) {}
    public record Reissue(@NotBlank @Size(max=80) String requestId,
                          @NotNull @PositiveOrZero Long version,@NotBlank @Size(max=500) String reason) {}

    static final String SCOPE="""
        WITH RECURSIVE managed(id) AS (
          SELECT a.area_id FROM ci_account_area a JOIN ci_account_role r ON r.id=a.account_role_id
          JOIN ci_account u ON u.id=r.user_id
          WHERE u.id=? AND u.binding='approved' AND r.role_code='admin'
          UNION DISTINCT SELECT a.id FROM ci_area a JOIN managed m ON a.parent_id=m.id
        )
        """;

    private Problem conflict() {
        return new Problem(409,"VERSION_CONFLICT","记录已变更，请刷新后重试");
    }

    void requireArea(long admin,long area) {
        if(sql.queryForObject(SCOPE+"SELECT COUNT(*) FROM managed WHERE id=?",Long.class,admin,area)==0)
            throw new Problem(403,"OUT_OF_SCOPE","无权管理此区域");
    }

    private Object page(String select,String from,List<Object> args,int page,int size,Long firstPoint) {
        if(page<1 || size<1 || size>100) throw new Problem(422,"INVALID_INPUT","分页参数有误");
        Long total=sql.queryForObject(SCOPE+"SELECT COUNT(*) "+from,Long.class,args.toArray());
        String order="m.id,1";
        if(firstPoint!=null){
            order="(p.id=?) DESC,"+order;
            args.add(firstPoint);
        }
        args.add(size);
        args.add((page-1L)*size);
        var items=sql.queryForList(SCOPE+select+" "+from+" ORDER BY "+order+" LIMIT ? OFFSET ?",args.toArray());
        items.forEach(row->{
            row.values().removeIf(Objects::isNull);
            if(row.get("enabled") instanceof Number n) row.put("enabled",n.intValue()!=0);
        });
        return Map.of("page",page,"total",total,"items",items);
    }

    @Transactional(readOnly=true)
    public Object areas(long admin,Long parent,int page,int size) {
        var args=new ArrayList<Object>();
        args.add(admin);
        String from="FROM ci_area a JOIN managed m ON m.id=a.id";
        if(parent!=null) {
            requireArea(admin,parent);
            from+=" WHERE a.parent_id=?";
            args.add(parent);
        }
        return page("""
            SELECT CAST(a.id AS CHAR) AS id,a.name,a.kind AS type,
              (SELECT CAST(p.id AS CHAR) FROM managed p WHERE p.id=a.parent_id) AS parentId
            """,from,args,page,size,null);
    }

    @Transactional(readOnly=true)
    public Object points(long admin,Long area,Boolean enabled,int page,int size) {
        return pointPage(admin,area,enabled,"",null,page,size,false);
    }

    @Transactional(readOnly=true)
    public Object webPoints(long admin,Long area,Boolean enabled,String search,Long firstId,int page,int size) {
        if(search.length()>100||(area!=null&&area<1)||(firstId!=null&&firstId<1))
            throw new Problem(422,"INVALID_INPUT","请检查区域、点位编号或搜索内容");
        return pointPage(admin,area,enabled,search,firstId,page,size,true);
    }

    private Object pointPage(long admin,Long area,Boolean enabled,String search,Long firstId,int page,int size,boolean subtree) {
        var args=new ArrayList<Object>();
        args.add(admin);
        String from="FROM ci_point p JOIN managed m ON m.id=p.area_id ";
        // Match the visible campus / building / floor path. Never search hidden ancestors.
        if(subtree&&(area!=null||!search.isEmpty()))from+="""
            JOIN ci_area a ON a.id=m.id
            LEFT JOIN managed parent ON parent.id=a.parent_id
            LEFT JOIN ci_area b ON b.id=parent.id
            LEFT JOIN managed grandparent ON grandparent.id=b.parent_id
            LEFT JOIN ci_area c ON c.id=grandparent.id
            """;
        from+=" WHERE 1=1";
        if(area!=null) {
            requireArea(admin,area);
            from+=subtree?" AND ? IN (m.id,b.id,c.id)":" AND m.id=?";
            args.add(area);
        }
        if(!search.isEmpty()){
            from+="""
                 AND (INSTR(LOWER(p.label),LOWER(?))>0 OR INSTR(LOWER(p.code),LOWER(?))>0
                   OR INSTR(LOWER(CONCAT_WS(' / ',c.name,b.name,a.name)),LOWER(?))>0)
                """;
            args.addAll(Collections.nCopies(3,search));
        }
        if(enabled!=null) {
            from+=" AND p.enabled=?";
            args.add(enabled);
        }
        return page("""
            SELECT CAST(p.id AS CHAR) AS id,CAST(p.area_id AS CHAR) AS areaId,p.code,p.label AS name,
                   p.enabled,p.version,p.qr_version AS qrVersion,p.latitude,p.longitude
            """,from,args,page,size,firstId);
    }

    String content(long point,long qrVersion) {
        if(key.length()<32) throw new Problem(503,"QR_UNCONFIGURED","尚未配置点位签名密钥");
        String body="CG1:"+point+":"+qrVersion;
        try {
            Mac mac=Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
            return body+":"+Base64.getUrlEncoder().withoutPadding().encodeToString(
                mac.doFinal(body.getBytes(StandardCharsets.UTF_8)));
        } catch(java.security.GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    // Serialize retries by operator. Check current scope before returning a saved receipt.
    void lock(long admin) {
        sql.queryForObject("SELECT id FROM ci_account WHERE id=? FOR UPDATE",Long.class,admin);
    }

    Object receipt(long admin,String op,String request,String payload) {
        var rows=sql.query("""
            SELECT payload_summary=SHA2(?,256),response_snapshot->'$.response'
              FROM ci_request_log WHERE user_id=? AND operation=? AND request_id=?
            """,(rs,n)->{
                if(!rs.getBoolean(1)) throw new Problem(409,"REQUEST_CONFLICT","同一请求号不能更改内容");
                try {return json.readTree(rs.getString(2));}
                catch(java.io.IOException e) {throw new IllegalStateException(e);}
            },payload,admin,op,request);
        return rows.isEmpty()?null:rows.get(0);
    }

    private Object issue(long admin,String op,String request,String payload,long id,long version,long qr,String reason) {
        var result=new LinkedHashMap<String,Object>();
        if(op.equals("createPoint")) {
            result.put("id",String.valueOf(id));
            result.put("status","enabled");
        } else {
            result.put("pointId",String.valueOf(id));
        }
        result.put("version",version);
        result.put("qrVersion",qr);
        result.put("qrContent",content(id,qr));
        try {
            sql.update("""
                INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary,result_id,response_snapshot)
                VALUES(?,?,?,SHA2(?,256),?,JSON_OBJECT('reason',?,'response',CAST(? AS JSON)))
                """,admin,op,request,payload,id,reason,json.writeValueAsString(result));
        } catch(java.io.IOException e) {throw new IllegalStateException(e);}
        return result;
    }

    @Transactional
    public Object create(long admin,Create input) {
        lock(admin);
        long area=Long.parseLong(input.areaId());
        requireArea(admin,area);
        String payload=area+":"+input.code().length()+":"+input.code()+input.name();
        Object prior=receipt(admin,"createPoint",input.requestId(),payload);
        if(prior!=null) return prior;
        try {
            sql.update("INSERT INTO ci_point(area_id,code,label) VALUES(?,?,?)",area,input.code().strip(),input.name().strip());
        } catch(DuplicateKeyException e) {
            throw new Problem(409,"POINT_CODE_EXISTS","点位编码已使用");
        }
        long id=sql.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
        return issue(admin,"createPoint",input.requestId(),payload,id,0,1,"首次签发");
    }

    @Transactional
    public Object reissue(long admin,long id,Reissue input) {
        lock(admin);
        var rows=sql.queryForList("SELECT area_id,version,qr_version,enabled+0 AS active FROM ci_point WHERE id=? FOR UPDATE",id);
        if(rows.isEmpty()) throw new Problem(404,"RESOURCE_MISSING","点位不存在");
        var row=rows.get(0);
        requireArea(admin,((Number)row.get("area_id")).longValue());
        String op="reissuePoint/"+id;
        String payload=input.version()+":"+input.reason();
        Object prior=receipt(admin,op,input.requestId(),payload);
        if(prior!=null) return prior;
        if(((Number)row.get("active")).intValue()==0)
            throw new Problem(409,"POINT_DISABLED","停用点位不能换码");
        if(sql.update("UPDATE ci_point SET version=version+1,qr_version=qr_version+1 WHERE id=? AND version=?",
            id,input.version())!=1) throw conflict();
        return issue(admin,op,input.requestId(),payload,id,input.version()+1,
            ((Number)row.get("qr_version")).longValue()+1,input.reason());
    }
}
