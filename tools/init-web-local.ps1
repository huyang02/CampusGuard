# One-time provisioning for a new, local RuoYi schema. Never import the upstream demo users.
param(
  [Parameter(Mandatory=$true)][ValidateRange(1,2147483647)][int]$AccountId,
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-z][a-z0-9_-]{2,29}$')][string]$Username
)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'CampusGuard'
$file = Join-Path $dir 'web-reader.xml'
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
SELECT COUNT(*) FROM ci_account c WHERE c.id=$AccountId AND c.binding='approved'
  AND c.sys_user_id IS NULL AND c.binding_key IS NOT NULL
  AND EXISTS (SELECT 1 FROM ci_account_role r JOIN ci_account_area g ON r.id=g.account_role_id
    WHERE r.user_id=c.id AND r.role_code='admin')
"@
if ((Invoke-CampusWebSql $eligible) -ne '1') { throw 'Select an approved, unmapped WeChat administrator.' }
$existing = Invoke-CampusWebSql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('sys_user','sys_role','sys_user_role','sys_role_menu','sys_menu')"
if ($existing -notin @('0','5')) { throw 'Partial RuoYi installation. Check the database first.' }
if ($existing -eq '0') {
  Invoke-CampusWebSql (Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot '..\sql\21_web_access.sql'))
}
$empty = 'SELECT (SELECT COUNT(*) FROM sys_user)+(SELECT COUNT(*) FROM sys_role)+(SELECT COUNT(*) FROM sys_menu)+(SELECT COUNT(*) FROM sys_user_role)+(SELECT COUNT(*) FROM sys_role_menu)+(SELECT COUNT(*) FROM ci_account WHERE sys_user_id IS NOT NULL)'
if ((Invoke-CampusWebSql $empty) -ne '0') { throw 'Only an empty web installation can be initialized.' }
$bcrypt=Join-Path $PSScriptRoot '..\admin-web\node_modules\bcryptjs'
$pair=node -e "const password=require('node:crypto').randomBytes(24).toString('base64url');console.log(JSON.stringify({password,hash:require(process.argv[1]).hashSync(password,12)}))" $bcrypt | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$pair.hash) { throw 'Install admin-web dependencies first.' }
$secret = ConvertTo-SecureString $pair.password -AsPlainText -Force
New-Item -ItemType Directory -Force -Path $dir | Out-Null
[PSCredential]::new($Username,$secret) | Export-Clixml -LiteralPath $file -NoClobber
# A concurrent attempt must fail the key constraint, not attach permissions to a pre-existing user.
$result = Invoke-CampusWebSql @"
CREATE TEMPORARY TABLE web_init_guard (ok INT NOT NULL CHECK (ok=1));
START TRANSACTION;
INSERT INTO web_init_guard SELECT ($eligible)=1 AND ($empty)=0;
INSERT INTO sys_user(user_id,user_name,nick_name,password)
  SELECT 100,'$Username',LEFT(display_name,30),'$($pair.hash)' FROM ci_account
  WHERE id=$AccountId AND sys_user_id IS NULL AND binding='approved' AND binding_key IS NOT NULL FOR UPDATE;
INSERT INTO sys_role(role_id,role_name,role_key,role_sort,status) VALUES(100,'Campus reader','campus_reader',1,'0');
INSERT INTO sys_menu(menu_id,menu_name,menu_type,perms) VALUES(2000,'Read tasks','F','campus:task:read');
INSERT INTO sys_user_role(user_id,role_id) VALUES(100,100);
INSERT INTO sys_role_menu(role_id,menu_id) VALUES(100,2000);
UPDATE ci_account SET sys_user_id=100 WHERE id=$AccountId AND sys_user_id IS NULL AND binding='approved' AND binding_key IS NOT NULL;
INSERT INTO web_init_guard VALUES(ROW_COUNT());
SELECT COUNT(*) FROM sys_user WHERE user_id=100;
COMMIT;
"@
if ($result -ne '1') { throw 'Check the local account mapping.' }
Write-Output 'Local read-only web account provisioned.'
