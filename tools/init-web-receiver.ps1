# Local demonstration only. Requires the single-user campus-people role.
[CmdletBinding()]
param([Parameter(Mandatory)][ValidateRange(1,9223372036854775807)][long]$BuildingId)
$ErrorActionPreference='Stop'
$OutputEncoding=[System.Text.UTF8Encoding]::new($false)
$file=Join-Path $env:LOCALAPPDATA 'CampusGuard\web-receiver.xml'
if(Test-Path -LiteralPath $file){throw 'Local receiver credential already exists.'}
function Invoke-ReceiverSetupSql([string]$Statement){
  $result=$Statement | mysql.exe --login-path=campus-admin --protocol=tcp --host=127.0.0.1 --port=3306 --default-character-set=utf8mb4 -NBr campus_guard
  if($LASTEXITCODE){throw 'Local receiver setup failed. Check database state before retrying.'}
  return $result
}
$eligible=@"
SELECT DATABASE()='campus_guard'
 AND (SELECT COUNT(*) FROM ci_area a JOIN ci_area p ON p.id=a.parent_id
      WHERE a.id=$BuildingId AND a.kind='building' AND p.kind='campus' AND BINARY p.name=0xe6bc94e7a4bae6a0a1e58cba)=1
 AND (SELECT COUNT(*) FROM sys_role r JOIN sys_user_role ur ON ur.role_id=r.role_id WHERE r.role_key='campus_people')=1
 AND (SELECT COUNT(*) FROM sys_role r JOIN sys_user_role ur ON ur.role_id=r.role_id
      JOIN sys_user u ON u.user_id=ur.user_id JOIN ci_account a ON a.sys_user_id=u.user_id
      JOIN sys_role_menu rm ON rm.role_id=r.role_id JOIN sys_menu m ON m.menu_id=rm.menu_id
      WHERE r.role_key='campus_people' AND r.status='0' AND r.del_flag='0' AND u.status='0' AND u.del_flag='0'
      AND u.user_name='campus-people' AND a.person_no='web:campus-people' AND a.binding='approved'
      AND m.perms='campus:people:read' AND m.status='0')=1
 AND (SELECT COUNT(*) FROM sys_menu WHERE perms='campus:people:read')=1
 AND NOT EXISTS(SELECT 1 FROM sys_user WHERE user_name='campus-receiver')
 AND NOT EXISTS(SELECT 1 FROM ci_account WHERE person_no='web:campus-receiver')
 AND NOT EXISTS(SELECT 1 FROM sys_role WHERE role_key='campus_receiver')
 AND NOT EXISTS(SELECT 1 FROM sys_menu WHERE perms='campus:people:transfer')
"@
if((Invoke-ReceiverSetupSql $eligible) -ne '1'){throw 'Expected a new receiver, a demonstration building and an independent people role.'}
$bcrypt=Join-Path $PSScriptRoot '..\admin-web\node_modules\bcryptjs'
$pair=node -e "const password=require('node:crypto').randomBytes(24).toString('base64url');console.log(JSON.stringify({password,hash:require(process.argv[1]).hashSync(password,12)}))" $bcrypt | ConvertFrom-Json
if($LASTEXITCODE -or !$pair.hash){throw 'Install admin-web dependencies first.'}
Invoke-ReceiverSetupSql (Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\sql\27_people_transfer.sql') -Raw -Encoding UTF8)
$secret=ConvertTo-SecureString $pair.password -AsPlainText -Force
[PSCredential]::new('campus-receiver',$secret) | Export-Clixml -LiteralPath $file -NoClobber
$result=Invoke-ReceiverSetupSql @"
CREATE TEMPORARY TABLE receiver_guard (ok INT NOT NULL CHECK(ok=1));
START TRANSACTION;
SET @people=(SELECT role_id FROM sys_role WHERE role_key='campus_people' FOR UPDATE);
INSERT INTO receiver_guard SELECT ($eligible);
INSERT INTO sys_menu(menu_name,menu_type,perms) VALUES('Transfer personnel','F','campus:people:transfer');
SET @transfer=LAST_INSERT_ID();
INSERT INTO sys_role_menu(role_id,menu_id) VALUES(@people,@transfer);
SET @name=CONVERT(0xe7a7bbe4baa4e68ea5e694b6e59198 USING utf8mb4);
INSERT INTO sys_user(user_name,nick_name,password) VALUES('campus-receiver',@name,'$($pair.hash)');
SET @uid=LAST_INSERT_ID();
INSERT INTO sys_role(role_name,role_key,role_sort,status) VALUES('Campus receiver','campus_receiver',2,'0');
SET @role=LAST_INSERT_ID();
INSERT INTO sys_user_role(user_id,role_id) VALUES(@uid,@role);
INSERT INTO sys_role_menu(role_id,menu_id) SELECT @role,menu_id FROM sys_menu
 WHERE status='0' AND perms IN ('campus:people:read','campus:people:transfer');
INSERT INTO receiver_guard VALUES(ROW_COUNT()=2);
INSERT INTO ci_account(sys_user_id,person_no,display_name,binding) VALUES(@uid,'web:campus-receiver',@name,'approved');
SET @account=LAST_INSERT_ID();
INSERT INTO ci_account_role(user_id,role_code) VALUES(@account,'admin');
INSERT INTO ci_account_area(account_role_id,area_id) VALUES(LAST_INSERT_ID(),$BuildingId);
COMMIT;
SELECT @account;
"@
Write-Output "Receiver account #$result for building #$BuildingId."
