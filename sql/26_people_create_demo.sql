-- Optional upgrade only for the existing single-user CampusGuard demo role.
-- Run with the MySQL batch client (without --force). Fresh installs use init-web-people.ps1.
CREATE TEMPORARY TABLE ci_create_guard (ok INT NOT NULL CHECK(ok=1));
START TRANSACTION;
SET @people_role=(SELECT role_id FROM sys_role WHERE role_key='campus_people'
  AND status='0' AND del_flag='0' FOR UPDATE);
INSERT INTO ci_create_guard SELECT
  DATABASE()='campus_guard'
  AND (SELECT COUNT(*) FROM ci_area WHERE kind='campus' AND BINARY name=0xe6bc94e7a4bae6a0a1e58cba)=1
  AND (SELECT COUNT(*) FROM sys_user_role WHERE role_id=@people_role)=1
  AND EXISTS (
    SELECT 1 FROM sys_user_role ur JOIN sys_user u ON u.user_id=ur.user_id
      JOIN ci_account a ON a.sys_user_id=u.user_id
    WHERE ur.role_id=@people_role AND u.user_name='campus-people' AND a.person_no='web:campus-people'
      AND a.binding='approved' AND u.del_flag='0' AND u.status='0')
  AND EXISTS (
    SELECT 1 FROM sys_role_menu rm JOIN sys_menu m ON m.menu_id=rm.menu_id
    WHERE rm.role_id=@people_role AND m.status='0' AND m.perms='campus:people:read')
  AND NOT EXISTS (SELECT 1 FROM sys_menu WHERE perms='campus:people:create');
INSERT INTO sys_menu(menu_name,menu_type,perms) VALUES('Create ordinary personnel records','F','campus:people:create');
INSERT INTO sys_role_menu(role_id,menu_id) VALUES(@people_role,LAST_INSERT_ID());
COMMIT;
DROP TEMPORARY TABLE ci_create_guard;
