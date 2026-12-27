package cn.campusguard;

import java.io.IOException;
import java.util.Set;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import org.springframework.context.annotation.*;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpMethod;
import org.springframework.security.authentication.LockedException;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.web.filter.OncePerRequestFilter;

@Configuration
class AdminSecurity {
    static final String ROOT="/api/admin/v1";

    @Bean @Order(1)
    SecurityFilterChain console(HttpSecurity http,AdminAccounts accounts) throws Exception {
        return http.securityMatcher("/admin/**","/api/admin/**")
            .addFilterBefore(new OncePerRequestFilter() {
                @Override protected void doFilterInternal(HttpServletRequest req,HttpServletResponse res,FilterChain chain)
                        throws ServletException,IOException {
                    // Only the local console is enabled in this release. Never trust forwarded IP headers.
                    if(!"127.0.0.1".equals(req.getLocalAddr()) || !"127.0.0.1".equals(req.getRemoteAddr())
                        || !Set.of("127.0.0.1","localhost").contains(req.getServerName())) {
                        res.setStatus(403);
                        return;
                    }
                    chain.doFilter(req,res);
                }
            },CsrfFilter.class)
            .authenticationManager(new org.springframework.security.authentication.ProviderManager(accounts))
            .requestCache(c->c.disable())
            .authorizeHttpRequests(c->c
                .requestMatchers(HttpMethod.GET,"/admin/**",ROOT+"/csrf").permitAll()
                .requestMatchers(HttpMethod.GET,ROOT+"/me",ROOT+"/areas",ROOT+"/tasks",ROOT+"/tasks/*",
                    ROOT+"/plans",ROOT+"/plans/*",ROOT+"/plans/*/overlaps",ROOT+"/points",ROOT+"/templates",
                    ROOT+"/routes",ROOT+"/routes/*",ROOT+"/assignees",ROOT+"/people",ROOT+"/people/*",ROOT+"/transfers",ROOT+"/bindings",
                    ROOT+"/catalog/areas",ROOT+"/points/*/impact",ROOT+"/points/*/label",
                    ROOT+"/templates/*/versions",ROOT+"/routes/*/versions",ROOT+"/template-versions",
                    ROOT+"/reports",ROOT+"/reports/*",ROOT+"/reports/*/candidates",ROOT+"/reports/*/files/*",
                    ROOT+"/orders",ROOT+"/orders/*",ROOT+"/orders/*/workers",ROOT+"/orders/*/files/*",
                    ROOT+"/orders/*/merge-targets",ROOT+"/statistics/overview",ROOT+"/statistics/details",ROOT+"/audit")
                    .hasAuthority("campus:admin:session")
                .requestMatchers(HttpMethod.POST,ROOT+"/statistics/export",ROOT+"/plans",ROOT+"/plans/*/publish",ROOT+"/plans/*/pause",
                    ROOT+"/plans/*/draft",ROOT+"/plans/*/resume",
                    ROOT+"/tasks/*/cancel",ROOT+"/people",ROOT+"/people/*/preview",ROOT+"/people/*/grants",
                    ROOT+"/people/*/disable-preview",ROOT+"/people/*/disable",
                    ROOT+"/people/*/transfer-preview",ROOT+"/people/*/transfers",ROOT+"/transfers/*/decision",
                    ROOT+"/bindings/*/review",ROOT+"/areas",ROOT+"/areas/*/rename",ROOT+"/points",
                    ROOT+"/points/*/rename",ROOT+"/points/*/location",ROOT+"/points/*/disable",
                    ROOT+"/points/*/enable",ROOT+"/points/*/reissue",ROOT+"/templates",ROOT+"/templates/*/versions",
                    ROOT+"/routes",ROOT+"/routes/*/versions",ROOT+"/routes/*/retire",
                    ROOT+"/reports/*/accept",ROOT+"/reports/*/link",ROOT+"/reports/*/reject",
                    ROOT+"/orders/*/assign",ROOT+"/orders/*/transfer",ROOT+"/rounds/*/review",
                    ROOT+"/orders/*/merge",ROOT+"/orders/*/void")
                    .hasAuthority("campus:admin:session")
                .anyRequest().denyAll())
            .exceptionHandling(c->c.authenticationEntryPoint((req,res,e)->res.setStatus(401))
                .accessDeniedHandler((req,res,e)->res.setStatus(403)))
            .formLogin(c->c.loginPage("/admin/index.html").loginProcessingUrl(ROOT+"/sessions")
                .successHandler((req,res,a)->res.setStatus(204))
                .failureHandler((req,res,e)->res.setStatus(e instanceof LockedException?429:401)))
            .logout(c->c.logoutUrl(ROOT+"/sessions/logout").logoutSuccessHandler((req,res,a)->res.setStatus(204)))
            .build();
    }
}
