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
$app=Start-Process java.exe -ArgumentList "-Dfile.encoding=UTF-8 -jar `"$jar`" --server.address=127.0.0.1 --server.port=8080 --campus.integration-port=0" -WorkingDirectory $dir -WindowStyle Hidden -RedirectStandardOutput (Join-Path $dir 'campus.log') -RedirectStandardError (Join-Path $dir 'campus-error.log') -PassThru
Write-Output "CampusGuard PID $($app.Id)"
