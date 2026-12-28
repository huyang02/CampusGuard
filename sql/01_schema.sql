-- CampusInspect / MySQL 8.0.16+ / 仅在选定的新库或未安装 ci_ 表的库执行一次
-- 时间为 UTC，service_date 为上海时区班次开始日。所有 ID 通过 API 传十进制字符串。
SET NAMES utf8mb4;
SET time_zone = '+00:00';

CREATE TABLE ci_account (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  sys_user_id BIGINT NULL UNIQUE COMMENT '若依用户编号，独立部署时为空',
  person_no VARCHAR(64) NOT NULL UNIQUE COMMENT '校内人员编号',
  display_name VARCHAR(80) NOT NULL COMMENT '显示姓名',
  binding_key VARCHAR(128) UNIQUE COMMENT '微信身份映射键',
  binding ENUM('unbound','pending','approved','rejected','disabled') NOT NULL DEFAULT 'unbound' COMMENT '绑定状态'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='人员档案';

CREATE TABLE IF NOT EXISTS ci_campus_password (
  user_id BIGINT NOT NULL PRIMARY KEY COMMENT '独立学号账号',
  login_role ENUM('student','inspector','worker','admin') CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs NOT NULL DEFAULT 'student' COMMENT '学号凭据获准使用的唯一岗位',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '密码版本，改密后旧会话失效',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  password_hash VARCHAR(160) NOT NULL COMMENT 'PBKDF2 算法、迭代数、随机盐和摘要',
  initial_password BOOLEAN NOT NULL DEFAULT TRUE COMMENT '登录后建议改密',
  FOREIGN KEY(user_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='学号登录凭据';

CREATE TABLE ci_area (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  parent_id BIGINT COMMENT '上级区域',
  kind ENUM('campus','building','floor') NOT NULL COMMENT '层级',
  name VARCHAR(100) NOT NULL COMMENT '区域名称',
  area_code VARCHAR(64) NOT NULL UNIQUE COMMENT '区域编号',
  FOREIGN KEY(parent_id) REFERENCES ci_area(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='校区楼栋楼层';

CREATE TABLE ci_account_role (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  user_id BIGINT NOT NULL COMMENT '人员',
  role_code ENUM('student','inspector','worker','admin') NOT NULL COMMENT '岗位',
  UNIQUE(user_id,role_code),
  FOREIGN KEY(user_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='人员岗位';

CREATE TABLE ci_account_area (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  account_role_id BIGINT NOT NULL COMMENT '所属人员岗位',
  area_id BIGINT NOT NULL COMMENT '授权区域',
  UNIQUE(account_role_id,area_id),
  FOREIGN KEY(account_role_id) REFERENCES ci_account_role(id),
  FOREIGN KEY(area_id) REFERENCES ci_area(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='人员辖区';

CREATE TABLE ci_binding (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  user_id BIGINT NOT NULL COMMENT '申请人',
  organization_id BIGINT NOT NULL COMMENT '申请所属区域',
  person_no VARCHAR(64) NOT NULL COMMENT '申请绑定编号',
  status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending' COMMENT '审核状态',
  reviewer_id BIGINT COMMENT '审核人',
  reason VARCHAR(500) COMMENT '审核意见',
  reviewed_at DATETIME(3) COMMENT '审核时间',
  KEY ix_binding_queue(organization_id,status,created_at),
  FOREIGN KEY(user_id) REFERENCES ci_account(id),
  FOREIGN KEY(organization_id) REFERENCES ci_area(id),
  FOREIGN KEY(reviewer_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='绑定申请及审核';

CREATE TABLE ci_point (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  area_id BIGINT NOT NULL COMMENT '所属楼层',
  code VARCHAR(80) NOT NULL UNIQUE COMMENT '物理点位编码',
  label VARCHAR(100) NOT NULL COMMENT '点位名称',
  enabled BOOLEAN NOT NULL DEFAULT TRUE COMMENT '是否启用',
  qr_version INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '换码时递增',
  FOREIGN KEY(area_id) REFERENCES ci_area(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='巡检点';

CREATE TABLE ci_template (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  area_id BIGINT NOT NULL COMMENT '管理区域',
  name VARCHAR(100) NOT NULL COMMENT '模板名称',
  FOREIGN KEY(area_id) REFERENCES ci_area(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='巡检模板';

CREATE TABLE ci_template_version (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  template_id BIGINT NOT NULL COMMENT '所属模板',
  revision INT UNSIGNED NOT NULL COMMENT '发布序号',
  items_json JSON NOT NULL COMMENT '检查项数组，包含键、名称、标准、类别与照片数',
  UNIQUE(template_id,revision),
  FOREIGN KEY(template_id) REFERENCES ci_template(id),
  CHECK(JSON_TYPE(items_json)='ARRAY' AND JSON_LENGTH(items_json)>0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='已发布模板版本';

CREATE TABLE ci_plan (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  area_id BIGINT NOT NULL COMMENT '执行区域',
  owner_id BIGINT NOT NULL COMMENT '默认巡检员',
  shift_key VARCHAR(64) NOT NULL COMMENT '班次标识',
  schedule_kind ENUM('once','weekly') NOT NULL COMMENT '排班类型',
  start_date DATE NOT NULL COMMENT '首次生效日',
  end_date DATE NOT NULL COMMENT '最后生效日',
  weekdays JSON COMMENT '每周执行日，周一为1',
  start_local TIME NOT NULL COMMENT '当地开始时间',
  end_local TIME NOT NULL COMMENT '早于开始时间时跨日',
  timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai' COMMENT '班次时区',
  status ENUM('draft','active','paused') NOT NULL DEFAULT 'draft' COMMENT '计划状态',
  FOREIGN KEY(area_id) REFERENCES ci_area(id),
  FOREIGN KEY(owner_id) REFERENCES ci_account(id),
  CHECK(end_date>=start_date AND start_local<>end_local),
  CHECK((schedule_kind='once' AND start_date=end_date AND weekdays IS NULL) OR
        (schedule_kind='weekly' AND weekdays IS NOT NULL AND JSON_TYPE(weekdays)='ARRAY' AND JSON_LENGTH(weekdays) BETWEEN 1 AND 7))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='一次性或每周巡检计划';

CREATE TABLE ci_plan_point (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  plan_id BIGINT NOT NULL COMMENT '计划',
  point_id BIGINT NOT NULL COMMENT '物理点位',
  template_version_id BIGINT NOT NULL COMMENT '发布的检查标准',
  seq INT UNSIGNED NOT NULL COMMENT '路线顺序',
  UNIQUE(plan_id,seq),
  UNIQUE(plan_id,point_id),
  FOREIGN KEY(plan_id) REFERENCES ci_plan(id),
  FOREIGN KEY(point_id) REFERENCES ci_point(id),
  FOREIGN KEY(template_version_id) REFERENCES ci_template_version(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='计划路线';

CREATE TABLE ci_task (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  plan_id BIGINT NOT NULL COMMENT '来源计划',
  area_id BIGINT NOT NULL COMMENT '任务区域快照',
  service_date DATE NOT NULL COMMENT '班次开始日',
  shift_key VARCHAR(64) NOT NULL COMMENT '班次快照',
  start_at DATETIME(3) NOT NULL COMMENT '开始',
  due_at DATETIME(3) NOT NULL COMMENT '原截止时间',
  status ENUM('pending','in_progress','completed','cancelled') NOT NULL DEFAULT 'pending' COMMENT '任务状态',
  completed_at DATETIME(3) COMMENT '全部实查时间',
  UNIQUE(plan_id,service_date,shift_key),
  KEY ix_task_area(area_id,service_date,status),
  KEY ix_task_due(status,due_at),
  FOREIGN KEY(plan_id) REFERENCES ci_plan(id),
  FOREIGN KEY(area_id) REFERENCES ci_area(id),
  CHECK(due_at>start_at),
  CHECK((status='completed')=(completed_at IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='按班次生成的任务';

CREATE TABLE ci_task_point (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  task_id BIGINT NOT NULL COMMENT '任务',
  point_id BIGINT NOT NULL COMMENT '物理点位',
  assignee_id BIGINT NOT NULL COMMENT '当前执行人',
  seq INT UNSIGNED NOT NULL COMMENT '顺序',
  snapshot_json JSON NOT NULL COMMENT '点位名、标准和模板版本',
  status ENUM('pending','verified','blocked','makeup','inspected') NOT NULL DEFAULT 'pending' COMMENT '点位状态',
  verified_by BIGINT COMMENT '核验人',
  verified_at DATETIME(3) COMMENT '核验时间',
  verified_qr_version INT UNSIGNED COMMENT '核验时码版本',
  UNIQUE(task_id,point_id),
  UNIQUE(task_id,seq),
  UNIQUE(task_id,id),
  KEY ix_point_worker(assignee_id,status,task_id),
  FOREIGN KEY(task_id) REFERENCES ci_task(id),
  FOREIGN KEY(point_id) REFERENCES ci_point(id),
  FOREIGN KEY(assignee_id) REFERENCES ci_account(id),
  FOREIGN KEY(verified_by) REFERENCES ci_account(id),
  CHECK((status IN ('verified','inspected') AND verified_by IS NOT NULL AND verified_by=assignee_id AND verified_at IS NOT NULL AND verified_qr_version IS NOT NULL)
    OR (status NOT IN ('verified','inspected') AND verified_by IS NULL AND verified_at IS NULL AND verified_qr_version IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='班次内独立检查义务';

CREATE TABLE ci_task_event (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  task_id BIGINT NOT NULL COMMENT '任务',
  task_point_id BIGINT COMMENT '任务点位，整单事件可空',
  action ENUM('publish','block','makeup','transfer','missed','cancel') NOT NULL COMMENT '调度动作',
  actor_id BIGINT COMMENT '操作人，自动任务可空',
  old_owner BIGINT COMMENT '转出人',
  new_owner BIGINT COMMENT '接收人',
  reason VARCHAR(500) COMMENT '调度原因',
  missed_point BIGINT GENERATED ALWAYS AS (IF(action='missed',task_point_id,NULL)) STORED COMMENT '每个点位只记一次漏巡',
  UNIQUE(missed_point),
  FOREIGN KEY(task_id) REFERENCES ci_task(id),
  FOREIGN KEY(task_id,task_point_id) REFERENCES ci_task_point(task_id,id),
  FOREIGN KEY(actor_id) REFERENCES ci_account(id),
  FOREIGN KEY(old_owner) REFERENCES ci_account(id),
  FOREIGN KEY(new_owner) REFERENCES ci_account(id),
  CHECK(action IN ('publish','cancel') OR task_point_id IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='调度历史与漏巡事实';

CREATE TABLE ci_inspection (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  task_point_id BIGINT NOT NULL UNIQUE COMMENT '每个任务点位只实查一次',
  inspector_id BIGINT NOT NULL COMMENT '实查人员',
  submitted_at DATETIME(3) NOT NULL COMMENT '提交时间',
  FOREIGN KEY(task_point_id) REFERENCES ci_task_point(id),
  FOREIGN KEY(inspector_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='点位检查回执';

CREATE TABLE ci_item_result (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  inspection_id BIGINT NOT NULL COMMENT '实查记录',
  item_key VARCHAR(128) NOT NULL COMMENT '快照内检查项键',
  verdict ENUM('normal','abnormal') NOT NULL COMMENT '检查结论',
  note VARCHAR(500) COMMENT '异常说明',
  UNIQUE(inspection_id,item_key),
  FOREIGN KEY(inspection_id) REFERENCES ci_inspection(id),
  CHECK(verdict='normal' OR (note IS NOT NULL AND CHAR_LENGTH(TRIM(note))>0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='逐项检查结论';

CREATE TABLE ci_work_order (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  code VARCHAR(64) NOT NULL UNIQUE COMMENT '工单展示编号',
  point_id BIGINT NOT NULL COMMENT '物理点位',
  category VARCHAR(128) NOT NULL COMMENT '隐患类别',
  priority ENUM('regular','priority') NOT NULL DEFAULT 'regular' COMMENT '优先级',
  status ENUM('unassigned','assigned','review','closed','void') NOT NULL DEFAULT 'unassigned' COMMENT '处理状态',
  assignee_id BIGINT COMMENT '当前整改员',
  due_at DATETIME(3) COMMENT '整改期限',
  closed_at DATETIME(3) COMMENT '通过复查时间',
  merged_into_id BIGINT COMMENT '并入的有效单',
  KEY ix_order_work(assignee_id,status,due_at),
  UNIQUE(point_id,id),
  KEY ix_order_match(point_id,category,status),
  FOREIGN KEY(point_id) REFERENCES ci_point(id),
  FOREIGN KEY(assignee_id) REFERENCES ci_account(id),
  FOREIGN KEY(merged_into_id) REFERENCES ci_work_order(id),
  CHECK((status='closed')=(closed_at IS NOT NULL)),
  CHECK(status IN ('unassigned','void') OR (assignee_id IS NOT NULL AND due_at IS NOT NULL)),
  CHECK(merged_into_id IS NULL OR status='void')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='整改工单';

CREATE TABLE ci_report (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  reporter_id BIGINT NOT NULL COMMENT '上报人',
  source ENUM('inspection','student') NOT NULL COMMENT '来源',
  item_result_id BIGINT UNIQUE COMMENT '对应异常检查项',
  point_id BIGINT NOT NULL COMMENT '物理点位',
  category VARCHAR(128) NOT NULL COMMENT '隐患类别',
  note VARCHAR(500) NOT NULL COMMENT '现场描述',
  status ENUM('pending','linked','invalid','withdrawn') NOT NULL DEFAULT 'pending' COMMENT '受理状态',
  order_id BIGINT COMMENT '当前关联工单',
  decision_reason VARCHAR(500) COMMENT '判定原因',
  decided_by BIGINT COMMENT '判定人',
  decided_at DATETIME(3) COMMENT '判定时间',
  KEY ix_report_mine(reporter_id,created_at),
  KEY ix_report_queue(point_id,status,created_at),
  FOREIGN KEY(reporter_id) REFERENCES ci_account(id),
  FOREIGN KEY(item_result_id) REFERENCES ci_item_result(id),
  FOREIGN KEY(point_id) REFERENCES ci_point(id),
  FOREIGN KEY(point_id,order_id) REFERENCES ci_work_order(point_id,id),
  FOREIGN KEY(decided_by) REFERENCES ci_account(id),
  CHECK((source='inspection')=(item_result_id IS NOT NULL)),
  CHECK((status='linked')=(order_id IS NOT NULL)),
  CHECK(status<>'withdrawn' OR source='student'),
  CHECK(CHAR_LENGTH(TRIM(note))>0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='现场上报';

CREATE TABLE ci_repair_round (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  order_id BIGINT NOT NULL COMMENT '工单',
  round_no INT UNSIGNED NOT NULL COMMENT '轮次，从1开始',
  worker_id BIGINT NOT NULL COMMENT '本轮整改人',
  note VARCHAR(500) NOT NULL COMMENT '处理说明',
  submitted_at DATETIME(3) NOT NULL COMMENT '提交时间',
  UNIQUE(order_id,round_no),
  FOREIGN KEY(order_id) REFERENCES ci_work_order(id),
  FOREIGN KEY(worker_id) REFERENCES ci_account(id),
  CHECK(round_no>0 AND CHAR_LENGTH(TRIM(note))>0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='整改轮次';

CREATE TABLE ci_review (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  round_id BIGINT NOT NULL UNIQUE COMMENT '整改轮次',
  reviewer_id BIGINT NOT NULL COMMENT '复查人',
  decision ENUM('approve','return') NOT NULL COMMENT '通过或退回',
  reason VARCHAR(500) COMMENT '意见',
  reviewed_at DATETIME(3) NOT NULL COMMENT '复查时间',
  FOREIGN KEY(round_id) REFERENCES ci_repair_round(id),
  FOREIGN KEY(reviewer_id) REFERENCES ci_account(id),
  CHECK(decision='approve' OR (reason IS NOT NULL AND CHAR_LENGTH(TRIM(reason))>0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='复查结论';

CREATE TABLE ci_report_event (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  report_id BIGINT NOT NULL COMMENT '业务对象',
  actor_id BIGINT COMMENT '操作人，自动事件可空',
  action VARCHAR(64) NOT NULL COMMENT '动作',
  from_state VARCHAR(32) COMMENT '之前状态',
  to_state VARCHAR(32) NOT NULL COMMENT '变更后状态',
  reason VARCHAR(500) COMMENT '原因',
  payload JSON COMMENT '责任人、来源等变化详情',
  KEY ix_report_timeline(report_id,created_at,id),
  FOREIGN KEY(report_id) REFERENCES ci_report(id),
  FOREIGN KEY(actor_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='上报历史';

CREATE TABLE ci_order_event (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  order_id BIGINT NOT NULL COMMENT '业务对象',
  actor_id BIGINT COMMENT '操作人，自动事件可空',
  action VARCHAR(64) NOT NULL COMMENT '动作',
  from_state VARCHAR(32) COMMENT '之前状态',
  to_state VARCHAR(32) NOT NULL COMMENT '变更后状态',
  reason VARCHAR(500) COMMENT '原因',
  payload JSON COMMENT '责任人、来源等变化详情',
  KEY ix_order_timeline(order_id,created_at,id),
  FOREIGN KEY(order_id) REFERENCES ci_work_order(id),
  FOREIGN KEY(actor_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='工单历史';

CREATE TABLE ci_attachment (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  storage_key VARCHAR(512) NOT NULL UNIQUE COMMENT '文件存储键',
  uploader_id BIGINT NOT NULL COMMENT '上传者',
  status ENUM('ready','bound','expired') NOT NULL COMMENT '暂存、已关联或过期',
  size_bytes BIGINT UNSIGNED NOT NULL COMMENT '字节数',
  expires_at DATETIME(3) COMMENT '暂存截止',
  KEY ix_file_expire(status,expires_at),
  FOREIGN KEY(uploader_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='文件元数据';

CREATE TABLE ci_attachment_ref (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  file_id BIGINT NOT NULL COMMENT '附件',
  owner_type ENUM('item','report','task_event','round') NOT NULL COMMENT '关联对象类型',
  owner_id BIGINT NOT NULL COMMENT '关联对象编号，服务层核对类型和归属',
  UNIQUE(file_id,owner_type,owner_id),
  KEY ix_file_owner(owner_type,owner_id),
  FOREIGN KEY(file_id) REFERENCES ci_attachment(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='证据归属';

CREATE TABLE ci_notice (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  recipient_id BIGINT NOT NULL COMMENT '收件人',
  event_key VARCHAR(128) NOT NULL COMMENT '来源事件键',
  title VARCHAR(128) NOT NULL COMMENT '摘要',
  target_type VARCHAR(32) NOT NULL COMMENT '目标类型',
  target_id BIGINT NOT NULL COMMENT '目标记录',
  read_at DATETIME(3) COMMENT '已读时间',
  UNIQUE(recipient_id,event_key),
  KEY ix_inbox(recipient_id,read_at,created_at),
  KEY ix_notice_timeline(recipient_id,created_at,id),
  FOREIGN KEY(recipient_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='个人站内通知';

CREATE TABLE ci_request_log (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  user_id BIGINT NOT NULL COMMENT '操作人',
  operation VARCHAR(191) NOT NULL COMMENT '含对象编号的操作路由',
  request_id VARCHAR(80) NOT NULL COMMENT '请求号',
  payload_summary VARCHAR(128) NOT NULL COMMENT '业务内容摘要',
  result_id BIGINT COMMENT '业务结果编号',
  response_snapshot JSON COMMENT '首次成功响应',
  UNIQUE(user_id,operation,request_id),
  FOREIGN KEY(user_id) REFERENCES ci_account(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='请求去重回执';

CREATE TABLE ci_point_anchor (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '内部编号',
  version INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '记录版本',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
  point_id BIGINT NOT NULL COMMENT '物理点位',
  model_version VARCHAR(64) NOT NULL COMMENT '模型版本',
  building_key VARCHAR(64) NOT NULL COMMENT '模型楼栋键',
  floor_key VARCHAR(64) NOT NULL COMMENT '模型楼层键',
  x DECIMAL(14,5) NOT NULL COMMENT '模型局部X',
  y DECIMAL(14,5) NOT NULL COMMENT '模型局部Y',
  z DECIMAL(14,5) NOT NULL COMMENT '模型局部Z',
  UNIQUE(point_id,model_version),
  FOREIGN KEY(point_id) REFERENCES ci_point(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs COMMENT='三维地图可选点位坐标';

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
