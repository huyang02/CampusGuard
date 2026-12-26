package cn.campusguard;

import cn.campusguard.AdminAccounts.Identity;
import cn.campusguard.MobileApi.Problem;
import jakarta.servlet.http.HttpSession;
import java.time.LocalDate;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(AdminSecurity.ROOT)
@Transactional(readOnly=true)
class AdminApi {
    private final AdminAccounts accounts;
    private final PointCatalog catalog;
    private final TaskQueries tasks;

    AdminApi(AdminAccounts accounts,PointCatalog catalog,TaskQueries tasks) {
        this.accounts=accounts;
        this.catalog=catalog;
        this.tasks=tasks;
    }

    @GetMapping("/csrf")
    public Object csrf(CsrfToken token) {
        return Map.of("token",token.getToken());
    }

    @GetMapping("/me")
    public AdminAccounts.Profile me(@AuthenticationPrincipal Identity who,HttpSession session) {
        var profile=accounts.profile(who);
        if(profile==null) {
            session.invalidate();
            throw new Problem(401,"SESSION_REQUIRED","管理权限已变化，请重新登录");
        }
        return profile;
    }

    @GetMapping("/areas")
    public Object areas(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="100") int size) {
        me(who,session);
        return catalog.areas(who.account(),null,page,size);
    }

    @GetMapping("/tasks")
    public Object list(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam LocalDate from,@RequestParam LocalDate to,
            @RequestParam(required=false) String status,@RequestParam(required=false) Long areaId,
            @RequestParam(required=false) Boolean overdue,@RequestParam(defaultValue="1") int page,
            @RequestParam(defaultValue="20") int size) {
        me(who,session);
        if(to.isAfter(from.plusDays(30))) throw new Problem(422,"INVALID_WINDOW","最多查询 31 天");
        if(areaId!=null) catalog.requireArea(who.account(),areaId);
        return tasks.list(who.account(),"admin",page,size,from,to,status,areaId,overdue);
    }

    @GetMapping("/tasks/{id}")
    public Object detail(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id) {
        me(who,session);
        return tasks.detail(who.account(),"admin",id);
    }

    @ExceptionHandler(Problem.class)
    ResponseEntity<?> problem(Problem e) {
        return ResponseEntity.status(e.status).body(Map.of("message",e.getMessage(),"code",e.code));
    }

    @ExceptionHandler({org.springframework.beans.TypeMismatchException.class,
        org.springframework.web.bind.MissingServletRequestParameterException.class})
    ResponseEntity<?> invalid() {
        return problem(new Problem(422,"INVALID_INPUT","请检查查询参数"));
    }
}
