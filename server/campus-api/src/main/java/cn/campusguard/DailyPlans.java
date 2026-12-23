package cn.campusguard;

import java.time.LocalDate;
import org.slf4j.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.*;
import org.springframework.stereotype.Component;

@Component
@EnableScheduling
public class DailyPlans {
    private static final Logger log=LoggerFactory.getLogger(DailyPlans.class);
    private final JdbcTemplate sql;
    private final Dispatch dispatch;
    private final MissedStops missed;

    public DailyPlans(JdbcTemplate sql, Dispatch dispatch, MissedStops missed) {
        this.missed=missed;
        this.sql=sql;
        this.dispatch=dispatch;
    }

    @Scheduled(fixedDelayString="${campus.missed.delay-ms:60000}",initialDelayString="${campus.missed.initial-ms:10000}")
    public void recoverMissed() {
        var tasks=sql.queryForList("SELECT DISTINCT t.id "+MissedStops.MISSING+" ORDER BY t.id LIMIT 100",Long.class);
        for(long task:tasks) {
            try {missed.record(task);}
            catch(RuntimeException e) {log.warn("Missed stop reconciliation failed for task {}",task,e);}
        }
    }

    // Recover today's missing shifts after restart. Each plan commits independently.
    @Scheduled(fixedDelayString="${campus.dispatch.delay-ms:300000}",initialDelayString="${campus.dispatch.initial-ms:10000}")
    public void tick() {
        LocalDate day=LocalDate.now(Dispatch.ZONE);
        var ids=sql.queryForList("""
            SELECT p.id FROM ci_plan p WHERE p.status='active' AND ? BETWEEN p.start_date AND p.end_date
              AND NOT EXISTS (SELECT 1 FROM ci_task t WHERE t.plan_id=p.id AND t.service_date=? AND t.shift_key=p.shift_key)
            """,Long.class,day,day);
        for(long id:ids) {
            try { dispatch.generate(id,day,day,null); }
            catch(RuntimeException e) { log.warn("Plan {} failed for {}: {}",id,day,e.getClass().getSimpleName()); }
        }
    }
}
