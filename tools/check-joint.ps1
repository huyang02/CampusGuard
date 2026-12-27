# Local W5 acceptance only. All identifiers are internal numeric IDs.
[CmdletBinding()]
param(
  [ValidateRange(1,9223372036854775807)][long]$TaskId,
  [ValidateRange(1,9223372036854775807)][long]$ReportId,
  [ValidateRange(1,9223372036854775807)][long]$OrderId
)
$ErrorActionPreference='Stop'
$queries=@("SET time_zone = '+00:00'; START TRANSACTION READ ONLY;")
if (!$TaskId -and !$ReportId -and !$OrderId) {
  $queries+=@'
SELECT COUNT(*) AS school_logins,COALESCE(SUM(initial_password),0) AS initial_password_flags FROM ci_campus_password;
SELECT t.id AS task,t.service_date,t.status,COUNT(*) AS wechat_stops,
       SUM(tp.status='inspected') AS inspected
  FROM ci_task t JOIN ci_task_point tp ON tp.task_id=t.id
  JOIN ci_account a ON a.id=tp.assignee_id
  WHERE a.binding='approved' AND a.binding_key IS NOT NULL
    AND t.service_date=DATE(UTC_TIMESTAMP()+INTERVAL 8 HOUR)
  GROUP BY t.id ORDER BY t.id;
SELECT scene,COUNT(*) AS pending_grants FROM ci_subscription
  WHERE active=1 AND valid_until>UTC_TIMESTAMP(3) GROUP BY scene;
'@
  Write-Output 'Today (UTC+8), all WeChat-linked inspectors. No task rows means no matching shift.'
}
if ($TaskId) {
  $queries+=@"
SELECT COUNT(*) AS matching_tasks FROM ci_task WHERE id=$TaskId;
SELECT tp.id AS stop,tp.seq,tp.status,tp.verified_at IS NOT NULL AS scanned,
       tp.verified_qr_version=p.qr_version AS matches_current_label,
       i.id AS inspection,tp.location_distance AS distance_m,tp.location_accuracy AS accuracy_m,
       COUNT(DISTINCT f.file_id) AS item_photos,
       GROUP_CONCAT(DISTINCT r.id ORDER BY r.id) AS reports,
       GROUP_CONCAT(DISTINCT r.order_id ORDER BY r.order_id) AS orders
  FROM ci_task_point tp JOIN ci_point p ON p.id=tp.point_id
  LEFT JOIN ci_inspection i ON i.task_point_id=tp.id
  LEFT JOIN ci_item_result x ON x.inspection_id=i.id
  LEFT JOIN ci_attachment_ref f ON f.owner_type='item' AND f.owner_id=x.id
  LEFT JOIN ci_report r ON r.item_result_id=x.id
  WHERE tp.task_id=$TaskId GROUP BY tp.id,p.qr_version,i.id ORDER BY tp.seq;
"@
}
if ($ReportId) {
  $queries+=@"
SELECT COUNT(*) AS matching_reports FROM ci_report WHERE id=$ReportId;
SELECT r.id AS report,r.status,r.order_id,COUNT(f.file_id) AS photos
  FROM ci_report r LEFT JOIN ci_attachment_ref f ON f.owner_type='report' AND f.owner_id=r.id
  WHERE r.id=$ReportId GROUP BY r.id;
"@
}
if ($OrderId) {
  $queries+=@"
SELECT COUNT(*) AS matching_orders FROM ci_work_order WHERE id=$OrderId;
SELECT o.id AS work_order,o.status,o.version,rr.round_no,v.decision,COUNT(f.file_id) AS repair_photos
  FROM ci_work_order o LEFT JOIN ci_repair_round rr ON rr.order_id=o.id
  LEFT JOIN ci_review v ON v.round_id=rr.id
  LEFT JOIN ci_attachment_ref f ON f.owner_type='round' AND f.owner_id=rr.id
  WHERE o.id=$OrderId GROUP BY o.id,rr.round_no,v.decision ORDER BY rr.round_no;
SELECT id AS event,action,from_state,to_state,created_at AS at_utc
  FROM ci_order_event WHERE order_id=$OrderId ORDER BY created_at,id;
"@
}
if ($ReportId -or $OrderId) {
  Write-Output 'Push jobs: sent means API accepted only. Confirm receipt and tap on the phone.'
  $queries+=@"
SELECT scene,target_id,state,result_code,COUNT(*) AS jobs FROM ci_push_job
  WHERE (scene='report' AND target_id=$ReportId)
     OR (scene IN ('assign','returned','review') AND target_id=$OrderId)
  GROUP BY scene,target_id,state,result_code;
"@
}
$queries+='COMMIT;'
$account=Import-Clixml -LiteralPath (Join-Path $env:LOCALAPPDATA 'CampusGuard\campus-3306.xml')
$previous=$env:MYSQL_PWD
try {
  $env:MYSQL_PWD=$account.GetNetworkCredential().Password
  ($queries -join "`n") | mysql.exe --no-defaults --protocol=tcp --host=127.0.0.1 --port=3306 "--user=$($account.UserName)" --default-character-set=utf8mb4 --batch campus_guard
  if ($LASTEXITCODE) { throw 'Could not read local acceptance data.' }
} finally {
  $env:MYSQL_PWD=$previous
}
