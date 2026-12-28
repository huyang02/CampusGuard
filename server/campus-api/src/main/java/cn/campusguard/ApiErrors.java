package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestControllerAdvice
class ApiErrors {
    static final Map<String,String> UNAVAILABLE=Map.of("code","SERVICE_UNAVAILABLE","message","服务暂不可用，请稍后重试");

    @ExceptionHandler(Problem.class)
    ResponseEntity<?> problem(Problem e,HttpServletRequest request) {
        ApiTrace.record(request,e.code,null);
        if(e instanceof LoginSessions.Conflict c)
            return ResponseEntity.status(409).body(Map.of("code",e.code,"message",e.getMessage(),"challenge",c.challenge));
        return ResponseEntity.status(e.status).body(Map.of("message",e.getMessage(),"code",e.code));
    }

    @ExceptionHandler({org.springframework.beans.TypeMismatchException.class,NumberFormatException.class,
        org.springframework.validation.BindException.class,
        org.springframework.http.converter.HttpMessageNotReadableException.class,
        org.springframework.web.bind.MissingServletRequestParameterException.class})
    ResponseEntity<?> invalid(HttpServletRequest request) {
        String message=request.getRequestURI().startsWith(AdminSecurity.ROOT+"/")?"请检查查询参数":"请检查请求参数";
        return problem(new Problem(422,"INVALID_INPUT",message),request);
    }

    @ExceptionHandler(org.springframework.web.multipart.MultipartException.class)
    ResponseEntity<?> invalidUpload(HttpServletRequest request) {
        return problem(new Problem(422,"INVALID_INPUT","请上传单张不超过 5 MB 的照片"),request);
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<?> unavailable(Exception e,HttpServletRequest request) {
        if(e instanceof org.springframework.web.ErrorResponse response&&response.getStatusCode().is4xxClientError())
            return ResponseEntity.status(response.getStatusCode()).headers(response.getHeaders())
                .body(Map.of("code","INVALID_INPUT","message","请求无效"));
        ApiTrace.record(request,UNAVAILABLE.get("code"),e);
        return ResponseEntity.status(503).body(UNAVAILABLE);
    }
}
