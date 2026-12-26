# Only for the local demonstration campus. Add an isolated Web-only profile, never change existing roles.
$Username = 'campus-planner'
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'CampusGuard'
$file = Join-Path $dir 'web-planner.xml'
if (Test-Path -LiteralPath $file) { throw 'Local web credential already exists.' }
$flags = @('--login-path=campus-admin','--protocol=tcp','--host=127.0.0.1','--port=3306',
  '--default-character-set=utf8mb4','-NBr','campus_guard')
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
function Invoke-CampusWebSql([string]$Statement) {
  $result = $Statement | mysql.exe @flags
  if ($LASTEXITCODE -ne 0) { throw 'Database command failed.' }
  return $result
}

$eligible = @"
SELECT (SELECT COUNT(*) FROM ci_area WHERE kind='campus' AND BINARY name=0xe6bc94e7a4bae6a0a1e58cba)=1
 AND NOT EXISTS(SELECT 1 FROM sys_user WHERE user_name='$Username')
 AND NOT EXISTS(SELECT 1 FROM ci_account WHERE person_no='web:campus-planner')
 AND NOT EXISTS(SELECT 1 FROM sys_role WHERE role_key='campus_planner')
 AND (SELECT COUNT(*) FROM sys_menu WHERE perms='campus:task:read' AND status='0')=1
 AND NOT EXISTS(SELECT 1 FROM sys_menu WHERE perms IN
 ('campus:plan:read','campus:plan:create','campus:plan:publish','campus:plan:pause','campus:task:cancel'))
"@
if ((Invoke-CampusWebSql $eligible) -ne '1') { throw 'Expected the W1 demonstration campus without a planner role.' }
$bcrypt=Join-Path $PSScriptRoot '..\admin-web\node_modules\bcryptjs'
$pair=node -e "const password=require('node:crypto').randomBytes(24).toString('base64url');console.log(JSON.stringify({password,hash:require(process.argv[1]).hashSync(password,12)}))" $bcrypt | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$pair.hash) { throw 'Install admin-web dependencies first.' }
$secret = ConvertTo-SecureString $pair.password -AsPlainText -Force
New-Item -ItemType Directory -Force -Path $dir | Out-Null
[PSCredential]::new($Username,$secret) | Export-Clixml -LiteralPath $file -NoClobber

$result = Invoke-CampusWebSql @"
CREATE TEMPORARY TABLE planner_guard (ok INT NOT NULL CHECK(ok=1));
START TRANSACTION;
INSERT INTO planner_guard SELECT ($eligible);
SET @name=CONVERT(0xe68e92e78fade6b58be8af95e59198 USING utf8mb4);
INSERT INTO sys_user(user_name,nick_name,password) VALUES('$Username',@name,'$($pair.hash)');
SET @uid=LAST_INSERT_ID();
INSERT INTO sys_role(role_name,role_key,role_sort,status) VALUES('Campus planner','campus_planner',2,'0');
SET @role=LAST_INSERT_ID();
INSERT INTO sys_user_role(user_id,role_id) VALUES(@uid,@role);
INSERT INTO sys_menu(menu_name,menu_type,perms) VALUES
 ('Read plans','F','campus:plan:read'),('Create plans','F','campus:plan:create'),
 ('Publish plans','F','campus:plan:publish'),('Pause plans','F','campus:plan:pause'),
 ('Cancel tasks','F','campus:task:cancel');
INSERT INTO sys_role_menu(role_id,menu_id) SELECT @role,menu_id FROM sys_menu WHERE status='0'
 AND perms IN('campus:task:read','campus:plan:read','campus:plan:create','campus:plan:publish','campus:plan:pause','campus:task:cancel');
INSERT INTO planner_guard VALUES(ROW_COUNT()=6);
INSERT INTO ci_account(sys_user_id,person_no,display_name,binding) VALUES(@uid,'web:campus-planner',@name,'approved');
INSERT INTO ci_account_role(user_id,role_code) VALUES(LAST_INSERT_ID(),'admin');
SET @grant_id=LAST_INSERT_ID();
INSERT INTO ci_account_area(account_role_id,area_id)
 SELECT @grant_id,id FROM ci_area WHERE kind='campus' AND BINARY name=0xe6bc94e7a4bae6a0a1e58cba;
INSERT INTO planner_guard VALUES(ROW_COUNT());
COMMIT;
SELECT COUNT(*) FROM planner_guard;
"@
if ($result -ne '3') { throw 'Verify planner provisioning.' }
Write-Output 'Web-only local planner provisioned.'
