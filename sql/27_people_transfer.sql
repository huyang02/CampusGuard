-- Apply after 21 and 22. Opening the feature for Web operators is a separate step.
CREATE TABLE IF NOT EXISTS ci_person_transfer (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  person_id BIGINT NOT NULL,
  person_version INT UNSIGNED NOT NULL,
  source_id BIGINT NOT NULL,
  target_id BIGINT NOT NULL,
  sender_id BIGINT NOT NULL,
  receiver_id BIGINT NOT NULL,
  roles JSON NOT NULL,
  reason VARCHAR(500) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  status ENUM('pending','accepted','rejected','withdrawn') NOT NULL DEFAULT 'pending',
  decided_at DATETIME(3),
  decision_reason VARCHAR(500),
  CHECK (source_id<>target_id AND sender_id<>receiver_id AND person_id NOT IN (sender_id,receiver_id)),
  CHECK ((status='pending' AND decided_at IS NULL AND decision_reason IS NULL) OR
         (status<>'pending' AND decided_at IS NOT NULL AND decision_reason IS NOT NULL)),
  FOREIGN KEY(person_id) REFERENCES ci_account(id),
  FOREIGN KEY(sender_id) REFERENCES ci_account(id),
  FOREIGN KEY(receiver_id) REFERENCES ci_account(id),
  FOREIGN KEY(source_id) REFERENCES ci_area(id),
  FOREIGN KEY(target_id) REFERENCES ci_area(id),
  INDEX ix_transfer_person(person_id,status,created_at),
  INDEX ix_transfer_sender(sender_id,id),
  INDEX ix_transfer_receiver(receiver_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='双人确认的楼栋间人员移交';
GRANT SELECT, INSERT(person_id,person_version,source_id,target_id,sender_id,receiver_id,roles,reason),
  UPDATE(status,decided_at,decision_reason) ON campus_guard.ci_person_transfer TO 'campus_guard'@'127.0.0.1';
