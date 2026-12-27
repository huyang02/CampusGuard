-- Apply after 17_field_routes.sql to the local application account.
-- Draft replacement only. No new rights on points, templates, tasks or records.
GRANT UPDATE (owner_id,shift_key,schedule_kind,start_date,end_date,weekdays,start_local,end_local,route_id,route_version)
  ON campus_guard.ci_plan TO 'campus_guard'@'127.0.0.1';
GRANT DELETE ON campus_guard.ci_plan_point TO 'campus_guard'@'127.0.0.1';
