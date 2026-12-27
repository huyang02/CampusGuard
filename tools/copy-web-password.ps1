# Copies only on explicit invocation by the local Windows user.
[CmdletBinding(DefaultParameterSetName='reader')]
param([Parameter(ParameterSetName='planner')][switch]$Planner, [Parameter(ParameterSetName='people')][switch]$People, [Parameter(ParameterSetName='catalog')][switch]$Catalog)
$ErrorActionPreference = 'Stop'
$file = if ($Catalog) { 'web-catalog.xml' } elseif ($People) { 'web-people.xml' } elseif ($Planner) { 'web-planner.xml' } else { 'web-reader.xml' }
$credential = Import-Clixml -LiteralPath (Join-Path $env:LOCALAPPDATA ("CampusGuard\" + $file))
Set-Clipboard -Value $credential.GetNetworkCredential().Password
Write-Output ("Password copied for " + $credential.UserName + ". Paste at http://127.0.0.1:8080/admin/index.html")
