package cn.campusguard;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.*;
import java.util.*;

// Read only on explicit help requests. Never serialize the deployment file as a whole.
final class SupportGuide {
    private static String field(JsonNode node,String key,int limit){
        String text=node.path(key).isTextual()?node.path(key).textValue().strip():"";
        return text.length()<=limit?text:"";
    }

    static Map<String,Object> load(ObjectMapper json,String file){
        var result=new LinkedHashMap<String,Object>();
        try(var stream=Files.newInputStream(Path.of(file))){
            byte[] bytes=stream.readNBytes(32769);
            if(bytes.length>32768)throw new IOException();
            var config=json.readTree(bytes);
            if(config==null||!config.isObject())throw new IOException();
            var qq=field(config,"qq",12);
            if(qq.matches("[1-9][0-9]{4,11}")){
                result.put("qq",qq);
                var hours=field(config,"hours",60);
                if(!hours.isEmpty())result.put("hours",hours);
            }
            var faq=new ArrayList<Map<String,String>>();
            if(config.path("faq").isArray())for(var row:config.path("faq")){
                String question=field(row,"question",60),answer=field(row,"answer",400);
                if(!question.isEmpty()&&!answer.isEmpty())faq.add(Map.of("question",question,"answer",answer));
                if(faq.size()==12)break;
            }
            if(!faq.isEmpty())result.put("faq",faq);
        }catch(NoSuchFileException absent){
            // The help file is optional.
            return Map.of();
        }catch(IOException|InvalidPathException e){
            Diagnostics.warn("support.config.read",e);
            return Map.of();
        }
        return result;
    }
}
