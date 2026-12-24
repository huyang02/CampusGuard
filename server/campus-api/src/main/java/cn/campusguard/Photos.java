package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.*;
import java.nio.file.*;
import java.security.*;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import javax.imageio.*;
import javax.imageio.stream.MemoryCacheImageInputStream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.*;
import org.springframework.web.multipart.MultipartFile;

@Service
public class Photos {
    private final JdbcTemplate sql;
    private final PointCatalog catalog;
    private final ObjectMapper json;
    private final Path root;
    private final Inspections inspections;
    private final ReportQueries reports;

    public Photos(ReportQueries reports,Inspections inspections, JdbcTemplate sql, PointCatalog catalog, ObjectMapper json,
                  @Value("${campus.photos:${user.home}/.campusguard/photos}") String root) {
        this.reports=reports;
        this.inspections=inspections;
        this.sql=sql;
        this.catalog=catalog;
        this.json=json;
        this.root=Path.of(root).toAbsolutePath().normalize();
    }

    private Problem invalid() {
        return new Problem(422,"INVALID_INPUT","请选择 5 MB 以内的 JPEG 或 PNG 照片");
    }

    // Decode before storing. Re-encode pixels without the original filename or EXIF.
    private byte[] normalize(byte[] raw) {
        try(var input=new MemoryCacheImageInputStream(new ByteArrayInputStream(raw))) {
            var readers=ImageIO.getImageReaders(input);
            if(!readers.hasNext()) throw invalid();
            var reader=readers.next();
            try {
                String format=reader.getFormatName().toLowerCase(Locale.ROOT);
                if(!Set.of("jpeg","png").contains(format)) throw invalid();
                reader.setInput(input,true,true);
                if((long)reader.getWidth(0)*reader.getHeight(0)>16000000) throw invalid();
                var output=new ByteArrayOutputStream();
                if(!ImageIO.write(reader.read(0),format,output) || output.size()>5242880) throw invalid();
                return output.toByteArray();
            } finally {reader.dispose();}
        } catch(IOException | IllegalArgumentException e) {throw invalid();}
    }

