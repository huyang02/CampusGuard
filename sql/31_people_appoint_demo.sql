-- Local Web admin only. Run as the database owner, without --force.
CREATE TEMPORARY TABLE appoint_guard(ok INT NOT NULL CHECK(ok=1));
START TRANSACTION;
SET @appoint_role=(SELECT role_id FROM sys_role WHERE role_key='campus_local_admin'
  AND status='0' AND del_flag='0' FOR UPDATE);
INSERT INTO appoint_guard SELECT
  (SELECT COUNT(*) FROM sys_user_role WHERE role_id=@appoint_role)=1
  AND EXISTS (SELECT 1 FROM sys_user_role ur JOIN sys_user u ON u.user_id=ur.user_id
    JOIN ci_account c ON c.sys_user_id=u.user_id
    WHERE ur.role_id=@appoint_role AND u.user_name='admin' AND u.status='0' AND u.del_flag='0'
      AND c.person_no='web:admin' AND c.binding='approved')
  AND (SELECT COUNT(DISTINCT m.perms) FROM sys_role_menu rm JOIN sys_menu m ON m.menu_id=rm.menu_id
    WHERE rm.role_id=@appoint_role AND m.status='0' AND m.perms IN ('campus:people:read','campus:people:grant'))=2;
INSERT INTO sys_menu(menu_name,menu_type,perms)
  SELECT 'Appoint regional administrators','F','campus:people:appoint'
  WHERE NOT EXISTS (SELECT 1 FROM sys_menu WHERE perms='campus:people:appoint');
SET @appoint_menu=(SELECT menu_id FROM sys_menu WHERE perms='campus:people:appoint' FOR UPDATE);
INSERT INTO appoint_guard SELECT EXISTS (SELECT 1 FROM sys_menu WHERE menu_id=@appoint_menu AND status='0')
  AND NOT EXISTS (SELECT 1 FROM sys_role_menu WHERE menu_id=@appoint_menu AND role_id<>@appoint_role);
INSERT INTO sys_role_menu(role_id,menu_id) SELECT @appoint_role,@appoint_menu
  WHERE NOT EXISTS (SELECT 1 FROM sys_role_menu WHERE role_id=@appoint_role AND menu_id=@appoint_menu);
COMMIT;
DROP TEMPORARY TABLE appoint_guard;
