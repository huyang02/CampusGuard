package cn.campusguard;

import java.time.LocalDate;
import java.util.*;
import org.apache.ibatis.annotations.*;

@Mapper
public interface CampusMapper {

    @Select("""
        SELECT CAST(id AS CHAR) AS id, display_name AS name, binding,
               CASE WHEN binding='approved' AND person_no NOT LIKE 'wx:%' AND CHAR_LENGTH(person_no)>=4
                    THEN CONCAT('****',RIGHT(person_no,2)) END AS maskedPersonNo
        FROM ci_account WHERE id=#{id} AND binding!='disabled'
          AND (binding_key IS NOT NULL OR EXISTS (SELECT 1 FROM ci_campus_password WHERE user_id=ci_account.id))
        """)
    Map<String,Object> profile(long id);

    @Select("""
        SELECT r.role_code AS role, CAST(a.area_id AS CHAR) AS areaId, region.name AS areaName
        FROM ci_account_role r JOIN ci_account_area a ON a.account_role_id=r.id
        JOIN ci_area region ON region.id=a.area_id
        WHERE r.user_id=#{id} ORDER BY r.id,a.area_id
        """)
    List<Map<String,String>> grants(long id);

    @Select("""
        SELECT EXISTS(SELECT 1 FROM ci_account_role r JOIN ci_account_area g ON g.account_role_id=r.id
            JOIN ci_area a ON a.id=g.area_id WHERE r.user_id=#{id} AND r.role_code='admin' AND a.kind='campus')
        """)
    boolean campusAdmin(long id);

    record Filter(long user, String role, LocalDate from, LocalDate to, String status,
                  Long areaId, Boolean overdue, Long id, Long taskPointId, long offset, int size, boolean withAssignees) {
        static Filter task(long user,String role,long taskId,Long taskPointId) {
            return new Filter(user,role,null,null,null,null,null,taskId,taskPointId,0,1,false);
        }
    }

    long count(Filter filter);
    List<Map<String,Object>> tasks(Filter filter);
    List<Map<String,Object>> points(Filter filter);
    Optional<Map<String,Object>> point(Filter filter);
    @Select("SELECT EXISTS(SELECT 1 FROM ci_task WHERE id=#{id})")
    boolean exists(long id);
}
