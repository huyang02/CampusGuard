package cn.campusguard;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
public class MissedStops {
    private final JdbcTemplate sql;
    public MissedStops(JdbcTemplate sql) {this.sql=sql;}

    static final String MISSING="""
         FROM ci_task t JOIN ci_task_point p ON p.task_id=t.id
         LEFT JOIN ci_inspection i ON i.task_point_id=p.id
         LEFT JOIN ci_task_event e ON e.missed_point=p.id
        WHERE t.status!='cancelled' AND t.due_at<UTC_TIMESTAMP(3)
          AND (i.id IS NULL OR i.submitted_at>t.due_at) AND e.id IS NULL
        """;

    // Same shift lock as submissions and transfers. Recheck after waiting for it.
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public void record(long task) {
        sql.queryForObject("SELECT id FROM ci_task WHERE id=? FOR UPDATE",Long.class,task);
        var rows=sql.queryForList("""
            SELECT p.id,COALESCE((
              SELECT h.old_owner FROM ci_task_event h
              WHERE h.task_point_id=p.id AND h.action IN ('makeup','transfer') AND h.created_at>t.due_at
              ORDER BY h.id LIMIT 1
            ),p.assignee_id) AS owner
            """+MISSING+" AND t.id=?",task);
        for(var row:rows)
            sql.update("""
                INSERT INTO ci_task_event(task_id,task_point_id,action,old_owner,reason)
                VALUES(?,?,'missed',?,'截止时尚未实查')
                """,task,row.get("id"),row.get("owner"));
    }
}
