package cn.campusguard;

import cn.campusguard.MobileApi.Problem;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestControllerAdvice(assignableTypes={AdminApi.class,AdminAudit.class,AdminPlanning.class,AdminPeople.class,AdminCatalog.class,AdminStandards.class,AdminReports.class,AdminOrders.class})
class AdminErrors {
    @ExceptionHandler(Problem.class)
    ResponseEntity<?> problem(Problem e) {
        return ResponseEntity.status(e.status).body(Map.of("message",e.getMessage(),"code",e.code));
    }

    @ExceptionHandler({org.springframework.beans.TypeMismatchException.class,NumberFormatException.class,
        org.springframework.validation.BindException.class,
        org.springframework.http.converter.HttpMessageNotReadableException.class,
        org.springframework.web.bind.MissingServletRequestParameterException.class})
    ResponseEntity<?> invalid() {
        return problem(new Problem(422,"INVALID_INPUT","请检查查询参数"));
    }
}
