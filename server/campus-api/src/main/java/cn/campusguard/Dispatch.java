package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class Dispatch {
    static final ZoneId ZONE=ZoneId.of("Asia/Shanghai");
    private final JdbcTemplate sql;

    public Dispatch(JdbcTemplate sql) { this.sql=sql; }

    long owner(long id,long area) {
        // Serialize assignment with a concurrent change to the same account's grants.
        sql.queryForList("SELECT id FROM ci_account WHERE id=? FOR UPDATE",Long.class,id);
        if(inspectorName(id,area)==null)
            throw new Problem(422,"INVALID_OWNER","执行人未获该区域的巡检授权");
        return id;
    }

    String inspectorName(long id,long area) {
        return sql.queryForObject("""
            WITH RECURSIVE parents(id,parent_id) AS (
              SELECT id,parent_id FROM ci_area WHERE id=?
              UNION DISTINCT SELECT a.id,a.parent_id FROM ci_area a JOIN parents p ON a.id=p.parent_id
            )
            SELECT MAX(u.display_name) FROM parents p JOIN ci_account_area a ON a.area_id=p.id
            JOIN ci_account_role r ON r.id=a.account_role_id JOIN ci_account u ON u.id=r.user_id
            WHERE r.role_code='inspector' AND u.binding='approved' AND u.id=?
            """,String.class,area,id);
    }

    void validateRoute(long plan,long area) {
        // Serialize activation of a plan with retirement of any of its stops.
        sql.queryForList("""
            SELECT p.id FROM ci_plan_point s JOIN ci_point p ON p.id=s.point_id
            WHERE s.plan_id=? ORDER BY p.id FOR SHARE OF p
            """,Long.class,plan);
        Integer valid=sql.queryForObject("""
            WITH RECURSIVE scope(id) AS (
              SELECT id FROM ci_area WHERE id=?
              UNION DISTINCT SELECT a.id FROM ci_area a JOIN scope s ON a.parent_id=s.id
            )
            SELECT COALESCE(MIN(p.enabled AND pa.id IS NOT NULL AND ta.id IS NOT NULL),0)
            FROM ci_plan_point r JOIN ci_point p ON p.id=r.point_id
            JOIN ci_template_version v ON v.id=r.template_version_id
            JOIN ci_template t ON t.id=v.template_id
            LEFT JOIN scope pa ON pa.id=p.area_id LEFT JOIN scope ta ON ta.id=t.area_id
            WHERE r.plan_id=?
            """,Integer.class,area,plan);
        if(valid!=1) throw new Problem(422,"INVALID_ROUTE","点位已停用、路线为空或点位与模板超出计划区域");
    }

    private record Shift(long area,long owner,String key,LocalDate start,LocalDate end,
                         LocalTime begin,LocalTime finish,int mask) {}

    @Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public List<String> generate(long plan,LocalDate from,LocalDate to,Long actor) {
        var rows=sql.query("""
            SELECT area_id,owner_id,shift_key,start_date,end_date,start_local,end_local,weekdays
            FROM ci_plan WHERE id=? AND status='active' FOR UPDATE
            """,(rs,n)->{
                String days=rs.getString(8);
                int mask=0;
                for(int d=1;d<=7;d++) if(days==null||days.contains(Integer.toString(d))) mask|=1<<d;
                return new Shift(rs.getLong(1),rs.getLong(2),rs.getString(3),rs.getObject(4,LocalDate.class),
                    rs.getObject(5,LocalDate.class),rs.getObject(6,LocalTime.class),rs.getObject(7,LocalTime.class),mask);
            },plan);
        if(rows.isEmpty()) return List.of();
        var shift=rows.get(0);
        if(from.isBefore(shift.start())||to.isAfter(shift.end()))
            throw new Problem(422,"INVALID_WINDOW","发布时间超出计划有效期");
        List<String> ids=new ArrayList<>();
        boolean validated=false;
        for(LocalDate day=from; !day.isAfter(to);day=day.plusDays(1)) {
            if((shift.mask() & (1<<day.getDayOfWeek().getValue()))==0) continue;
            var existing=sql.queryForList("SELECT id FROM ci_task WHERE plan_id=? AND service_date=? AND shift_key=?",
                String.class,plan,day,shift.key());
            if(!existing.isEmpty()) { ids.add(existing.get(0)); continue; }
            if(!validated) {
                owner(shift.owner(),shift.area());
                validateRoute(plan,shift.area());
                validated=true;
            }
            var begin=day.atTime(shift.begin()).atZone(ZONE);
            var end=day.atTime(shift.finish()).atZone(ZONE);
            if(end.isBefore(begin)) end=end.plusDays(1);
            sql.update("""
                INSERT INTO ci_task(plan_id,area_id,service_date,shift_key,start_at,due_at)
                VALUES(?,?,?,?,?,?)
                """,plan,shift.area(),day,shift.key(),begin.withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime(),
                    end.withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime());
            long task=sql.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
            int count=sql.update("""
                INSERT INTO ci_task_point(task_id,point_id,assignee_id,seq,snapshot_json)
                SELECT ?,p.id,?,r.seq,JSON_OBJECT('name',p.label,'templateVersionId',CAST(v.id AS CHAR),'items',v.items_json)
                FROM ci_plan_point r JOIN ci_point p ON p.id=r.point_id
                JOIN ci_template_version v ON v.id=r.template_version_id
                WHERE r.plan_id=? ORDER BY r.seq
                """,task,shift.owner(),plan);
            if(count==0) throw new Problem(409,"EMPTY_ROUTE","任务没有可用点位");
            sql.update("INSERT INTO ci_task_event(task_id,action,actor_id,new_owner) VALUES(?,'publish',?,?)",
                task,actor,shift.owner());
            ids.add(Long.toString(task));
        }
        return ids;
    }
}
