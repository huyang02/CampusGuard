-- 既有开发库升级与新库授权。人员及初始凭据独立安排，不提供公共账号。
CREATE TABLE IF NOT EXISTS ci_campus_password (
  user_id BIGINT NOT NULL PRIMARY KEY COMMENT '独立学号账号',
  login_role ENUM('student','inspector','worker','admin') CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs NOT NULL DEFAULT 'student' COMMENT '学号凭据获准使用的唯一岗位',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '密码版本，改密后旧会话失效',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  password_hash VARCHAR(160) NOT NULL COMMENT 'PBKDF2 算法、迭代数、随机盐和摘要',
  initial_password BOOLEAN NOT NULL DEFAULT TRUE COMMENT '登录后建议改密',
  FOREIGN KEY(user_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='学号登录凭据';
GRANT SELECT, UPDATE (password_hash,initial_password,version) ON campus_guard.ci_campus_password TO 'campus_guard'@'127.0.0.1';
