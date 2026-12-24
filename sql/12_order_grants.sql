-- Existing 09 and 11 grants cover order events, receipts and notices.
GRANT UPDATE (assignee_id,due_at,priority,status,version)
  ON campus_guard.ci_work_order TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (reason)
  ON campus_guard.ci_order_event TO 'campus_guard'@'127.0.0.1';
