-- Local development account. No DELETE, schema changes or unrelated tables.
GRANT INSERT (area_id,name), UPDATE (version) ON campus_guard.ci_template TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (template_id,revision,items_json) ON campus_guard.ci_template_version TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (area_id,owner_id,shift_key,schedule_kind,start_date,end_date,weekdays,start_local,end_local),
      UPDATE (status,version) ON campus_guard.ci_plan TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (plan_id,point_id,template_version_id,seq) ON campus_guard.ci_plan_point TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (plan_id,area_id,service_date,shift_key,start_at,due_at),
      UPDATE (status,version) ON campus_guard.ci_task TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (task_id,point_id,assignee_id,seq,snapshot_json) ON campus_guard.ci_task_point TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (task_id,action,actor_id,new_owner,reason) ON campus_guard.ci_task_event TO 'campus_guard'@'127.0.0.1';
