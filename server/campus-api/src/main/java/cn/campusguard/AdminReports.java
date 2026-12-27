package cn.campusguard;

import cn.campusguard.AdminAccounts.Identity;
import cn.campusguard.MobileApi.Problem;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import java.io.IOException;
import java.util.List;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(AdminSecurity.ROOT+"/reports")
@Transactional(readOnly=true)
class AdminReports {
    private final AdminApi admin;
    private final ReportQueries queries;
    private final Reports reports;
    private final Photos photos;

    AdminReports(AdminApi admin,ReportQueries queries,Reports reports,Photos photos) {
        this.admin=admin;
        this.queries=queries;
        this.reports=reports;
        this.photos=photos;
    }

    private long require(Identity who,HttpSession session,String action) {
        var rights=admin.me(who,session).permissions();
        if(!rights.contains("campus:report:read")||!rights.contains("campus:report:"+action))
            throw new Problem(403,"PERMISSION_REQUIRED","没有此上报操作权限");
        return who.account();
    }

    @GetMapping
    public Object list(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam(required=false) String status,@RequestParam(required=false) Long id,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size) {
        return queries.managedList(require(who,session,"read"),status,id,page,size);
    }

    @GetMapping("/{id}")
    public Object detail(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id) {
        return queries.managedReport(require(who,session,"read"),id);
    }

    @GetMapping("/{id}/candidates")
    public Object candidates(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size) {
        long actor=require(who,session,"decide");
        var row=queries.managedReport(actor,id);
        if(!"pending".equals(row.get("status")))
            throw new Problem(409,"VERSION_CONFLICT","上报已处理，请刷新进度");
        return queries.candidates(actor,Long.parseLong(row.get("pointId").toString()),row.get("category").toString(),page,size);
    }

    @GetMapping("/{id}/files/{fileId}")
    public ResponseEntity<byte[]> evidence(@AuthenticationPrincipal Identity who,HttpSession session,
            @PathVariable long id,@PathVariable long fileId) throws IOException {
        long actor=require(who,session,"evidence");
        var row=queries.managedReport(actor,id);
        if(!((List<?>)row.get("fileIds")).contains(Long.toString(fileId)))throw photos.missing();
        return AdminEvidence.read(photos,actor,fileId);
    }

    @PostMapping("/{id}/accept")
    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object accept(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Reports.Accept body) throws Exception {
        return reports.accept(require(who,session,"decide"),id,body);
    }

    @PostMapping("/{id}/link")
    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object link(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Reports.Link body) throws Exception {
        return reports.link(require(who,session,"decide"),id,body);
    }

    @PostMapping("/{id}/reject")
    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object reject(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @Valid @RequestBody Reports.Decision body) throws Exception {
        return reports.resolve(require(who,session,"decide"),id,"reject",body);
    }
}
