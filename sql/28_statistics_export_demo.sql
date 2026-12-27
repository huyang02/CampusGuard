-- Optional upgrade only for the existing single-user CampusGuard demo role.
-- Run with the MySQL batch client (without --force). Fresh installs use init-web-statistics.ps1.
CREATE TEMPORARY TABLE ci_export_guard (ok INT NOT NULL CHECK(ok=1));
START TRANSACTION;
SET @statistics_role=(SELECT role_id FROM sys_role WHERE role_key='campus_statistics'
  AND status='0' AND del_flag='0' FOR UPDATE);
INSERT INTO ci_export_guard SELECT
  DATABASE()='campus_guard'
  AND (SELECT COUNT(*) FROM ci_area WHERE kind='campus' AND BINARY name=0xe6bc94e7a4bae6a0a1e58cba)=1
  AND (SELECT COUNT(*) FROM sys_user_role WHERE role_id=@statistics_role)=1
  AND EXISTS (
    SELECT 1 FROM sys_user_role ur JOIN sys_user u ON u.user_id=ur.user_id
      JOIN ci_account a ON a.sys_user_id=u.user_id
    WHERE ur.role_id=@statistics_role AND u.user_name='campus-statistics' AND a.person_no='web:campus-statistics'
      AND a.binding='approved' AND u.del_flag='0' AND u.status='0')
  AND EXISTS (
    SELECT 1 FROM sys_role_menu rm JOIN sys_menu m ON m.menu_id=rm.menu_id
    WHERE rm.role_id=@statistics_role AND m.status='0' AND m.perms='campus:statistics:read')
  AND NOT EXISTS (SELECT 1 FROM sys_menu WHERE perms='campus:statistics:export');
INSERT INTO sys_menu(menu_name,menu_type,perms) VALUES('Export scoped statistics summary','F','campus:statistics:export');
INSERT INTO sys_role_menu(role_id,menu_id) VALUES(@statistics_role,LAST_INSERT_ID());
COMMIT;
DROP TEMPORARY TABLE ci_export_guard;
