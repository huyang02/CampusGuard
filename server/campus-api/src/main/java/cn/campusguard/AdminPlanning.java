package cn.campusguard;

import cn.campusguard.AdminAccounts.Identity;
import cn.campusguard.MobileApi.Problem;
import cn.campusguard.PlanningInputs.*;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import java.time.LocalDate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(AdminSecurity.ROOT)
@Transactional(readOnly=true)
class AdminPlanning {
    private final AdminApi admin;
    private final Planning planning;
    private final PlanQueries queries;
    private final PointCatalog catalog;

    AdminPlanning(AdminApi admin,Planning planning,PlanQueries queries,PointCatalog catalog) {
        this.admin=admin;
        this.planning=planning;
        this.queries=queries;
        this.catalog=catalog;
    }

    private long require(Identity who,HttpSession session,String action) {
        if(!"plan:read".equals(action)) catalog.lock(who.account());
        var rights=admin.me(who,session).permissions();
        if(!rights.contains("campus:task:read")||!rights.contains("campus:"+action) ||
                (action.startsWith("plan:")&&!rights.contains("campus:plan:read")))
            throw new Problem(403,"PERMISSION_REQUIRED","当前账号没有此排班权限");
        return who.account();
    }

    private long reference(Identity who,HttpSession session,boolean point){
        var rights=admin.me(who,session).permissions();
        if(rights.contains("campus:standard:read")||
            point&&rights.contains("campus:point:read")||
            rights.contains("campus:task:read")&&rights.contains("campus:plan:read"))return who.account();
        throw new Problem(403,"PERMISSION_REQUIRED","没有此资源的查看权限");
    }

    @GetMapping("/assignees")
    public Object assignees(@AuthenticationPrincipal Identity who,HttpSession session,@RequestParam long areaId,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="100") int size) {
        return planning.assignees(require(who,session,"plan:read"),areaId,"inspector",page,size);
    }

    @GetMapping("/routes")
    public Object routes(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="100") int size) {
        return planning.routes(reference(who,session,false),null,page,size);
    }

    @GetMapping("/routes/{id}")
    public Object route(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @RequestParam(required=false) Integer version) {
        return planning.routeDetail(reference(who,session,false),id,version);
    }

    @GetMapping("/points")
    public Object points(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam(required=false) Long areaId,@RequestParam(required=false) Boolean enabled,
            @RequestParam(defaultValue="") String search,@RequestParam(required=false) Long firstId,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="100") int size) {
        return catalog.webPoints(reference(who,session,true),areaId,enabled,search.strip(),firstId,page,size);
    }

    @GetMapping("/templates")
    public Object templates(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="100") int size) {
        return queries.list(reference(who,session,false),null,page,size,false);
    }

    @GetMapping("/plans")
    public Object plans(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam(required=false) Long areaId,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size) {
        return queries.list(require(who,session,"plan:read"),areaId,page,size,true);
    }

    @GetMapping("/plans/{id}")
    public Object detail(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @RequestParam(defaultValue="false") boolean withLabels) {
        long actor=require(who,session,"plan:read");
        return withLabels?queries.labeledDetail(actor,id):queries.detail(actor,id);
    }

    @GetMapping("/plans/{id}/overlaps")
    public Object overlaps(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @RequestParam LocalDate from,@RequestParam LocalDate to) {
        return queries.overlaps(require(who,session,"plan:read"),id,from,to);
    }

    @PostMapping("/plans")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object create(@AuthenticationPrincipal Identity who,HttpSession session,@Valid @RequestBody Plan input) {
        return planning.plan(require(who,session,"plan:create"),input);
    }

    @PostMapping("/plans/{id}/draft")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object editDraft(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @RequestParam long version,@Valid @RequestBody Plan input) {
        return planning.editDraft(require(who,session,"plan:create"),id,version,input);
    }

    @PostMapping("/plans/{id}/resume")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object resume(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Stop input) {
        return planning.resume(require(who,session,"plan:publish"),id,input);
    }

    @PostMapping("/plans/{id}/publish")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object publish(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Publish input) {
        return planning.publish(require(who,session,"plan:publish"),id,input);
    }

    @PostMapping("/plans/{id}/pause")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object pause(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Stop input) {
        return planning.pause(require(who,session,"plan:pause"),id,input);
    }

    @PostMapping("/tasks/{id}/cancel")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object cancel(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Stop input) {
        return planning.cancel(require(who,session,"task:cancel"),id,input);
    }
}
