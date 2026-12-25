-- Apply once to the application database after 16. Existing points stay uncalibrated.
ALTER TABLE ci_point
  ADD latitude DECIMAL(9,6) NULL COMMENT 'GCJ-02 纬度',
  ADD longitude DECIMAL(9,6) NULL COMMENT 'GCJ-02 经度',
  ADD CONSTRAINT ck_point_geo CHECK ((latitude IS NULL AND longitude IS NULL) OR
    (latitude IS NOT NULL AND longitude IS NOT NULL AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180));
ALTER TABLE ci_task_point
  ADD location_accuracy INT UNSIGNED NULL COMMENT '自愿提供的定位精度（米）',
  ADD location_distance INT UNSIGNED NULL COMMENT '客户端估算的点位距离（米），仅辅助';
CREATE TABLE ci_route (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  area_id BIGINT NOT NULL,
  name VARCHAR(100) NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  FOREIGN KEY(area_id) REFERENCES ci_area(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE ci_route_revision (
  route_id BIGINT NOT NULL,
  revision INT UNSIGNED NOT NULL,
  name VARCHAR(100) NOT NULL,
  points_json JSON NOT NULL,
  author_id BIGINT NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY(route_id,revision),
  FOREIGN KEY(route_id) REFERENCES ci_route(id),
  FOREIGN KEY(author_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE ci_plan
  ADD route_id BIGINT NULL,
  ADD route_version INT UNSIGNED NULL,
  ADD FOREIGN KEY(route_id,route_version) REFERENCES ci_route_revision(route_id,revision);
GRANT UPDATE (latitude,longitude) ON campus_guard.ci_point TO 'campus_guard'@'127.0.0.1';
GRANT UPDATE (location_accuracy,location_distance) ON campus_guard.ci_task_point TO 'campus_guard'@'127.0.0.1';
GRANT INSERT, UPDATE (name,version,active) ON campus_guard.ci_route TO 'campus_guard'@'127.0.0.1';
GRANT INSERT ON campus_guard.ci_route_revision TO 'campus_guard'@'127.0.0.1';
GRANT INSERT (route_id,route_version) ON campus_guard.ci_plan TO 'campus_guard'@'127.0.0.1';
