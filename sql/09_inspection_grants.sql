-- Existing grants 04, 06, 07 and 08 cover receipts, status and version updates.
GRANT UPDATE (completed_at) ON campus_guard.ci_task TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (task_point_id,inspector_id,submitted_at) ON campus_guard.ci_inspection TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (inspection_id,item_key,verdict,note) ON campus_guard.ci_item_result TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (file_id,owner_type,owner_id) ON campus_guard.ci_attachment_ref TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (reporter_id,source,item_result_id,point_id,category,note,status,order_id)
  ON campus_guard.ci_report TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (code,point_id,category) ON campus_guard.ci_work_order TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (report_id,actor_id,action,to_state) ON campus_guard.ci_report_event TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (order_id,actor_id,action,to_state) ON campus_guard.ci_order_event TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (recipient_id,event_key,title,target_type,target_id)
  ON campus_guard.ci_notice TO 'campus_guard'@'127.0.0.1';
