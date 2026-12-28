-- 在已选中的 CampusGuard 库补齐全部消息的时间排序索引。保留未读查询的 ix_inbox。
SET @notice_ddl=IF(EXISTS(
  SELECT 1 FROM information_schema.statistics
   WHERE table_schema=DATABASE() AND table_name='ci_notice' AND index_name='ix_notice_timeline'
),'SELECT 1','CREATE INDEX ix_notice_timeline ON ci_notice(recipient_id,created_at,id)');
PREPARE campus_notice_index FROM @notice_ddl;
EXECUTE campus_notice_index;
DEALLOCATE PREPARE campus_notice_index;
