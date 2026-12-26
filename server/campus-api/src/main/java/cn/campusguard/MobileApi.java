package cn.campusguard;

import com.fasterxml.jackson.databind.*;
import com.ruoyi.common.core.redis.RedisCache;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.net.*;
import java.net.http.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.util.UriComponentsBuilder;
import cn.campusguard.CampusMapper.Filter;

@RestController
@RequestMapping("/api/v1")
public class MobileApi {
    private final CampusMapper db;
    private final RedisCache sessions;
    private final ObjectMapper json;
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build();
    @Value("${campus.wechat.appid:}") private String appId;
    @Value("${campus.wechat.secret:}") private String secret;
    @Value("${campus.integration-port:0}") private int testPort;

    private final Bindings bindings;
    private final PointCatalog catalog;
    private final Planning planning;
    private final PlanQueries queries;
    private final Orders orders;
    private final Reports reports;
    private final ReportQueries reportQueries;
    private final Photos photos;
    private final Inspections inspections;
    private final PointChanges changes;
    private final Verification verification;
    private final Notices notices;
    private final Statistics statistics;
    private final StudentAccounts students;
    private final LoginSessions logins;
    @Value("${campus.support-file:${user.home}/.campusguard/support.json}") private String supportFile;
    private final Subscriptions subscriptions;
    public MobileApi(Subscriptions subscriptions,LoginSessions logins,StudentAccounts students,Statistics statistics,Notices notices,Orders orders,Reports reports,ReportQueries reportQueries,PointChanges changes, Inspections inspections, Photos photos, Verification verification, PlanQueries queries, Planning planning, PointCatalog catalog, Bindings bindings, CampusMapper db, RedisCache sessions, ObjectMapper json) {
        this.subscriptions=subscriptions;
        this.students=students;
        this.logins=logins;
        this.statistics=statistics;
        this.notices=notices;
        this.orders=orders;
        this.reports=reports;
        this.reportQueries=reportQueries;
        this.photos=photos;
        this.inspections=inspections;
        this.changes=changes;
        this.verification=verification;
        this.queries=queries;
        this.planning=planning;
        this.catalog=catalog;
        this.bindings=bindings;
        this.db=db;
        this.sessions=sessions;
        this.json=json;
    }

    record Login(@NotBlank @Size(max=80) String requestId, @NotBlank @Size(max=512) String code, @Size(max=16) String platform) {}
    static class Problem extends RuntimeException {
        final int status;
        final String code;
        Problem(int status,String code,String message) {
            super(message);
            this.status=status;
            this.code=code;
        }
    }

    @ExceptionHandler(Problem.class)
    ResponseEntity<?> error(Problem e) {
        if(e instanceof LoginSessions.Conflict c)
            return ResponseEntity.status(409).body(Map.of("code",e.code,"message",e.getMessage(),"challenge",c.challenge));
        return ResponseEntity.status(e.status).body(Map.of("code",e.code,"message",e.getMessage()));
    }

    @ExceptionHandler({NumberFormatException.class,org.springframework.validation.BindException.class,
        org.springframework.http.converter.HttpMessageNotReadableException.class,
        org.springframework.web.bind.MissingServletRequestParameterException.class,org.springframework.beans.TypeMismatchException.class})
    ResponseEntity<?> invalid() {
        return error(new Problem(422,"INVALID_INPUT","请检查请求参数"));
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<?> unavailable(Exception e) {
        // Network exceptions may include a URL containing the application secret.
        org.slf4j.LoggerFactory.getLogger(getClass()).warn("Mobile API failure: {}", e.getClass().getName());
        return error(new Problem(503,"SERVICE_UNAVAILABLE","服务暂不可用，请稍后重试"));
    }

    private Problem denied() { return new Problem(403,"OUT_OF_SCOPE","当前身份无权查看该资源"); }
    private Problem expired() { return new Problem(401,"SESSION_REQUIRED","请重新登录"); }

    private String openId(String code) throws Exception {
        boolean fixture=testPort>0 && appId.isBlank() && secret.isBlank();
        if (!fixture && (appId.isBlank() || secret.isBlank()))
            throw new Problem(503,"WECHAT_UNCONFIGURED","尚未配置微信登录");
        String url=fixture ? "http://127.0.0.1:"+testPort+"/session" : "https://api.weixin.qq.com/sns/jscode2session";
        URI uri=UriComponentsBuilder.fromUriString(url)
            .queryParam("appid","{a}").queryParam("secret","{s}").queryParam("js_code","{c}")
            .queryParam("grant_type","authorization_code").encode().buildAndExpand(appId,secret,code).toUri();
        var response=client.send(HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(6)).GET().build(),
            HttpResponse.BodyHandlers.ofString());
        if (response.statusCode()!=200) throw new IllegalStateException();
        var body=json.readTree(response.body());
        String openid=body.path("openid").asText("");
        if (openid.isBlank()) throw expired();
        return openid;
    }

