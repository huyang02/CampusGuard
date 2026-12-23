-- Existing 04, 08 and 09 grants cover receipts, photos, reports, new orders and notices.
GRANT UPDATE (version,status,order_id,decision_reason,decided_by,decided_at)
  ON campus_guard.ci_report TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (from_state,reason,payload)
  ON campus_guard.ci_report_event TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (from_state,payload)
  ON campus_guard.ci_order_event TO 'campus_guard'@'127.0.0.1';
