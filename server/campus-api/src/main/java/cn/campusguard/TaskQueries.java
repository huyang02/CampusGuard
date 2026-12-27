package cn.campusguard;

import cn.campusguard.CampusMapper.Filter;
import cn.campusguard.MobileApi.Problem;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.LocalDate;
import java.util.*;
import org.springframework.stereotype.Service;

@Service
class TaskQueries {
    private final CampusMapper db;
    private final ObjectMapper json;
    private final Verification verification;

    TaskQueries(CampusMapper db,ObjectMapper json,Verification verification) {
        this.db=db;
        this.json=json;
        this.verification=verification;
    }

    private List<Map<String,Object>> rows(Filter f) {
        var rows=db.tasks(f);
        for(var row:rows){
            flags(row);
            if(f.withAssignees()){
                // Deduplicate by account, not by display name. Only visible stops enter the aggregate.
                var assigned=new TreeMap<Integer,com.fasterxml.jackson.databind.JsonNode>();
                try {
                    json.readTree(row.remove("assigneeStops").toString()).fields().forEachRemaining(entry->
                        assigned.put(Integer.valueOf(entry.getKey()),entry.getValue()));
                } catch(java.io.IOException e){throw new IllegalStateException(e);}
                var names=new LinkedHashMap<String,String>();
                for(var item:assigned.values())names.putIfAbsent(item.get(0).asText(),item.get(1).asText());
                row.put("assigneeNames",names.values());
            }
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

    Object list(long id,String role,int page,int size,LocalDate from,LocalDate to,String status,Long areaId,Boolean overdue) {
        return list(id,role,page,size,from,to,status,areaId,overdue,false);
    }

    Object list(long id,String role,int page,int size,LocalDate from,LocalDate to,String status,Long areaId,Boolean overdue,boolean withAssignees) {
        if(page<1 || size<1 || size>100 || (areaId!=null && areaId<1)
            || (from!=null && to!=null && from.isAfter(to))
            || (status!=null && !Set.of("pending","in_progress","completed","cancelled").contains(status)))
            throw new Problem(422,"INVALID_INPUT","日期、状态或分页参数有误");
        var f=new Filter(id,role,from,to,status,areaId,overdue,null,(page-1L)*size,size,withAssignees);
        return Map.of("page",page,"items",rows(f),"total",db.count(f));
    }

    Object detail(long id,String role,long taskId) {
        var f=new Filter(id,role,null,null,null,null,null,taskId,0,1,false);
        var rows=rows(f);
        if(rows.isEmpty()) {
            if(db.exists(taskId)) throw new Problem(403,"OUT_OF_SCOPE","当前身份无权查看该资源");
            throw new Problem(404,"RESOURCE_MISSING","任务不存在");
        }
        var points=db.points(f);
        for(var point:points) verification.present(point,"inspector".equals(role));
        rows.get(0).put("points",points);
        return rows.get(0);
    }
}
