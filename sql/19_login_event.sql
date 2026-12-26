CREATE TABLE IF NOT EXISTS ci_login_event (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '登录流水号，不作为登录凭据',
  user_id BIGINT NOT NULL COMMENT '账号',
  method ENUM('wechat','student') NOT NULL COMMENT '微信或学号',
  platform VARCHAR(16) NOT NULL COMMENT '客户端声明的平台类别，不作为身份凭据',
  started_at DATETIME(3) NOT NULL COMMENT '登录时间 UTC',
  expires_at DATETIME(3) NOT NULL COMMENT '固定到期时间 UTC',
  ended_at DATETIME(3) NULL COMMENT '提前结束时间 UTC',
  end_reason ENUM('logout','replaced','password','expired') NULL COMMENT '会话结束原因',
  active_user BIGINT GENERATED ALWAYS AS (IF(end_reason IS NULL,user_id,NULL)) STORED COMMENT '每人至多一条未结束记录',
  UNIQUE KEY uq_login_active(active_user),
  KEY ix_login_history(user_id,id),
  FOREIGN KEY(user_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='账号登录记录，不存储令牌或设备标识';
GRANT SELECT, INSERT (user_id,method,platform,started_at,expires_at), UPDATE (ended_at,end_reason) ON campus_guard.ci_login_event TO 'campus_guard'@'127.0.0.1';
