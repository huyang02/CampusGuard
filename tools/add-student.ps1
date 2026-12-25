# Local campus_guard development database only. No credential arguments or shared defaults.
$ErrorActionPreference='Stop'
$OutputEncoding=[System.Text.UTF8Encoding]::new($false)
$number=Read-Host 'Student number (4-32 digits)'
if($number -cnotmatch '^[0-9]{4,32}$'){throw 'Invalid student number'}
$secret=Read-Host 'Unique initial password (15-128 characters)' -AsSecureString
if($secret.Length -lt 15 -or $secret.Length -gt 128){throw 'Invalid password length'}
$hash=[PSCredential]::new('s',$secret).GetNetworkCredential().Password | node -e "
  const c=require('node:crypto'),salt=c.randomBytes(16)
  const input=require('node:fs').readFileSync(0,'utf8').replace(/\r?\n$/,'')
  if(input.trim().length===0)throw Error('Empty password')
  const digest=c.pbkdf2Sync(input,salt,600000,32,'sha256')
  console.log(['pbkdf2-sha256','600000',salt.toString('hex'),digest.toString('hex')].join(String.fromCharCode(36)))
"
if($LASTEXITCODE -or $hash -notmatch '^pbkdf2-sha256\$600000\$[0-9a-f]{32}\$[0-9a-f]{64}$'){throw 'Password encoding failed'}
$name=-join [char[]](0x5e08,0x751f,0x7528,0x6237) # Student display name for Windows PowerShell 5.1
@"
START TRANSACTION;
SET @campus=(SELECT id FROM ci_area WHERE area_code='MAIN' AND kind='campus');
INSERT INTO ci_account(person_no,display_name,binding) VALUES ('$number','$name','approved');
SET @student=LAST_INSERT_ID();
INSERT INTO ci_account_role(user_id,role_code) VALUES (@student,'student');
INSERT INTO ci_account_area(account_role_id,area_id) VALUES (LAST_INSERT_ID(),@campus);
INSERT INTO ci_campus_password(user_id,password_hash) VALUES (@student,'$hash');
COMMIT;
"@ | mysql.exe --login-path=campus-admin --protocol=tcp --host=127.0.0.1 --port=3306 --default-character-set=utf8mb4 -NB campus_guard
if($LASTEXITCODE){throw 'Student creation failed. Check the schema and duplicate number.'}
Write-Output 'Student account created.'