    @PostMapping("/sessions/wechat")
    public Object login(@Valid @RequestBody Login login) throws Exception {
        long id=bindings.resolve(openId(login.code()));
        return logins.begin(id,"wechat",null,login.platform(),this::profile);
    }

    record StudentLogin(@NotBlank @Pattern(regexp="[0-9]{4,32}") String personNo,
                        @NotBlank @Size(max=128) String password, @Size(max=16) String platform) {}
    record ChangePassword(@NotBlank @Size(max=128) String currentPassword,
                          @NotBlank @Size(min=15,max=128) String newPassword) {}

    // The HTTPS development gateway connects over loopback. Never accept passwords on the LAN listener.
    private boolean secure(HttpServletRequest request) {
        return request.isSecure() || "127.0.0.1".equals(request.getRemoteAddr()) || "0:0:0:0:0:0:0:1".equals(request.getRemoteAddr());
    }
    private void requirePrivateTransport(HttpServletRequest request) {
        if(!secure(request))
            throw new Problem(403,"HTTPS_REQUIRED","请使用 HTTPS 或本机模拟器登录");
    }

    @PostMapping("/sessions/student")
    public Object loginStudent(@Valid @RequestBody StudentLogin input,HttpServletRequest request) {
        requirePrivateTransport(request);
        var account=students.authenticate(input);
        return logins.begin(account.id(),account.session(),account.initial(),input.platform(),this::profile);
    }

    record ResetTarget(@NotBlank @Pattern(regexp="[0-9]{4,32}") String personNo) {}
    record Recovery(@NotBlank @Pattern(regexp="[0-9]{4,32}") String personNo,
                    @NotBlank @Pattern(regexp="[0-9]{10}") String code,
                    @NotBlank @Size(min=15,max=128) String newPassword) {}

    @PostMapping("/accounts/reset-code")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object issueReset(@RequestHeader(value="Authorization",required=false) String header,
                             @Valid @RequestBody ResetTarget target,HttpServletRequest request){
        requirePrivateTransport(request);
        var actor=session(header);
        if(!"wechat".equals(actor.identity())||!db.campusAdmin(actor.user()))throw denied();
        return students.issue(actor.user(),target.personNo());
    }

    @PostMapping("/sessions/recover")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object recover(@Valid @RequestBody Recovery input,HttpServletRequest request){
        requirePrivateTransport(request);
        students.recover(input);
        return Map.of("changed",true);
    }

    @PostMapping("/me/password")
    public Object changePassword(@RequestHeader(value="Authorization",required=false) String header,
                                 @Valid @RequestBody ChangePassword input,HttpServletRequest request) {
        requirePrivateTransport(request);
        return logins.password(header,input,this::profile);
    }

    record Confirmation(@NotBlank @Pattern(regexp="[a-f0-9-]{36}") String challenge) {}

    record Resume(@NotBlank @Pattern(regexp="[a-f0-9-]{36}") String ticket) {}

