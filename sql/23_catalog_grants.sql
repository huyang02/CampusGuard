-- W3 仅增改区域与点位展示信息，不允许移动层级、改物理编号或删除历史记录。
GRANT INSERT (parent_id,kind,name,area_code), UPDATE (name,version)
  ON campus_guard.ci_area TO 'campus_guard'@'127.0.0.1';
GRANT UPDATE (label,enabled) ON campus_guard.ci_point TO 'campus_guard'@'127.0.0.1';
