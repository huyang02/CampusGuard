GRANT INSERT (order_id,round_no,worker_id,note,submitted_at)
  ON campus_guard.ci_repair_round TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (round_id,reviewer_id,decision,reason,reviewed_at)
  ON campus_guard.ci_review TO 'campus_guard'@'127.0.0.1';
GRANT UPDATE (closed_at) ON campus_guard.ci_work_order TO 'campus_guard'@'127.0.0.1';
