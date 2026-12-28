package cn.campusguard;

import cn.campusguard.AdminAccounts.Identity;
import cn.campusguard.MobileApi.Problem;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;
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

    private final Statistics statistics;

    AdminApi(AdminAccounts accounts,PointCatalog catalog,TaskQueries tasks,Statistics statistics) {
        this.accounts=accounts;
        this.catalog=catalog;
        this.tasks=tasks;
        this.statistics=statistics;
    }

    @GetMapping("/csrf")
    public Object csrf(CsrfToken token) {
        return Map.of("token",token.getToken());
    }

    @GetMapping("/me")
    public AdminAccounts.Profile me(@AuthenticationPrincipal Identity who,HttpSession session) {
        var profile=accounts.profile(who);
        if(profile==null) {
            try {
                session.invalidate();
            } catch (IllegalStateException alreadyInvalidated) {
                // A parallel request for the same revoked session may have invalidated it first.
                throw new Problem(401,"SESSION_REQUIRED","管理会话已失效，请重新登录");
            }
            throw new Problem(401,"SESSION_REQUIRED","管理权限已变化，请重新登录");
        }
        return profile;
    }

    void require(Identity who,HttpSession session,String permission) {
        if(!me(who,session).permissions().contains("campus:"+permission))
            throw new Problem(403,"PERMISSION_REQUIRED","当前账号没有此操作权限");
    }

    @GetMapping("/areas")
    public Object areas(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="100") int size) {
        me(who,session);
        return catalog.areas(who.account(),null,page,size);
    }

    @GetMapping("/statistics/overview")
    public Object overview(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam long areaId,@RequestParam LocalDate from,@RequestParam LocalDate to,
            @RequestParam(required=false) Instant asOf) {
        require(who,session,"statistics:read");
        return statistics.overview(who.account(),areaId,from,to,asOf);
    }

    @PostMapping("/statistics/export")
    public ResponseEntity<byte[]> export(@AuthenticationPrincipal Identity who,HttpSession session,
            @Valid @RequestBody Statistics.Export input) throws java.io.IOException {
        var rights=me(who,session).permissions();
        if(!rights.contains("campus:statistics:read")||!rights.contains("campus:statistics:export"))
            throw new Problem(403,"PERMISSION_REQUIRED","没有统计汇总导出权限");
        byte[] file=statistics.export(who.account(),input);
        String name="campusguard-"+input.areaId()+"-"+input.from()+"-"+input.to()+".xlsx";
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .header("Content-Disposition","attachment; filename=\""+name+"\"")
            .contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
            .body(file);
    }

    @GetMapping("/statistics/details")
    public Object breakdown(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam long areaId,@RequestParam LocalDate from,@RequestParam LocalDate to,
            @RequestParam Instant asOf,@RequestParam String metric,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size) {
        require(who,session,"statistics:read");
        return statistics.details(who.account(),areaId,from,to,asOf,metric,page,size);
    }

    @GetMapping("/tasks")
    public Object list(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam LocalDate from,@RequestParam LocalDate to,
            @RequestParam(required=false) String status,@RequestParam(required=false) Long areaId,
            @RequestParam(required=false) Boolean overdue,@RequestParam(defaultValue="1") int page,
            @RequestParam(defaultValue="20") int size,@RequestParam(defaultValue="false") boolean withAssignees) {
        require(who,session,"task:read");
        if(to.isAfter(from.plusDays(30))) throw new Problem(422,"INVALID_WINDOW","最多查询 31 天");
        if(areaId!=null) catalog.requireArea(who.account(),areaId);
        return tasks.list(who.account(),"admin",page,size,from,to,status,areaId,overdue,withAssignees);
    }

    @GetMapping("/tasks/{id}")
    public Object detail(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id) {
        require(who,session,"task:read");
        return tasks.detail(who.account(),"admin",id);
    }
}
