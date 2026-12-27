# Copies only on explicit invocation by the local Windows user.
[CmdletBinding(DefaultParameterSetName='reader')]
param([Parameter(ParameterSetName='receiver')][switch]$Receiver, [Parameter(ParameterSetName='audit')][switch]$Audit, [Parameter(ParameterSetName='statistics')][switch]$Statistics, [Parameter(ParameterSetName='planner')][switch]$Planner, [Parameter(ParameterSetName='people')][switch]$People, [Parameter(ParameterSetName='catalog')][switch]$Catalog, [Parameter(ParameterSetName='standards')][switch]$Standards, [Parameter(ParameterSetName='intake')][switch]$Intake, [Parameter(ParameterSetName='dispatch')][switch]$Dispatch, [Parameter(ParameterSetName='review')][switch]$Review, [Parameter(ParameterSetName='resolution')][switch]$Resolution)
$ErrorActionPreference = 'Stop'
$file = if ($Receiver) { 'web-receiver.xml' } elseif ($Audit) { 'web-audit.xml' } elseif ($Statistics) { 'web-statistics.xml' } elseif ($Resolution) { 'web-resolution.xml' } elseif ($Review) { 'web-review.xml' } elseif ($Dispatch) { 'web-dispatch.xml' } elseif ($Intake) { 'web-intake.xml' } elseif ($Standards) { 'web-standards.xml' } elseif ($Catalog) { 'web-catalog.xml' } elseif ($People) { 'web-people.xml' } elseif ($Planner) { 'web-planner.xml' } else { 'web-reader.xml' }
$credential = Import-Clixml -LiteralPath (Join-Path $env:LOCALAPPDATA ("CampusGuard\" + $file))
Set-Clipboard -Value $credential.GetNetworkCredential().Password
Write-Output ("Password copied for " + $credential.UserName + ". Paste at http://127.0.0.1:8080/admin/index.html")
