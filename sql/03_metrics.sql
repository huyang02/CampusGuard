-- 截至北京时间 2026-12-21 21:00 的演示快照。适用于已截取到统计时刻的数据。
SET time_zone='+00:00';
SET @day='2026-12-21', @building=2, @cut='2026-12-21 13:00:00';
SET @begin_utc=TIMESTAMP(@day)-INTERVAL 8 HOUR;
WITH due AS (
  SELECT id,due_at,completed_at FROM ci_task
  WHERE area_id=@building AND service_date=@day AND status<>'cancelled' AND due_at<=@cut
), task_counts AS (
  SELECT COUNT(*) due_tasks, COUNT(IF(completed_at<=@cut,1,NULL)) completed_tasks,
    COUNT(IF(completed_at<=due_at,1,NULL)) on_time_tasks FROM due
), missed AS (
  SELECT COUNT(*) missed_points, COUNT(IF(i.id IS NULL OR i.submitted_at>@cut,1,NULL)) outstanding
  FROM due d JOIN ci_task_point p ON p.task_id=d.id
  LEFT JOIN ci_inspection i ON i.task_point_id=p.id
  WHERE i.id IS NULL OR i.submitted_at>d.due_at
), work_counts AS (
  SELECT COUNT(*) valid_orders,COUNT(IF(w.closed_at<=@cut,1,NULL)) closed_orders,
    COUNT(IF(w.status IN ('assigned','review') AND w.due_at<@cut,1,NULL)) overdue_orders
  FROM ci_work_order w JOIN ci_point p ON w.point_id=p.id JOIN ci_area a ON a.id=p.area_id
  WHERE a.parent_id=@building AND w.status<>'void' AND w.created_at>=@begin_utc
    AND w.created_at<@begin_utc+INTERVAL 1 DAY AND w.created_at<=@cut
)
SELECT t.*,m.*,w.*,
  ROUND(100.0*completed_tasks/NULLIF(due_tasks,0),1) completion_pct,
  ROUND(100.0*on_time_tasks/NULLIF(due_tasks,0),1) punctual_pct,
  ROUND(100.0*closed_orders/NULLIF(valid_orders,0),1) closure_pct
FROM task_counts t CROSS JOIN missed m CROSS JOIN work_counts w;
