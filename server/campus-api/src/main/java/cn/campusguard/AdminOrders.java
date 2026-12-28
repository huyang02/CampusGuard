package cn.campusguard;

import cn.campusguard.AdminAccounts.Identity;
import cn.campusguard.MobileApi.Problem;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import java.io.IOException;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(AdminSecurity.ROOT)
@Transactional(readOnly=true)
class AdminOrders {
    private final AdminApi admin;
    private final ReportQueries queries;
    private final Orders orders;
    private final Planning planning;
    private final Photos photos;

    AdminOrders(AdminApi admin,ReportQueries queries,Orders orders,Planning planning,Photos photos) {
        this.admin=admin;
        this.queries=queries;
        this.orders=orders;
        this.planning=planning;
        this.photos=photos;
    }

    private List<String> require(Identity who,HttpSession session,String action) {
        var rights=admin.me(who,session).permissions();
        if(!rights.contains("campus:order:read")||!rights.contains("campus:order:"+action))
            throw new Problem(403,"PERMISSION_REQUIRED","没有此工单操作权限");
        return rights;
    }

    private static void actions(Map<String,Object> row,List<String> rights) {
        var allowed=((List<?>)row.get("actions")).stream()
            .filter(a->"review".equals(a)?canReview(rights):
                List.of("assign","transfer","merge","void").contains(a)&&rights.contains("campus:order:"+a)).toList();
        row.put("actions",allowed);
    }

    private static boolean canReview(List<String> rights) {
        return rights.contains("campus:order:review")&&rights.contains("campus:order:evidence");
    }

    @PostMapping("/rounds/{id}/review")
    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object review(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Orders.Review body) throws Exception {
        if(!canReview(require(who,session,"read")))
            throw new Problem(403,"PERMISSION_REQUIRED","无权复查该轮整改");
        return orders.reviewRound(who.account(),id,body);
    }

    @GetMapping("/orders")
    public Object list(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam(required=false) String status,@RequestParam(required=false) Boolean overdue,
            @RequestParam(required=false) String keyword,@RequestParam(required=false) LocalDate from,
            @RequestParam(required=false) LocalDate to,@RequestParam(defaultValue="1") int page,
            @RequestParam(defaultValue="20") int size) {
        var rights=require(who,session,"read");
        return queries.orders(who.account(),"managed",null,null,status,false,overdue,keyword,from,to,page,size,
            row->actions(row,rights));
    }

    @GetMapping("/orders/{id}")
    public Object detail(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id) {
        var rights=require(who,session,"read");
        var row=queries.managedOrder(who.account(),id);
        actions(row,rights);
        return row;
    }

    @GetMapping("/orders/{id}/merge-targets")
    public Object targets(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size) {
        require(who,session,"merge");
        var row=queries.managedSummary(who.account(),id);
        if(!"unassigned".equals(row.get("status")))
            throw new Problem(409,"VERSION_CONFLICT","只可合并待派单工单");
        return queries.candidates(who.account(),Long.parseLong(row.get("pointId").toString()),
            row.get("category").toString(),page,size,id);
    }

    @PostMapping("/orders/{id}/merge")
    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object merge(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Orders.Merge body) throws Exception {
        require(who,session,"merge");
        return orders.merge(who.account(),id,body);
    }

    @PostMapping("/orders/{id}/void")
    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object voidOrder(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Orders.VoidOrder body) throws Exception {
        require(who,session,"void");
        return orders.voidOrder(who.account(),id,body);
    }

    @GetMapping("/orders/{id}/workers")
    public Object workers(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="100") int size) {
        var rights=require(who,session,"read");
        var row=queries.managedSummary(who.account(),id);
        String action=switch(row.get("status").toString()) {
            case "unassigned" -> "assign";
            case "assigned" -> "transfer";
            default -> throw new Problem(409,"VERSION_CONFLICT","当前阶段不能派单或转派");
        };
        if(!rights.contains("campus:order:"+action))
            throw new Problem(403,"PERMISSION_REQUIRED","无权选择整改员");
        return planning.assignees(who.account(),Long.valueOf(row.get("areaId").toString()),"worker",page,size);
    }

    @GetMapping("/orders/{id}/files/{fileId}")
    public ResponseEntity<byte[]> evidence(@AuthenticationPrincipal Identity who,HttpSession session,
            @PathVariable long id,@PathVariable long fileId) throws IOException {
        require(who,session,"evidence");
        if(!queries.managedPhoto(who.account(),id,fileId))throw photos.missing();
        return AdminEvidence.orderPhoto(photos,who.account(),fileId);
    }

    @PostMapping("/orders/{id}/assign")
    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object assign(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Orders.Assign body) throws Exception {
        require(who,session,"assign");
        return orders.assign(who.account(),id,body);
    }

    @PostMapping("/orders/{id}/transfer")
    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object transfer(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Orders.Transfer body) throws Exception {
        require(who,session,"transfer");
        return orders.transfer(who.account(),id,body);
    }
}
