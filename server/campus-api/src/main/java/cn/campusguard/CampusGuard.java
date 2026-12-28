package cn.campusguard;

import com.ruoyi.common.core.redis.RedisCache;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.*;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.bind.annotation.*;

@SpringBootApplication
@Import(RedisCache.class)
@RestController
public class CampusGuard {
    public static void main(String[] args) {
        SpringApplication.run(CampusGuard.class, args);
    }

    @GetMapping("/")
    public String index() { return "CampusGuard"; }

    @Bean
    org.springframework.boot.task.ThreadPoolTaskSchedulerCustomizer scheduledFailures(){
        return scheduler->scheduler.setErrorHandler(e->Diagnostics.error("scheduler.run",e));
    }

    // The API controller checks the opaque mobile session on every protected operation.
    @Bean
    SecurityFilterChain api(HttpSecurity http) throws Exception {
        return http.csrf(c -> c.disable())
            .sessionManagement(c -> c.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .authorizeHttpRequests(c -> c.requestMatchers("/", "/error", "/api/v1/sessions/wechat", "/api/v1/sessions/student", "/api/v1/me/password", "/api/v1/sessions/logout",
                "/api/v1/accounts/reset-code", "/api/v1/sessions/recover", "/api/v1/sessions/resume", "/api/v1/sessions/confirm", "/api/v1/sessions/cancel", "/api/v1/sessions/status", "/api/v1/sessions/revoke-others", "/api/v1/me/security",
                "/api/v1/bindings", "/api/v1/bindings/organizations", "/api/v1/bindings/*/review",
                "/api/v1/templates", "/api/v1/templates/*/versions", "/api/v1/assignees",
                "/api/v1/plans", "/api/v1/plans/*", "/api/v1/plans/*/publish", "/api/v1/plans/*/pause", "/api/v1/tasks/*/cancel",
                "/api/v1/routes", "/api/v1/routes/*", "/api/v1/routes/*/versions", "/api/v1/routes/*/retire",
                "/api/v1/points/*/location", "/api/v1/areas", "/api/v1/points", "/api/v1/points/*/reissue",
                "/api/v1/reports", "/api/v1/reports/*", "/api/v1/orders",
                "/api/v1/orders/*", "/api/v1/orders/*/assign", "/api/v1/orders/*/transfer",
                "/api/v1/statistics/overview", "/api/v1/statistics/details",
                "/api/v1/subscriptions", "/api/v1/subscriptions/*", "/api/v1/notices", "/api/v1/notices/read",
                "/api/v1/orders/*/merge", "/api/v1/orders/*/void",
                "/api/v1/orders/*/rounds", "/api/v1/rounds/*/review",
                "/api/v1/reports/*/accept", "/api/v1/reports/*/link", "/api/v1/reports/*/reject", "/api/v1/reports/*/withdraw",
                "/api/v1/attachments", "/api/v1/attachments/*", "/api/v1/attachments/*/image/*",
                "/api/v1/task-points/*/block", "/api/v1/task-points/*/makeup", "/api/v1/task-points/*/transfer",
                "/api/v1/task-points/*/verify", "/api/v1/task-points/*/submit", "/api/v1/inspections/*", "/api/v1/me", "/api/v1/tasks", "/api/v1/tasks/*").permitAll().anyRequest().denyAll())
            .build();
    }
}
