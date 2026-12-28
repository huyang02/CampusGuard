package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import jakarta.validation.constraints.*;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
@Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
public class Statistics {
    private static final ZoneId LOCAL=ZoneId.of("Asia/Shanghai");
    private final NamedParameterJdbcTemplate sql;
    private final PointCatalog catalog;

    public Statistics(JdbcTemplate db,PointCatalog catalog){
        this.sql=new NamedParameterJdbcTemplate(db);
        this.catalog=catalog;
    }

    // Task dates belong to the starting shift. Order dates use local calendar boundaries.
    // Later cancellations, merges and assignments must not rewrite a previous cutoff.
    private static final String BASE="""
        WITH RECURSIVE region(id) AS (
          SELECT id FROM ci_area WHERE id=:area
          UNION DISTINCT SELECT a.id FROM ci_area a JOIN region r ON a.parent_id=r.id
        ), due AS (
          SELECT t.id,t.due_at,t.completed_at,
            CONCAT(t.service_date,' · ',a.name,' · ',CASE t.shift_key WHEN 'AM' THEN '早班'
              WHEN 'PM' THEN '晚班' WHEN 'NIGHT' THEN '夜班' ELSE t.shift_key END) AS label
          FROM ci_task t JOIN region r ON t.area_id=r.id JOIN ci_area a ON a.id=t.area_id
          WHERE t.service_date BETWEEN :firstDay AND :lastDay AND t.due_at<=:cut
            AND NOT EXISTS (SELECT 1 FROM ci_task_event e WHERE e.task_id=t.id AND e.action='publish' AND e.created_at>:cut)
            AND (t.status<>'cancelled' OR EXISTS (
              SELECT 1 FROM ci_task_event e WHERE e.task_id=t.id AND e.action='cancel' AND e.created_at>:cut))
        ), missed AS (
          SELECT p.id,p.task_id AS parent,i.submitted_at,
            CONCAT(d.label,' · ',COALESCE(p.snapshot_json->>'$.name',q.label)) AS label
          FROM due d JOIN ci_task_point p ON p.task_id=d.id JOIN ci_point q ON q.id=p.point_id
          LEFT JOIN ci_inspection i ON i.task_point_id=p.id
          WHERE i.id IS NULL OR i.submitted_at>d.due_at
        ), work AS (
          SELECT o.id,o.closed_at,o.due_at,CONCAT(o.code,' · ',a.name,' · ',p.label) AS label,
            o.assignee_id IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM ci_order_event e WHERE e.order_id=o.id AND e.action='assign' AND e.created_at>:cut
            ) AS assigned
          FROM ci_work_order o JOIN ci_point p ON p.id=o.point_id JOIN region r ON p.area_id=r.id
          JOIN ci_area a ON a.id=p.area_id
          WHERE o.created_at>=:beginUtc AND o.created_at<:endUtc AND o.created_at<=:cut
            AND (o.status<>'void' OR EXISTS (
              SELECT 1 FROM ci_order_event e WHERE e.order_id=o.id AND e.to_state='void' AND e.created_at>:cut))
        )
        """;

    // Only these fixed fragments are interpolated into SQL.
    private enum Metric {
        dueTasks("task","due"),
        completedTasks("task","due WHERE completed_at<=:cut"),
        onTimeTasks("task","due WHERE completed_at<=due_at"),
        missedPoints("taskPoint","missed"),
        outstandingPoints("taskPoint","missed WHERE submitted_at IS NULL OR submitted_at>:cut"),
        validOrders("order","work"),
        closedOrders("order","work WHERE closed_at<=:cut"),
        overdueOrders("order","work WHERE assigned AND due_at<:cut AND (closed_at IS NULL OR closed_at>:cut)"),
        unassignedOrders("order","work WHERE NOT assigned AND (closed_at IS NULL OR closed_at>:cut)");

        final String entity,source;
        Metric(String entity,String source){this.entity=entity;this.source=source;}
        String count(){return "SELECT COUNT(*) FROM "+source;}
    }

