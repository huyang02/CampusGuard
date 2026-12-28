package cn.campusguard;

import cn.campusguard.AdminAccounts.Identity;
import cn.campusguard.MobileApi.Problem;
import cn.campusguard.PlanningInputs.*;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(AdminSecurity.ROOT)
@Transactional(readOnly=true)
class AdminStandards {
    private final AdminApi admin;
    private final Planning planning;
    private final PlanQueries queries;
    private final PointCatalog catalog;

    AdminStandards(AdminApi admin,Planning planning,PlanQueries queries,PointCatalog catalog){
        this.admin=admin;
        this.planning=planning;
        this.queries=queries;
        this.catalog=catalog;
    }

    private long require(Identity who,HttpSession session,String action){
        if(action!=null)catalog.lock(who.account());
        var rights=admin.me(who,session).permissions();
        if(!rights.contains("campus:standard:read")||action!=null&&!rights.contains("campus:"+action))
            throw new Problem(403,"PERMISSION_REQUIRED","没有此标准或路线操作权限");
        return who.account();
    }

    @PostMapping("/templates")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object createTemplate(@AuthenticationPrincipal Identity who,HttpSession session,
            @Valid @RequestBody Template input){
        long user=require(who,session,"standard:publish");
        return planning.template(user,input);
    }

    @PostMapping("/templates/{id}/versions")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object publishTemplate(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Revision input){
        long user=require(who,session,"standard:publish");
        return planning.revision(user,id,input);
    }

    @PostMapping("/routes")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object createRoute(@AuthenticationPrincipal Identity who,HttpSession session,
            @Valid @RequestBody Route input){
        long user=require(who,session,"route:publish");
        return planning.route(user,null,input);
    }

    @PostMapping("/routes/{id}/versions")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object reviseRoute(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Route input){
        long user=require(who,session,"route:publish");
        return planning.route(user,id,input);
    }

    @PostMapping("/routes/{id}/retire")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object retireRoute(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Stop input){
        long user=require(who,session,"route:retire");
        return planning.retireRoute(user,id,input);
    }

    @GetMapping("/templates/{id}/versions")
    public Object templateVersions(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="100") int size){
        long user=require(who,session,null);
        return queries.versions(user,id,page,size);
    }

    @GetMapping("/routes/{id}/versions")
    public Object routeVersions(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @RequestParam(defaultValue="false") boolean withLabels,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="100") int size){
        long user=require(who,session,null);
        return queries.routeVersions(user,id,page,size,withLabels);
    }

    @GetMapping("/template-versions")
    public Object templateIndex(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="100") int size){
        long user=require(who,session,null);
        return queries.templateIndex(user,page,size);
    }
}
