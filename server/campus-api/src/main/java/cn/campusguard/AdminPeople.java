package cn.campusguard;

import cn.campusguard.AdminAccounts.Identity;
import cn.campusguard.MobileApi.Problem;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(AdminSecurity.ROOT)
@Transactional(readOnly=true)
class AdminPeople {
    private final AdminApi admin;
    private final Bindings bindings;
    private final People people;
    private final PersonTransfers transfers;
    private final PointCatalog catalog;
    private final JdbcTemplate sql;

    AdminPeople(AdminApi admin,Bindings bindings,People people,PersonTransfers transfers,PointCatalog catalog,JdbcTemplate sql) {
        this.admin=admin;
        this.bindings=bindings;
        this.people=people;
        this.transfers=transfers;
        this.catalog=catalog;
        this.sql=sql;
    }

    private long actor(Identity who,HttpSession session,String action,boolean write) {
        rights(who,session,action,write);
        return who.account();
    }

    private List<String> rights(Identity who,HttpSession session,String action,boolean write) {
        if(write)catalog.lock(who.account());
        var rights=admin.me(who,session).permissions();
        if(!rights.contains("campus:people:read")||!rights.contains("campus:"+action))
            throw new Problem(403,"PERMISSION_REQUIRED","没有这项人员管理权限");
        return rights;
    }

    @GetMapping("/people")
    public Object list(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam(defaultValue="") String search,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size) {
        return people.list(actor(who,session,"people:read",false),search.strip(),page,size);
    }

    @PostMapping("/people")
    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object create(@AuthenticationPrincipal Identity who,HttpSession session,
                         @Valid @RequestBody People.Create input) throws Exception {
        return people.create(actor(who,session,"people:create",true),input);
    }

    record AreaLabel(String type,String label) {}
    record Profile(@JsonUnwrapped People.Person person,Map<String,AreaLabel> areaLabels) {}

    // Only use IDs from the authorized result. The parent may be outside the current scope.
    private Map<String,AreaLabel> labels(long user,List<String> ids) {
        if(ids.isEmpty())return Map.of();
        var args=new ArrayList<Object>();
        args.add(user);
        args.addAll(ids);
        var result=new LinkedHashMap<String,AreaLabel>();
        sql.query(PointCatalog.SCOPE+"""
            SELECT a.id,a.kind,CONCAT_WS(' / ',parent.name,a.name)
            FROM ci_area a JOIN managed own ON own.id=a.id
            LEFT JOIN managed allowed_parent ON allowed_parent.id=a.parent_id
            LEFT JOIN ci_area parent ON parent.id=allowed_parent.id
            WHERE a.id IN (
            """+String.join(",",Collections.nCopies(ids.size(),"?"))+")",
            rs->{result.put(rs.getString(1),new AreaLabel(rs.getString(2),rs.getString(3)));},args.toArray());
        return result;
    }

    @GetMapping("/people/{id}")
    public Object detail(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
            @RequestParam(defaultValue="false") boolean withAreas) {
        var permissions=rights(who,session,"people:read",false);
        long user=who.account();
        var person=people.grantDetail(user,id,permissions.contains("campus:people:grant")
            &&permissions.contains("campus:people:appoint"));
        if(!withAreas)return person;
        return new Profile(person,labels(user,person.grants().stream().map(People.Grant::areaId).distinct().toList()));
    }

    @PostMapping("/people/{id}/preview")
    public Object preview(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
                          @Valid @RequestBody People.Change input) throws Exception {
        var permissions=rights(who,session,"people:grant",false);
        return people.change(who.account(),id,input,false,permissions.contains("campus:people:appoint"));
    }

    @PostMapping("/people/{id}/grants")
    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object grants(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
                         @Valid @RequestBody People.Change input) throws Exception {
        var permissions=rights(who,session,"people:grant",true);
        return people.change(who.account(),id,input,true,permissions.contains("campus:people:appoint"));
    }

    @PostMapping("/people/{id}/disable-preview")
    public Object disablePreview(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
                                 @Valid @RequestBody PlanningInputs.Stop input) throws Exception {
        return people.disable(actor(who,session,"people:disable",false),id,input,false);
    }

