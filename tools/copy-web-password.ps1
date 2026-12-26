# Copies only on explicit invocation by the local Windows user.
param([switch]$Planner)
$ErrorActionPreference = 'Stop'
$file = if ($Planner) { 'web-planner.xml' } else { 'web-reader.xml' }
$credential = Import-Clixml -LiteralPath (Join-Path $env:LOCALAPPDATA ("CampusGuard\" + $file))
Set-Clipboard -Value $credential.GetNetworkCredential().Password
Write-Output ("Password copied for " + $credential.UserName + ". Paste at http://127.0.0.1:8080/admin/index.html")
