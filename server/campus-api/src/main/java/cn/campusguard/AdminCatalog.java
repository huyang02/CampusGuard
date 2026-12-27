package cn.campusguard;

import cn.campusguard.AdminAccounts.Identity;
import cn.campusguard.MobileApi.Problem;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(AdminSecurity.ROOT)
@Transactional(readOnly=true)
class AdminCatalog {
    private final AdminApi admin;
    private final PointCatalog points;
    private final CatalogMaintenance catalog;
    private final Planning planning;

    AdminCatalog(AdminApi admin,PointCatalog points,CatalogMaintenance catalog,Planning planning){
        this.admin=admin;
        this.points=points;
        this.catalog=catalog;
        this.planning=planning;
    }

    private long require(Identity who,HttpSession session,boolean write,String... actions){
        if(write)points.lock(who.account());
        var rights=admin.me(who,session).permissions();
        if(!rights.contains("campus:point:read"))throw denied();
        for(String action:actions)if(!rights.contains("campus:"+action))throw denied();
        return who.account();
    }

    private Problem denied(){return new Problem(403,"PERMISSION_REQUIRED","没有此区域或点位操作权限");}

    @GetMapping("/catalog/areas")
    public Object areas(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="100") int size){
        long actor=require(who,session,false);
        return catalog.areas(actor,page,size);
    }

    @PostMapping("/areas")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object add(@AuthenticationPrincipal Identity who,HttpSession session,
            @Valid @RequestBody CatalogMaintenance.AddArea input){
        long actor=require(who,session,true,"area:edit");
        return catalog.add(actor,input);
    }

    @PostMapping("/areas/{id}/rename")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object renameArea(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody CatalogMaintenance.Rename input){
        long actor=require(who,session,true,"area:edit");
        return catalog.rename(actor,id,input,true);
    }

    @PostMapping("/points")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object create(@AuthenticationPrincipal Identity who,HttpSession session,
            @Valid @RequestBody PointCatalog.Create input){
        long actor=require(who,session,true,"point:edit","point:print");
        return catalog.create(actor,input);
    }

    @PostMapping("/points/{id}/rename")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object renamePoint(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody CatalogMaintenance.Rename input){
        long actor=require(who,session,true,"point:edit");
        return catalog.rename(actor,id,input,false);
    }

    @PostMapping("/points/{id}/location")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object locate(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody PlanningInputs.Location input){
        long actor=require(who,session,true,"point:edit");
        return planning.locate(actor,id,input);
    }

    @GetMapping("/points/{id}/impact")
    public Object impact(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id){
        long actor=require(who,session,false);
        return catalog.impact(actor,id);
    }

    @PostMapping("/points/{id}/disable")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object disable(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody PlanningInputs.Stop input){
        long actor=require(who,session,true,"point:edit");
        return catalog.toggle(actor,id,input,false);
    }

    @PostMapping("/points/{id}/enable")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object enable(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody PlanningInputs.Stop input){
        long actor=require(who,session,true,"point:edit");
        return catalog.toggle(actor,id,input,true);
    }

    @GetMapping("/points/{id}/label")
    public Object label(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @RequestParam long version){
        long actor=require(who,session,false,"point:print");
        return catalog.label(actor,id,version);
    }

    @PostMapping("/points/{id}/reissue")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object reissue(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody PointCatalog.Reissue input){
        long actor=require(who,session,true,"point:reissue","point:print");
        return points.reissue(actor,id,input);
    }
}