    private static final String COUNTS=BASE+Arrays.stream(Metric.values())
        .map(m->"("+m.count()+") AS "+m.name()).collect(Collectors.joining(", ","SELECT ",""));

    private Map<String,Object> params(long actor,long area,LocalDate from,LocalDate to,Instant cut){
        if(area<1||from.isAfter(to)||from.getYear()<1000||to.getYear()>9999||cut.isAfter(Instant.now())
            ||cut.isBefore(Instant.parse("1000-01-01T00:00:00Z")))throw invalid();
        catalog.requireArea(actor,area);
        var args=new HashMap<String,Object>();
        args.put("area",area);
        args.put("firstDay",from);
        args.put("lastDay",to);
        args.put("beginUtc",from.atStartOfDay(LOCAL).withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime());
        args.put("endUtc",to.plusDays(1).atStartOfDay(LOCAL).withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime());
        args.put("cut",LocalDateTime.ofInstant(cut,ZoneOffset.UTC));
        return args;
    }

    public Map<String,Object> overview(long actor,long area,LocalDate from,LocalDate to,Instant asOf){
        Instant cut=(asOf==null?Instant.now():asOf).truncatedTo(ChronoUnit.MILLIS);
        var row=sql.queryForMap(COUNTS,params(actor,area,from,to,cut));
        row.put("asOf",cut);
        return row;
    }

    public record Export(@NotNull @Pattern(regexp="[1-9][0-9]{0,18}") String areaId,
                         @NotNull LocalDate from,@NotNull LocalDate to,@NotNull Instant asOf,
                         @NotNull @Size(min=9,max=9) Map<String,@NotNull @PositiveOrZero Long> counts) {}

    public byte[] export(long actor,Export input) throws java.io.IOException {
        long area=Long.parseLong(input.areaId());
        var summary=overview(actor,area,input.from(),input.to(),input.asOf());
        var checked=new LinkedHashMap<String,Long>();
        for(Metric metric:Metric.values()){
            String key=metric.name();
            if(!input.counts().containsKey(key))throw invalid();
            long actual=((Number)summary.get(key)).longValue();
            if(actual!=input.counts().get(key))
                throw new Problem(409,"STATISTICS_CHANGED","统计结果已变化，请更新统计后重新导出");
            checked.put(key,actual);
        }
        String name=sql.getJdbcTemplate().queryForObject(PointCatalog.SCOPE+"""
            SELECT CONCAT(COALESCE(CONCAT(p.name,' · '),''),a.name) FROM ci_area a
            LEFT JOIN ci_area p ON p.id=a.parent_id AND p.id IN (SELECT id FROM managed)
            WHERE a.id=?
            """,String.class,actor,area);
        return StatisticsWorkbook.write(name,input,checked);
    }

    public Object details(long actor,long area,LocalDate from,LocalDate to,Instant asOf,String name,int page,int size){
        if(asOf==null||page<1||size<1||size>100)throw invalid();
        Metric metric;
        try{metric=Metric.valueOf(name);}catch(IllegalArgumentException e){throw invalid();}
        var args=params(actor,area,from,to,asOf.truncatedTo(ChronoUnit.MILLIS));
        long total=sql.queryForObject(BASE+metric.count(),args,Long.class);
        long skip=(page-1L)*size;
        if(skip>=total)return Map.of("items",List.of(),"page",page,"total",total);
        args.put("size",size);
        args.put("skip",skip);
        args.put("entity",metric.entity);
        String parent="taskPoint".equals(metric.entity)?",CAST(parent AS CHAR) AS taskId":"";
        var rows=sql.queryForList(BASE+"SELECT :entity AS entity,CAST(id AS CHAR) AS id,LEFT(label,128) AS label"
            +parent+" FROM "+metric.source+" ORDER BY 0+id LIMIT :size OFFSET :skip",args);
        return Map.of("items",rows,"page",page,"total",total);
    }

    private Problem invalid(){return new Problem(422,"INVALID_INPUT","请核对区域、日期、统计时点、指标和分页");}
}
