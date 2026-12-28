package cn.campusguard;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerMapping;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE+10)
final class ApiTrace extends OncePerRequestFilter {
    private static final Logger LOG=LoggerFactory.getLogger(ApiTrace.class);
    private static final String FAILURE=ApiTrace.class.getName()+".failure";
    private static final String CODE=ApiTrace.class.getName()+".code";
    private final ObjectMapper json;

    ApiTrace(ObjectMapper json){this.json=json;}

    @Override protected boolean shouldNotFilter(HttpServletRequest request){
        return !request.getRequestURI().startsWith(request.getContextPath()+"/api/");
    }

    static void record(HttpServletRequest request,String code,Throwable failure){
        request.setAttribute(CODE,code);
        if(failure!=null)request.setAttribute(FAILURE,failure);
    }

    private static String operation(HttpServletRequest req){
        Object handler=req.getAttribute(HandlerMapping.BEST_MATCHING_HANDLER_ATTRIBUTE);
        if(handler instanceof HandlerMethod method)
            return method.getBeanType().getSimpleName()+"."+method.getMethod().getName();
        // Security can return before MVC. Never log the path, query or submitted fields.
        String uri=req.getRequestURI();
        if(uri.equals(AdminSecurity.ROOT+"/sessions"))return "AdminSecurity.login";
        if(uri.equals(AdminSecurity.ROOT+"/sessions/logout"))return "AdminSecurity.logout";
        return uri.startsWith(req.getContextPath()+"/api/admin/")?"AdminSecurity":"MobileSecurity";
    }

    @Override protected void doFilterInternal(HttpServletRequest request,HttpServletResponse response,
                                               FilterChain chain) throws IOException {
        String previous=MDC.get("traceId");
        String id=UUID.randomUUID().toString().replace("-","");
        MDC.put("traceId",id);
        response.setHeader("X-Trace-Id",id);
        try{
            try{
                chain.doFilter(request,response);
            }catch(Exception e){
                // Covers failures before a controller is selected, including form login.
                record(request,ApiErrors.UNAVAILABLE.get("code"),e);
                if(response.isCommitted())throw new IOException("Incomplete API response, traceId="+id);
                response.resetBuffer();
                response.setStatus(503);
                response.setContentType("application/json;charset=UTF-8");
                response.setHeader("Cache-Control","no-store");
                response.getWriter().write(json.writeValueAsString(ApiErrors.UNAVAILABLE));
            }finally{
                int status=response.getStatus();
                var failure=(Throwable)request.getAttribute(FAILURE);
                String category=failure instanceof MobileApi.WeChatFailure?"external":failure!=null?"system":
                    status>=500?"configuration":status>=400?"rejected":"success";
                var level=switch(category){
                    case "system" -> LOG.atError();
                    case "external","configuration" -> LOG.atWarn();
                    case "rejected" -> LOG.atInfo();
                    default -> LOG.atDebug();
                };
                level.log("traceId={} operation={} status={} category={} code={} {}",id,operation(request),status,
                    category,request.getAttribute(CODE)==null?"-":request.getAttribute(CODE),Diagnostics.frames(failure));
            }
        }finally{
            if(previous==null)MDC.remove("traceId");
            else MDC.put("traceId",previous);
        }
    }
}
