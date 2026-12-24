$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'CampusGuard'
New-Item -ItemType Directory -Path $dir -Force | Out-Null
$port = 3306
if (!$env:CAMPUS_DB_PASSWORD) {
  $account = Import-Clixml (Join-Path $dir 'campus-3306.xml')
  $env:CAMPUS_DB_PASSWORD = $account.GetNetworkCredential().Password
  $env:SPRING_DATASOURCE_USERNAME = $account.UserName
}
if (!$env:SPRING_DATASOURCE_USERNAME) { $env:SPRING_DATASOURCE_USERNAME = 'campus_guard' }
$env:SPRING_DATASOURCE_URL = "jdbc:mysql://127.0.0.1:$port/campus_guard?connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true"
$env:SPRING_DATA_REDIS_HOST='127.0.0.1'
$env:SPRING_DATA_REDIS_PORT='6379'
$env:SPRING_DATA_REDIS_DATABASE='6'
$jar = Join-Path $PSScriptRoot '..\server\campus-api\target\campus-api.jar'
if (!(Test-Path $jar)) {throw 'Build server/pom.xml first'}
function Test-CampusPort([int]$Number) {
  $c = New-Object System.Net.Sockets.TcpClient
  try { $c.Connect('127.0.0.1',$Number); return $true }
  catch {return $false}
  finally {$c.Dispose()}
}
if (!(Test-CampusPort 6379)) {throw 'Redis is not reachable on 6379'}
if (Test-CampusPort 8080) {throw 'Port 8080 is occupied'}
if (!(Test-CampusPort $port)) { throw 'MySQL is unavailable' }
$env:MYSQL_PWD = $env:CAMPUS_DB_PASSWORD
try {
  $count = mysql.exe --no-defaults '--host=127.0.0.1' "--port=$port" "--user=$env:SPRING_DATASOURCE_USERNAME" -NB campus_guard -e 'SELECT COUNT(*) FROM ci_task'
  if ($LASTEXITCODE) { throw 'Database check failed' }
  Write-Output "MySQL $port ready, tasks: $count"
} finally {Remove-Item Env:MYSQL_PWD}
# Keep the QR signing secret across restarts, protected by the Windows user profile.
if (!$env:CAMPUS_QR_KEY) {
  $keyFile=Join-Path $dir 'qr-secret.xml'
  if (!(Test-Path -LiteralPath $keyFile)) {
    $key=([guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N'))
    [PSCredential]::new('qr',(ConvertTo-SecureString $key -AsPlainText -Force)) | Export-Clixml $keyFile -NoClobber
  }
  $env:CAMPUS_QR_KEY=(Import-Clixml $keyFile).GetNetworkCredential().Password
}
$runtimeJar=Join-Path $dir 'campus-api.jar'
Copy-Item -LiteralPath $jar -Destination $runtimeJar -Force
$jar=$runtimeJar
# Only the Java child needs the local WeChat credential. Keep it out of command lines.
$wechatFile=Join-Path $dir 'wechat.xml'
$useLocalWechat=(!$env:CAMPUS_WECHAT_APPID -and !$env:CAMPUS_WECHAT_SECRET -and (Test-Path -LiteralPath $wechatFile))
if ((!$env:CAMPUS_WECHAT_APPID) -ne (!$env:CAMPUS_WECHAT_SECRET)) {
  throw 'Set both CAMPUS_WECHAT_APPID and CAMPUS_WECHAT_SECRET, or neither to use the local file.'
}
try {
  if ($useLocalWechat) {
    $projectFile=Join-Path $PSScriptRoot '..\miniprogram\project.config.json'
    $appId=(Get-Content -LiteralPath $projectFile -Raw -Encoding UTF8 | ConvertFrom-Json).appid
    if ($appId -cnotmatch '^wx[0-9a-fA-F]{16}$') {throw 'Set a valid AppID in the local mini program project.'}
    $wechatKey=Import-Clixml -LiteralPath $wechatFile
    if ($wechatKey -isnot [SecureString] -or !$wechatKey.Length) {throw 'Invalid local WeChat credential.'}
    $env:CAMPUS_WECHAT_APPID=$appId
    $env:CAMPUS_WECHAT_SECRET=[PSCredential]::new('wechat',$wechatKey).GetNetworkCredential().Password
  }
  $app=Start-Process java.exe -ArgumentList "-Dfile.encoding=UTF-8 -jar `"$jar`" --server.address=127.0.0.1 --server.port=8080 --campus.integration-port=0" -WorkingDirectory $dir -WindowStyle Hidden -RedirectStandardOutput (Join-Path $dir 'campus.log') -RedirectStandardError (Join-Path $dir 'campus-error.log') -PassThru
} finally {
  if ($useLocalWechat) {
    if ($wechatKey -is [SecureString]) {$wechatKey.Dispose()}
    Remove-Item Env:CAMPUS_WECHAT_APPID,Env:CAMPUS_WECHAT_SECRET -ErrorAction SilentlyContinue
  }
}
Write-Output "CampusGuard PID $($app.Id)"
