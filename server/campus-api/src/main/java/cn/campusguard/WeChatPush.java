package cn.campusguard;

import com.fasterxml.jackson.databind.*;
import jakarta.annotation.PostConstruct;
import java.io.IOException;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
class WeChatPush {
    enum Scene {
        report("admin","师生上报","校园隐患上报","待受理","请查看新的师生上报"),
        review("admin","整改复查","校园隐患整改","待复查","整改已提交，请复查"),
        assign("worker","派单与转派","校园隐患整改","待整改","请查看工单及整改期限"),
        returned("worker","整改退回","校园隐患整改","已退回","请按复查意见补充整改"),
        security("","登录接管","微信登录","登录成功","新会话已接管，请核对登录记录");

        final String role,label,title,status,hint;
        Scene(String role,String label,String title,String status,String hint){
            this.role=role; this.label=label; this.title=title; this.status=status; this.hint=hint;
        }
    }
    record Template(String id,Map<String,String> fields){}
    record Settings(boolean enabled,String state,Map<Scene,Template> templates){}
    @Value("${campus.wechat.appid:}") private String appId;
    @Value("${campus.wechat.secret:}") private String secret;
    @Value("${campus.integration-port:0}") private int testPort;
    @Value("${campus.subscription-file:${user.home}/.campusguard/subscriptions.json}") private String config;
    private final ObjectMapper json;
    private final HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private Settings settings;
    private String token;
    private Instant refresh=Instant.EPOCH;
    WeChatPush(ObjectMapper json){this.json=json;}

    private boolean fixture(){return testPort>0 && appId.isBlank() && secret.isBlank();}
    @PostConstruct
    void init(){
        if(fixture() && !config.equals("./subscriptions.json"))return;
        if(!Files.isRegularFile(Path.of(config)))return;
        try{
            var parsed=json.readValue(Path.of(config).toFile(),Settings.class);
            if(!parsed.enabled())return;
            if(!fixture() && (testPort!=0 || appId.isBlank() || secret.isBlank()))throw new IllegalArgumentException();
            if(!Set.of("developer","trial","formal").contains(parsed.state()))throw new IllegalArgumentException();
            var used=new HashSet<String>();
            for(var t:parsed.templates().values()){
                if(!t.id().matches("[a-zA-Z0-9_-]{8,128}")||!used.add(t.id())||t.fields().isEmpty()||t.fields().size()>5)
                    throw new IllegalArgumentException();
                t.fields().forEach((k,v)->{
                    if(!k.matches("(thing|phrase|time|date)[1-9][0-9]*")||
                       !Set.of("title","status","hint","time").contains(v)||
                       (k.startsWith("phrase")&&!v.equals("status"))||
                       ((k.startsWith("time")||k.startsWith("date"))!=v.equals("time")))throw new IllegalArgumentException();
                });
            }
            settings=parsed;
        }catch(Exception ex){
            org.slf4j.LoggerFactory.getLogger(getClass()).warn("Invalid subscription settings, WeChat reminders disabled");
        }
    }
    boolean enabled(){return settings!=null&&!settings.templates().isEmpty();}
    Template template(Scene scene){return enabled()?settings.templates().get(scene):null;}
    String app(){return fixture()?"fixture":appId;}

    private JsonNode post(String path,Object data) throws Exception {
        String base=fixture()?"http://127.0.0.1:"+testPort:"https://api.weixin.qq.com";
        var req=HttpRequest.newBuilder(URI.create(base+path)).timeout(Duration.ofSeconds(5))
            .header("Content-Type","application/json").POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(data))).build();
        var response=http.send(req,HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if(response.statusCode()!=200)throw new IOException();
        return json.readTree(response.body());
    }
    synchronized String access() throws Exception {
        if(Instant.now().isBefore(refresh))return token;
        var result=post("/cgi-bin/stable_token",Map.of("grant_type","client_credential","appid",appId,
            "secret",secret,"force_refresh",false));
        token=result.path("access_token").asText("");
        if(token.isBlank())throw new IOException();
        refresh=Instant.now().plusSeconds(Math.max(0,result.path("expires_in").asInt()-120));
        return token;
    }
    int send(String access,String recipient,long job,Scene scene,Instant at) throws Exception {
        var data=new LinkedHashMap<String,Object>();
        var t=template(scene);
        t.fields().forEach((key,field)->{
            String value=switch(field){
                case "title" -> scene.title;
                case "status" -> scene.status;
                case "hint" -> scene.hint;
                default -> DateTimeFormatter.ofPattern(key.startsWith("date")?"yyyy-MM-dd":"yyyy-MM-dd HH:mm:ss")
                    .withZone(ZoneId.of("Asia/Shanghai")).format(at);
            };
            data.put(key,Map.of("value",value));
        });
        var response=post("/cgi-bin/message/subscribe/send?access_token="+URLEncoder.encode(access,StandardCharsets.UTF_8),
            Map.of("touser",recipient,"template_id",t.id(),"page","pages/home/index?mode=live&reminder="+job,
                "miniprogram_state",settings.state(),"lang","zh_CN","data",data));
        var code=response.path("errcode");
        if(!code.isIntegralNumber())throw new IOException();
        int result=code.asInt();
        if(result==40001||result==40014||result==42001)refresh=Instant.EPOCH;
        return result;
    }
}