    @Transactional(rollbackFor=Exception.class)
    public Object upload(long actor,String request,MultipartFile file) throws Exception {
        if(file.isEmpty() || file.getSize()>5242880) throw invalid();
        byte[] raw=file.getBytes();
        String digest=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(raw));
        catalog.lock(actor);
        Object previous=catalog.receipt(actor,"uploadAttachment",request,digest);
        if(previous!=null) {
            var receipt=json.valueToTree(previous);
            if(!Instant.parse(receipt.get("expiresAt").asText()).isAfter(Instant.now()))
                throw new Problem(409,"FILE_EXPIRED","暂存已过期，请重新上传");
            return previous;
        }
        byte[] photo=normalize(raw);
        String key=UUID.randomUUID().toString();
        Path path=root.resolve(key);
        Files.createDirectories(root);
        Files.createFile(path);
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization(){
            public void afterCompletion(int status) {
                if(status==STATUS_ROLLED_BACK) remove(path);
            }
        });
        Files.write(path,photo);
        var expiry=Instant.now().plus(1,ChronoUnit.DAYS).truncatedTo(ChronoUnit.MILLIS);
        sql.update("""
            INSERT INTO ci_attachment(storage_key,uploader_id,status,size_bytes,expires_at)
            VALUES(?,?,'ready',?,?)
            """,key,actor,photo.length,java.sql.Timestamp.from(expiry));
        Long id=sql.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
        var result=Map.of("fileId",id.toString(),"status","ready","expiresAt",expiry.toString());
        sql.update("""
            INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary,result_id,response_snapshot)
            VALUES(?,'uploadAttachment',?,SHA2(?,256),?,JSON_OBJECT('response',CAST(? AS JSON)))
            """,actor,request,digest,id,json.writeValueAsString(result));
        return result;
    }

    // Ready files are private to the uploader. Bound evidence follows its business record.
    @Transactional(readOnly=true)
    public Path readable(long actor,long id) {
        var rows=sql.queryForList("""
            SELECT f.storage_key,f.status,f.uploader_id,COALESCE(i.inspector_id,e.actor_id) AS inspector_id,q.area_id
              FROM ci_attachment f
              LEFT JOIN ci_attachment_ref link ON link.file_id=f.id AND link.owner_type IN ('item','task_event')
              LEFT JOIN ci_task_event e ON link.owner_type='task_event' AND e.id=link.owner_id AND e.action='block'
              LEFT JOIN ci_item_result r ON link.owner_type='item' AND r.id=link.owner_id
              LEFT JOIN ci_inspection i ON i.id=r.inspection_id
              LEFT JOIN ci_task_point p ON p.id=COALESCE(i.task_point_id,e.task_point_id)
              LEFT JOIN ci_point q ON q.id=p.point_id
            WHERE f.id=? AND (f.status='bound' OR (f.status='ready' AND f.expires_at>UTC_TIMESTAMP(3)))
            """,id);
        if(rows.size()!=1) throw missing();
        var row=rows.get(0);
        if("ready".equals(row.get("status"))) {
            if(((Number)row.get("uploader_id")).longValue()!=actor ||
               sql.queryForObject("""
                    SELECT COUNT(*) FROM ci_account a JOIN ci_account_role r ON r.user_id=a.id
                    WHERE a.id=? AND a.binding='approved' AND r.role_code IN ('inspector','student','worker')
                    """,Integer.class,actor)==0)
                throw new Problem(403,"OUT_OF_SCOPE","无权查看该照片");
        } else if(!reports.canReadOrderPhoto(actor,id)) {
            if(row.get("inspector_id")!=null){
                inspections.requireReader(actor,row.get("area_id"),row.get("inspector_id"));
            }else{
                var ids=sql.queryForList("""
                    SELECT r.id FROM ci_attachment_ref a JOIN ci_report r ON r.id=a.owner_id
                    WHERE a.owner_type='report' AND r.source='student' AND a.file_id=?
                    """,Long.class,id);
                if(ids.size()!=1) throw missing();
                reports.detail(actor,ids.get(0));
            }
        }
        String key=row.get("storage_key").toString();
        if(!key.matches("[0-9a-f-]{36}")) throw missing();
        Path path=root.resolve(key);
        if(!Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS)) throw missing();
        return path;
    }

    Problem missing() {
        return new Problem(404,"RESOURCE_MISSING","照片不存在或已过期");
    }

    private boolean remove(Path path) {
        try {Files.deleteIfExists(path); return true;}
        catch(IOException e) {
            org.slf4j.LoggerFactory.getLogger(getClass()).warn("Photo cleanup failed");
            return false;
        }
    }

    @Scheduled(fixedDelayString="${campus.photos-cleanup-ms:900000}")
    @Transactional
    public void expire() {
        var keys=sql.queryForList("""
            SELECT storage_key FROM ci_attachment WHERE status='ready' AND expires_at<=UTC_TIMESTAMP(3)
            AND storage_key REGEXP '^[0-9a-f-]{36}$' ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
            """,String.class);
        for(String key:keys) {
            if(key.matches("[0-9a-f-]{36}") && remove(root.resolve(key)))
                sql.update("UPDATE ci_attachment SET status='expired',version=version+1 WHERE storage_key=?",key);
        }
    }
}

@org.springframework.web.bind.annotation.RestControllerAdvice
class MultipartErrors {
    @org.springframework.web.bind.annotation.ExceptionHandler(org.springframework.web.multipart.MultipartException.class)
    org.springframework.http.ResponseEntity<?> invalidUpload() {
        return org.springframework.http.ResponseEntity.unprocessableEntity()
            .body(Map.of("code","INVALID_INPUT","message","请上传单张不超过 5 MB 的照片"));
    }
}