    @PostMapping("/sessions/resume")
    public Object resume(@Valid @RequestBody Resume body,HttpServletRequest request){
        requirePrivateTransport(request);
        return logins.resume(body.ticket(),this::profile);
    }

    @PostMapping("/sessions/confirm")
    public Object confirm(@Valid @RequestBody Confirmation body,HttpServletRequest request){
        return logins.confirm(body.challenge(),secure(request),this::profile);
    }

    @PostMapping("/sessions/cancel")
    public Object cancelLogin(@Valid @RequestBody Confirmation body){
        logins.cancel(body.challenge());
        return Map.of("cancelled",true);
    }

    @PostMapping("/sessions/logout")
    public Map<String,Boolean> logout(@RequestHeader(value="Authorization",required=false) String header) {
        logins.logout(header);
        return Map.of("signedOut",true);
    }

    @PostMapping("/sessions/revoke-others")
    public Object revoke(@RequestHeader(value="Authorization",required=false) String header){
        logins.revokeOthers(header);
        return Map.of("revoked",true);
    }

    private LoginSessions.Session session(String header){
        var current=logins.current(header);
        if("wechat".equals(current.identity()) && db.profile(current.user())==null)throw expired();
        return current;
    }

    @GetMapping("/sessions/status")
    public Object status(@RequestHeader(value="Authorization",required=false) String header){
        return logins.status(session(header));
    }

    @GetMapping("/subscriptions")
    public Object subscriptions(@RequestHeader(value="Authorization",required=false) String header,
                                @RequestParam(name="role",defaultValue="all") String role){
        return subscriptions.options(session(header),role);
    }

    @PostMapping("/subscriptions")
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public Object chooseSubscription(@RequestHeader(value="Authorization",required=false) String header,
                                     @RequestParam(name="role",defaultValue="all") String role,
                                     @Valid @RequestBody Subscriptions.Choice choice){
        return subscriptions.choose(session(header),role,choice);
    }

    @GetMapping("/subscriptions/{id}")
    public Object reminder(@RequestHeader(value="Authorization",required=false) String header,@PathVariable("id") long id){
        return subscriptions.target(session(header),id);
    }

    @GetMapping("/me/security")
    public Object security(@RequestHeader(value="Authorization",required=false) String header){
        return logins.history(session(header));
    }

    private long user(String header) {
        return session(header).user();
    }

    private Map<String,Object> profile(long id) {
        var result=db.profile(id);
        if(result==null) throw denied();
        boolean approved="approved".equals(result.get("binding"));
        result.put("grants",approved?db.grants(id):List.of());
        if(approved){
            if(db.campusAdmin(id))result.put("campusAdmin",true);
            result.put("unreadCount",notices.unread(id));
            result.put("overview",reportQueries.overview(id));
        }
        return result;
    }

    @GetMapping("/me")
    public Object me(@RequestHeader(value="Authorization",required=false) String header,
                     @RequestParam(name="includeSupport",defaultValue="false") boolean includeSupport) {
        var result=profile(user(header));
        if(includeSupport && "approved".equals(result.get("binding")))
            result.put("support",SupportGuide.load(json,supportFile));
        return result;
    }

    private long recipient(String header){
        long id=user(header);
        if(!"approved".equals(db.profile(id).get("binding")))throw denied();
        return id;
    }

    @GetMapping("/statistics/overview")
    public Object statistics(@RequestHeader(value="Authorization",required=false) String header,
        @RequestParam long areaId,@RequestParam LocalDate from,@RequestParam LocalDate to,
        @RequestParam(required=false) Instant asOf){
        return statistics.overview(administrator(header),areaId,from,to,asOf);
    }

    @GetMapping("/statistics/details")
    public Object statisticRows(@RequestHeader(value="Authorization",required=false) String header,
        @RequestParam long areaId,@RequestParam LocalDate from,@RequestParam LocalDate to,
        @RequestParam Instant asOf,@RequestParam String metric,
        @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size){
        return statistics.details(administrator(header),areaId,from,to,asOf,metric,page,size);
    }

