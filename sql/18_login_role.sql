-- 在目标库执行。旧学号凭据保持 student，应用账号不能写 login_role。
SET @login_role_ddl=IF(EXISTS(
  SELECT 1 FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='ci_campus_password' AND column_name='login_role'
),'SELECT 1','ALTER TABLE ci_campus_password ADD COLUMN login_role ENUM(''student'',''inspector'',''worker'',''admin'') CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs NOT NULL DEFAULT ''student'' COMMENT ''学号凭据获准使用的唯一岗位'' AFTER user_id');
PREPARE campus_login_role FROM @login_role_ddl;
EXECUTE campus_login_role;
DEALLOCATE PREPARE campus_login_role;
