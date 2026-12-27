-- W3 维护普通岗位与辖区。现有 04 授权已包含档案版本与请求日志。
-- 只授予业务映射表必要列的新增和删除，不允许修改若依表。
GRANT INSERT (user_id,role_code), DELETE ON campus_guard.ci_account_role TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (account_role_id,area_id), DELETE ON campus_guard.ci_account_area TO 'campus_guard'@'127.0.0.1';