    @GetMapping("/notices")
    public Object notices(@RequestHeader(value="Authorization",required=false) String header,
                          @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size,
                          @RequestParam(required=false) Boolean unread,@RequestParam(required=false) String keyword,
                          @RequestParam(required=false) String type,@RequestParam(required=false) LocalDate from,
                          @RequestParam(required=false) LocalDate to){
        return notices.list(recipient(header),page,size,unread,keyword,type,from,to);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/notices/read")
    public Object markRead(@RequestHeader(value="Authorization",required=false) String header,
                           @Valid @RequestBody Notices.Mark input) throws Exception {
        return notices.mark(recipient(header),input);
    }

    record Application(@NotBlank @Size(max=80) String requestId,
        @NotNull @Pattern(regexp="[1-9][0-9]{0,18}") String organizationId,
        @NotBlank @Size(max=64) String personNo) {}
    record Review(@NotBlank @Size(max=80) String requestId,@NotNull @PositiveOrZero Integer version,
        @NotNull @Pattern(regexp="approve|reject") String decision,@NotBlank @Size(max=500) String reason) {}

    @GetMapping("/bindings/organizations")
    public Object organizations(@RequestHeader(value="Authorization",required=false) String header) {
        user(header);
        return bindings.organizations();
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/bindings")
    public Object apply(@RequestHeader(value="Authorization",required=false) String header,
                         @Valid @RequestBody Application input) {
        return bindings.apply(user(header),input);
    }

    @GetMapping("/bindings")
    public Object queue(@RequestHeader(value="Authorization",required=false) String header,
                         @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size) {
        long admin=user(header);
        role(admin,"managed");
        return bindings.queue(admin,page,size);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/bindings/{id}/review")
    public Object review(@RequestHeader(value="Authorization",required=false) String header,
                          @PathVariable long id,@Valid @RequestBody Review input) {
        long admin=user(header);
        role(admin,"managed");
        return bindings.review(admin,id,input);
    }

    @GetMapping("/templates")
    public Object templates(@RequestHeader(value="Authorization",required=false) String header,
        @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size,
        @RequestParam(required=false) Long areaId) {
        return queries.list(administrator(header),areaId,page,size,false);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/points/{id}/location")
    public Object locate(@RequestHeader(value="Authorization",required=false) String header,
        @PathVariable long id,@Valid @RequestBody PlanningInputs.Location input) {
        return planning.locate(administrator(header),id,input);
    }

    @GetMapping("/routes")
    public Object routes(@RequestHeader(value="Authorization",required=false) String header,
        @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size,
        @RequestParam(required=false) Long areaId) {
        return planning.routes(administrator(header),areaId,page,size);
    }

    @GetMapping("/routes/{id}")
    public Object routeDetail(@RequestHeader(value="Authorization",required=false) String header,
        @PathVariable long id,@RequestParam(required=false) Integer version) {
        return planning.routeDetail(administrator(header),id,version);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/routes")
    public Object createRoute(@RequestHeader(value="Authorization",required=false) String header,
        @Valid @RequestBody PlanningInputs.Route input) {
        return planning.route(administrator(header),null,input);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/routes/{id}/versions")
    public Object reviseRoute(@RequestHeader(value="Authorization",required=false) String header,
        @PathVariable long id,@Valid @RequestBody PlanningInputs.Route input) {
        return planning.route(administrator(header),id,input);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/routes/{id}/retire")
    public Object retireRoute(@RequestHeader(value="Authorization",required=false) String header,
        @PathVariable long id,@Valid @RequestBody PlanningInputs.Stop input) {
        return planning.retireRoute(administrator(header),id,input);
    }

    @GetMapping("/plans")
    public Object plans(@RequestHeader(value="Authorization",required=false) String header,
        @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size,
        @RequestParam(required=false) Long areaId) {
        return queries.list(administrator(header),areaId,page,size,true);
    }

    @GetMapping("/templates/{id}/versions")
    public Object versions(@RequestHeader(value="Authorization",required=false) String header,
        @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size,
        @PathVariable long id) {
        return queries.versions(administrator(header),id,page,size);
    }

    @GetMapping("/plans/{id}")
    public Object planDetail(@RequestHeader(value="Authorization",required=false) String header,
        @PathVariable long id) {
        return queries.detail(administrator(header),id);
    }

    @GetMapping("/assignees")
    public Object assignees(@RequestHeader(value="Authorization",required=false) String header,
        @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size,
        @RequestParam(required=false) Long areaId,@RequestParam(required=false) String role) {
        return planning.assignees(administrator(header),areaId,role,page,size);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/templates")
    public Object template(@RequestHeader(value="Authorization",required=false) String header,
        @Valid @RequestBody PlanningInputs.Template input) {
        return planning.template(administrator(header),input);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/templates/{id}/versions")
    public Object revision(@RequestHeader(value="Authorization",required=false) String header,
        @PathVariable long id, @Valid @RequestBody PlanningInputs.Revision input) {
        return planning.revision(administrator(header),id,input);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/plans")
    public Object plan(@RequestHeader(value="Authorization",required=false) String header,
        @Valid @RequestBody PlanningInputs.Plan input) {
        return planning.plan(administrator(header),input);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/plans/{id}/publish")
    public Object publish(@RequestHeader(value="Authorization",required=false) String header,
        @PathVariable long id, @Valid @RequestBody PlanningInputs.Publish input) {
        return planning.publish(administrator(header),id,input);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/plans/{id}/pause")
    public Object pause(@RequestHeader(value="Authorization",required=false) String header,
        @PathVariable long id, @Valid @RequestBody PlanningInputs.Stop input) {
        return planning.pause(administrator(header),id,input);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/tasks/{id}/cancel")
    public Object cancel(@RequestHeader(value="Authorization",required=false) String header,
        @PathVariable long id, @Valid @RequestBody PlanningInputs.Stop input) {
        return planning.cancel(administrator(header),id,input);
    }

    record Scan(@NotBlank @Size(max=80) String requestId, @NotNull @PositiveOrZero Long version,
                @NotBlank @Size(max=512) String qrContent,
                @Min(1) @Max(100000) Integer accuracy,@Min(0) @Max(20100000) Integer distance) {}

    @GetMapping("/inspections/{id}")
    public Object inspection(@RequestHeader(value="Authorization",required=false) String header,
                             @PathVariable long id) throws Exception {
        return inspections.detail(user(header),id);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/task-points/{id}/block")
    public Object block(@RequestHeader(value="Authorization",required=false) String header,
                        @PathVariable long id,@Valid @RequestBody PointChanges.Block body) throws Exception {
        long inspector=user(header);
        role(inspector,"mine");
        return changes.block(inspector,id,body);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/task-points/{id}/{action:makeup|transfer}")
    public Object reassign(@RequestHeader(value="Authorization",required=false) String header,
                           @PathVariable long id,@PathVariable String action,
                           @Valid @RequestBody PointChanges.Assign body) throws Exception {
        return changes.assign(administrator(header),id,action,body);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/task-points/{id}/submit")
    public Object submit(@RequestHeader(value="Authorization",required=false) String header,
                         @PathVariable long id, @Valid @RequestBody Inspections.Submission body) throws Exception {
        long inspector=user(header);
        role(inspector,"mine");
        return inspections.submit(inspector,id,body);
    }

    @Value("${campus.public-origin:http://127.0.0.1:${server.port}}")
    private String publicOrigin;
    @Value("${campus.preview-address:}")
    private String previewAddress;
    @Value("${campus.preview-seconds:120}")
    private int previewSeconds;

    @GetMapping("/attachments/{id}")
    public ResponseEntity<?> preview(@RequestHeader(value="Authorization",required=false) String header,
                                     @PathVariable long id, jakarta.servlet.http.HttpServletRequest request) {
        long actor=user(header);
        photos.readable(actor,id);
        String origin=previewAddress.equals(request.getLocalAddr())
            ? "http://"+previewAddress+":"+request.getLocalPort() : publicOrigin;
        String ticket=UUID.randomUUID().toString();
        Instant expires=Instant.now().plusSeconds(previewSeconds);
        sessions.setCacheObject("cg:preview:"+id+":"+ticket,actor,previewSeconds,TimeUnit.SECONDS);
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
            .body(Map.of("url",origin+"/api/v1/attachments/"+id+"/image/"+ticket,"expiresAt",expires));
    }

    @GetMapping("/attachments/{id}/image/{ticket}")
    public ResponseEntity<?> image(@RequestHeader(value="Authorization",required=false) String header,
                                   @PathVariable long id,@PathVariable UUID ticket) throws Exception {
        long actor=user(header);
        Long owner=sessions.getCacheObject("cg:preview:"+id+":"+ticket);
        if(owner==null || owner!=actor) throw denied();
        byte[] bytes;
        try {
            bytes=java.nio.file.Files.readAllBytes(photos.readable(actor,id));
        } catch(java.nio.file.NoSuchFileException e) {throw photos.missing();}
        if(bytes.length<8) throw photos.missing();
        var type=(bytes[0]&255)==137?org.springframework.http.MediaType.IMAGE_PNG:org.springframework.http.MediaType.IMAGE_JPEG;
        return ResponseEntity.ok().contentType(type).cacheControl(org.springframework.http.CacheControl.noStore())
            .header("X-Content-Type-Options","nosniff").body(bytes);
    }

    private long participant(String header,String... roles) {
        long actor=user(header);
        if(!"approved".equals(db.profile(actor).get("binding"))||
           db.grants(actor).stream().noneMatch(g->Arrays.asList(roles).contains(g.get("role"))))throw denied();
        return actor;
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/reports")
    public Object report(@RequestHeader(value="Authorization",required=false) String header,
                         @Valid @RequestBody Reports.Create body) throws Exception {
        return reports.create(participant(header,"student"),body);
    }

    @GetMapping("/reports")
    public Object reports(@RequestHeader(value="Authorization",required=false) String header,
                          @RequestParam(defaultValue="mine") String scope,@RequestParam(required=false) String status,
                          @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size) {
        long actor="inbox".equals(scope)?administrator(header):participant(header,"student","inspector");
        return reportQueries.list(actor,scope,status,page,size);
    }

    @GetMapping("/reports/{id}")
    public Object reportDetail(@RequestHeader(value="Authorization",required=false) String header,@PathVariable long id) {
        return reportQueries.detail(user(header),id);
    }

    @GetMapping("/orders/{id}")
    public Object orderDetail(@RequestHeader(value="Authorization",required=false) String header,@PathVariable long id) {
        return reportQueries.order(participant(header,"admin","worker"),id);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/orders/{id}/assign")
    public Object assign(@RequestHeader(value="Authorization",required=false) String header,@PathVariable long id,
                         @Valid @RequestBody Orders.Assign body) throws Exception {
        return orders.assign(administrator(header),id,body);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/orders/{id}/transfer")
    public Object transfer(@RequestHeader(value="Authorization",required=false) String header,@PathVariable long id,
                           @Valid @RequestBody Orders.Transfer body) throws Exception {
        return orders.transfer(administrator(header),id,body);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/orders/{id}/merge")
    public Object mergeOrder(@RequestHeader(value="Authorization",required=false) String header,@PathVariable long id,
                             @Valid @RequestBody Orders.Merge body) throws Exception {
        return orders.merge(administrator(header),id,body);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/orders/{id}/void")
    public Object voidOrder(@RequestHeader(value="Authorization",required=false) String header,@PathVariable long id,
                            @Valid @RequestBody Orders.VoidOrder body) throws Exception {
        return orders.voidOrder(administrator(header),id,body);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/orders/{id}/rounds")
    public Object submitRound(@RequestHeader(value="Authorization",required=false) String header,@PathVariable long id,
                              @Valid @RequestBody Orders.Round body) throws Exception {
        return orders.submitRound(participant(header,"worker"),id,body);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/rounds/{id}/review")
    public Object reviewRound(@RequestHeader(value="Authorization",required=false) String header,@PathVariable long id,
                              @Valid @RequestBody Orders.Review body) throws Exception {
        return orders.reviewRound(administrator(header),id,body);
    }

    @GetMapping("/orders/map")
    public Object orderMap(@RequestHeader(value="Authorization",required=false) String header,
                           @RequestParam String scope) {
        return switch(scope) {
            case "managed" -> reportQueries.orderMap(administrator(header),true);
            case "mine" -> reportQueries.orderMap(participant(header,"worker"),false);
            default -> throw new Problem(422,"INVALID_INPUT","请选择工单范围");
        };
    }

    @GetMapping("/orders")
    public Object orders(@RequestHeader(value="Authorization",required=false) String header,
                         @RequestParam(required=false) String scope,
                         @RequestParam(required=false) Long pointId,@RequestParam(required=false) String category,
                         @RequestParam(required=false) String status,@RequestParam(defaultValue="false") boolean openOnly,
                         @RequestParam(required=false) Boolean overdue,
                         @RequestParam(required=false) String keyword,
                         @RequestParam(required=false) LocalDate from,@RequestParam(required=false) LocalDate to,
                         @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size) {
        long actor="managed".equals(scope)?administrator(header):"mine".equals(scope)?participant(header,"worker"):participant(header,"admin","worker");
        return reportQueries.orders(actor,scope,pointId,category,status,openOnly,overdue,keyword,from,to,page,size);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/reports/{id}/accept")
    public Object accept(@RequestHeader(value="Authorization",required=false) String header,@PathVariable long id,
                         @Valid @RequestBody Reports.Accept body) throws Exception {
        return reports.accept(administrator(header),id,body);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/reports/{id}/link")
    public Object link(@RequestHeader(value="Authorization",required=false) String header,@PathVariable long id,
                       @Valid @RequestBody Reports.Link body) throws Exception {
        return reports.link(administrator(header),id,body);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/reports/{id}/{action:reject|withdraw}")
    public Object resolve(@RequestHeader(value="Authorization",required=false) String header,@PathVariable long id,
                          @PathVariable String action,@Valid @RequestBody Reports.Decision body) throws Exception {
        return reports.resolve("withdraw".equals(action)?participant(header,"student"):administrator(header),id,action,body);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/attachments")
    public Object upload(@RequestHeader(value="Authorization",required=false) String header,
                         org.springframework.web.multipart.MultipartHttpServletRequest request) throws Exception {
        long actor=participant(header,"student","inspector","worker");
        String key=request.getParameter("requestId");
        if(key==null || key.isBlank() || key.length()>80 || request.getParameterMap().size()!=1
            || request.getParameterValues("requestId").length!=1 || request.getFileMap().size()!=1
            || request.getFiles("file").size()!=1)
            throw new Problem(422,"INVALID_INPUT","请选择一张照片并提供请求编号");
        return photos.upload(actor,key,request.getFile("file"));
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/task-points/{id}/verify")
    public Object verify(@RequestHeader(value="Authorization",required=false) String header,
                         @PathVariable long id, @Valid @RequestBody Scan body) {
        long inspector=user(header);
        role(inspector,"mine");
        return verification.verify(inspector,id,body);
    }

    private long administrator(String header) {
        long id=user(header);
        role(id,"managed");
        return id;
    }

    @GetMapping("/areas")
    public Object areas(@RequestHeader(value="Authorization",required=false) String header,
        @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size,
        @RequestParam(required=false) Long parentId) {
        return catalog.areas(administrator(header),parentId,page,size);
    }

    @GetMapping("/points")
    public Object points(@RequestHeader(value="Authorization",required=false) String header,
        @RequestParam(defaultValue="managed") String scope,
        @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size,
        @RequestParam(required=false) Long areaId,@RequestParam(required=false) Boolean enabled) {
        if("report".equals(scope)&&!Boolean.FALSE.equals(enabled))
            return reportQueries.points(participant(header,"student"),areaId,page,size);
        if(!"managed".equals(scope))throw new Problem(422,"INVALID_SCOPE","点位范围无效");
        return catalog.points(administrator(header),areaId,enabled,page,size);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/points")
    public Object createPoint(@RequestHeader(value="Authorization",required=false) String header,
        @Valid @RequestBody PointCatalog.Create input) {
        return catalog.create(administrator(header),input);
    }

    @Transactional(isolation=Isolation.READ_COMMITTED,rollbackFor=Exception.class)
    @PostMapping("/points/{id}/reissue")
    public Object reissue(@RequestHeader(value="Authorization",required=false) String header,
        @PathVariable long id,@Valid @RequestBody PointCatalog.Reissue input) {
        return catalog.reissue(administrator(header),id,input);
    }

    private String role(long id,String scope) {
        String value=switch(scope) {
            case "mine" -> "inspector";
            case "managed" -> "admin";
            default -> throw new Problem(422,"INVALID_SCOPE","范围无效");
        };
        var account=db.profile(id);
        if(account==null || !"approved".equals(account.get("binding"))
                || db.grants(id).stream().noneMatch(g -> value.equals(g.get("role")))) throw denied();
        return value;
    }

    private List<Map<String,Object>> rows(Filter f) {
        var rows=db.tasks(f);
        for(var row:rows){
            flags(row);
            // Use only visible stops, preserving first visit order even for partial assignments.
            var ordered=new TreeMap<Integer,String>();
            try {
                var stops=json.readTree(row.remove("buildingStops").toString());
                stops.fields().forEachRemaining(entry->{
                    if(entry.getValue().isTextual())ordered.put(Integer.valueOf(entry.getKey()),entry.getValue().asText());
                });
            } catch(java.io.IOException e){throw new IllegalStateException(e);}
            row.put("buildingNames",new LinkedHashSet<>(ordered.values()));
        }
        return rows;
    }

    private static void flags(Map<String,Object> row) {
        row.put("overdue", ((Number)row.get("overdue")).intValue()!=0);
    }

    @GetMapping("/tasks")
    @Transactional(readOnly=true)
    public Object list(@RequestHeader(value="Authorization",required=false) String header,
        @RequestParam(defaultValue="mine") String scope,
        @RequestParam(defaultValue="1") int page, @RequestParam(defaultValue="20") int size,
        @RequestParam(required=false) LocalDate from, @RequestParam(required=false) LocalDate to,
        @RequestParam(required=false) String status, @RequestParam(required=false) Long areaId,
        @RequestParam(required=false) Boolean overdue) {
        long id=user(header);
        if(page<1 || size<1 || size>100 || (areaId!=null && areaId<1)
            || (from!=null && to!=null && from.isAfter(to))
            || (status!=null && !Set.of("pending","in_progress","completed","cancelled").contains(status)))
            throw new Problem(422,"INVALID_INPUT","日期、状态或分页参数有误");
        var f=new Filter(id,role(id,scope),from,to,status,areaId,overdue,null,(page-1L)*size,size);
        return Map.of("page",page,"items",rows(f),"total",db.count(f));
    }

    @GetMapping("/tasks/{taskId}")
    @Transactional(readOnly=true)
    public Object detail(@RequestHeader(value="Authorization",required=false) String header,
        @PathVariable long taskId, @RequestParam(defaultValue="mine") String scope) throws Exception {
        long id=user(header);
        var f=new Filter(id,role(id,scope),null,null,null,null,null,taskId,0,1);
        var rows=rows(f);
        if(rows.isEmpty()) {
            if(db.exists(taskId)) throw denied();
            throw new Problem(404,"RESOURCE_MISSING","任务不存在");
        }
        var points=db.points(f);
        for(var point:points) verification.present(point,"mine".equals(scope));
        rows.get(0).put("points",points);
        return rows.get(0);
    }
}
