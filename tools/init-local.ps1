# Windows PowerShell. Only initialise a fresh local development database.
$ErrorActionPreference='Stop'
$dir=Join-Path $env:LOCALAPPDATA 'CampusGuard'
$file=Join-Path $dir 'campus-3306.xml'
if (Test-Path $file) {throw 'Local credentials already exist. Check existing configuration.'}
$flags=@('--login-path=campus-admin','--protocol=tcp','--host=127.0.0.1','--port=3306','-NBr','--default-character-set=utf8mb4')
$OutputEncoding=[Text.UTF8Encoding]::new($false)
function Invoke-CampusSql([string]$sql) {
  $result=$sql | mysql.exe @flags
  if ($LASTEXITCODE) {throw 'MySQL operation failed. Inspect the database before retrying.'}
  return $result
}
$exists=Invoke-CampusSql "SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name='campus_guard';"
if ($exists -ne '0') {throw 'campus_guard already exists. No changes made.'}
$users=Invoke-CampusSql "SELECT COUNT(*) FROM mysql.user WHERE User='campus_guard';"
if ($users -ne '0') {throw 'campus_guard user already exists. No changes made.'}
$schema=Get-Content (Join-Path $PSScriptRoot '..\sql\01_schema.sql') -Raw -Encoding UTF8
$demo=Get-Content (Join-Path $PSScriptRoot '..\sql\02_demo.sql') -Raw -Encoding UTF8
New-Item -ItemType Directory -Path $dir -Force | Out-Null
Invoke-CampusSql "CREATE DATABASE campus_guard CHARACTER SET utf8mb4;"
Invoke-CampusSql "USE campus_guard;`n$schema`n$demo"
$pass='Cg1!'+[guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N')
$cred=[PSCredential]::new('campus_guard',(ConvertTo-SecureString $pass -AsPlainText -Force))
$cred | Export-Clixml $file -NoClobber
Invoke-CampusSql "CREATE USER 'campus_guard'@'127.0.0.1' IDENTIFIED BY '$pass'; GRANT SELECT ON campus_guard.* TO 'campus_guard'@'127.0.0.1';"
Invoke-CampusSql "SELECT COUNT(*) FROM campus_guard.ci_task;"