    @PostMapping("/people/{id}/disable")
    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object disable(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
                          @Valid @RequestBody PlanningInputs.Stop input) throws Exception {
        return people.disable(actor(who,session,"people:disable",true),id,input,true);
    }

    @PostMapping("/people/{id}/transfer-preview")
    public Object previewTransfer(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
                                  @Valid @RequestBody PersonTransfers.Start input) throws Exception {
        return transfers.start(actor(who,session,"people:transfer",false),id,input,false);
    }

    @PostMapping("/people/{id}/transfers")
    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object transfer(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
                           @Valid @RequestBody PersonTransfers.Start input) throws Exception {
        return transfers.start(actor(who,session,"people:transfer",true),id,input,true);
    }

    @GetMapping("/transfers")
    public Object transfers(@AuthenticationPrincipal Identity who,HttpSession session,
                            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size) {
        return transfers.list(actor(who,session,"people:transfer",false),page,size);
    }

    @PostMapping("/transfers/{id}/decision")
    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    public Object decide(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
                         @Valid @RequestBody PersonTransfers.Decision input) throws Exception {
        return transfers.decide(actor(who,session,"people:transfer",true),id,input);
    }

    @GetMapping("/bindings")
    public Object queue(@AuthenticationPrincipal Identity who,HttpSession session,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size,
            @RequestParam(defaultValue="false") boolean withAreas) {
        long user=actor(who,session,"binding:review",false);
        if(page<1||size<1||size>100)throw new Problem(422,"INVALID_INPUT","请检查分页参数");
        String from=" FROM ci_binding b JOIN managed m ON m.id=b.organization_id ";
        String pending=" WHERE b.status='pending'";
        var items=sql.query(PointCatalog.SCOPE+"""
            SELECT b.id,b.version,b.organization_id,b.person_no,
              DATE_FORMAT(b.created_at,'%Y-%m-%dT%H:%i:%sZ'),u.id,u.version,u.display_name
            """+from+" LEFT JOIN ci_account u ON "+Bindings.MATCH+pending+" ORDER BY b.id LIMIT ? OFFSET ?",(rs,n)->{
            var row=new LinkedHashMap<String,Object>();
            row.put("id",rs.getString(1));
            row.put("version",rs.getInt(2));
            row.put("areaId",rs.getString(3));
            row.put("number",People.masked(rs.getString(4)));
            row.put("createdAt",rs.getString(5));
            if(rs.getString(6)!=null)
                row.put("candidate",new Bindings.Candidate(rs.getString(6),rs.getInt(7),rs.getString(8)));
            return row;
        },user,user,size,(page-1L)*size);
        var result=new LinkedHashMap<String,Object>();
        result.put("items",items);
        result.put("total",sql.queryForObject(PointCatalog.SCOPE+"SELECT COUNT(*)"+from+pending,Long.class,user));
        result.put("page",page);
        if(withAreas)result.put("areaLabels",labels(user,items.stream().map(row->(String)row.get("areaId")).distinct().toList()));
        return result;
    }

    record Decision(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Integer version,
        @NotNull @Pattern(regexp="approve|reject") String decision,@NotBlank @Size(max=500) String reason,
        @Pattern(regexp="[1-9][0-9]{0,18}") String candidateId,@PositiveOrZero Integer candidateVersion) {}

    @PostMapping("/bindings/{id}/review")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object review(@AuthenticationPrincipal Identity who,HttpSession session,@PathVariable long id,
                         @Valid @RequestBody Decision input) {
        long user=actor(who,session,"binding:review",true);
        if("approve".equals(input.decision())&&(input.candidateId()==null||input.candidateVersion()==null))
            throw new Problem(422,"INVALID_INPUT","请先核验匹配的校园档案");
        var review=new MobileApi.Review(input.requestId(),input.version(),input.decision(),input.reason());
        return bindings.reviewChecked(user,id,review,input.candidateId()+":"+input.candidateVersion());
    }
}
