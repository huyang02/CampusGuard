CREATE TABLE IF NOT EXISTS ci_subscription (
  user_id BIGINT NOT NULL COMMENT '收件账号',
  scene VARCHAR(16) NOT NULL COMMENT '提醒场景',
  version INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '授权版本',
  template_id VARCHAR(128) COLLATE utf8mb4_bin NOT NULL COMMENT '对应的微信模板编号',
  binding_hash CHAR(64) NOT NULL COMMENT '应用与微信绑定标识摘要',
  valid_until DATETIME(3) NOT NULL COMMENT '本次提醒有效期 UTC',
  active BOOLEAN NOT NULL COMMENT '是否等待下一次事件',
  PRIMARY KEY (user_id,scene),
  FOREIGN KEY (user_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='单次微信提醒意向，每人每场景最多一条有效授权';

CREATE TABLE IF NOT EXISTS ci_push_job (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '提醒编号',
  user_id BIGINT NOT NULL COMMENT '收件账号',
  scene VARCHAR(16) NOT NULL COMMENT '提醒场景',
  event_key VARCHAR(128) NOT NULL COMMENT '业务事件键',
  target_id BIGINT NOT NULL COMMENT '上报、工单或登录记录编号',
  target_version INT UNSIGNED NOT NULL COMMENT '事件发生后的业务版本',
  grant_version INT UNSIGNED NOT NULL COMMENT '入队时的授权版本',
  binding_hash CHAR(64) NOT NULL COMMENT '应用与微信绑定标识摘要',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '入队时间 UTC',
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '最近变更时间 UTC',
  state ENUM('queued','sending','sent','skipped','failed','unknown') NOT NULL DEFAULT 'queued' COMMENT '发送状态',
  result_code INT NULL COMMENT '微信返回码',
  UNIQUE KEY uq_push_event (user_id,event_key),
  KEY ix_push_queue (state,id),
  FOREIGN KEY (user_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='微信提醒发送记录，sent 仅表示微信接口成功';
GRANT SELECT, INSERT (user_id,scene,template_id,binding_hash,valid_until,active), UPDATE (version,template_id,binding_hash,valid_until,active) ON campus_guard.ci_subscription TO 'campus_guard'@'127.0.0.1';
GRANT SELECT, INSERT (user_id,scene,event_key,target_id,target_version,grant_version,binding_hash), UPDATE (state,result_code) ON campus_guard.ci_push_job TO 'campus_guard'@'127.0.0.1';
