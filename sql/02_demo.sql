-- 仅供空白演示库，使用虚构人员。时间列全部为 UTC，本地日期为 2026-12-21。
SET NAMES utf8mb4;
SET time_zone = '+00:00';
START TRANSACTION;
INSERT INTO ci_account(id,person_no,display_name,binding) VALUES
(1,'I1','林澈','approved'),(2,'I2','贺明','approved'),
(3,'W1','陈航','approved'),(4,'W2','方桐','approved'),
(5,'M1','周宁','approved'),(6,'M2','何静','approved'),(7,'M3','苏晨','approved'),
(8,'S1','许然','approved'),(9,'S2','陆秋','approved');
INSERT INTO ci_account_role(id,user_id,role_code) VALUES
(11,1,'inspector'),(12,2,'inspector'),(13,3,'worker'),(14,4,'worker'),(15,5,'admin'),
(16,6,'admin'),(17,6,'worker'),(18,7,'admin'),(19,8,'student'),(20,9,'student'),(21,5,'inspector');
INSERT INTO ci_area(id,parent_id,kind,name,area_code) VALUES
(1,NULL,'campus','演示校区','MAIN'),(2,1,'building','教学楼 A 栋','A'),(3,1,'building','教学楼 B 栋','B'),
(11,2,'floor','一楼','A1'),(12,2,'floor','二楼','A2'),(13,2,'floor','三楼','A3');
INSERT INTO ci_account_area(account_role_id,area_id) VALUES
(11,2),(12,2),(13,2),(14,2),(15,2),(16,2),(17,2),(18,3),(19,1),(20,1),(21,3);
INSERT INTO ci_point(id,area_id,code,label) VALUES
(101,11,'CI:A:1:LOBBY','一楼大厅'),(102,13,'CI:A:3:HALL','三楼走廊'),(103,12,'CI:A:2:EAST','二楼东侧楼梯口');
INSERT INTO ci_template(id,area_id,name) VALUES (10,2,'公共区域通行与照明');
INSERT INTO ci_template_version(id,template_id,revision,items_json) VALUES
(11,10,1,'[{"key":"passage","name":"通道","standard":"记录通行情况","category":"passage","minAbnormalPhotos":1},{"key":"light","name":"照明","standard":"记录照明情况","category":"light","minAbnormalPhotos":1}]');
INSERT INTO ci_plan(id,area_id,owner_id,shift_key,schedule_kind,start_date,end_date,weekdays,start_local,end_local,status) VALUES
(1,2,1,'AM','weekly','2026-12-21','2026-12-22','[1,2]','08:00','09:00','active'),
(2,2,1,'PM','weekly','2026-12-21','2026-12-22','[1,2]','19:00','20:00','active'),
(3,2,1,'EXTRA','once','2026-12-21','2026-12-21',NULL,'15:00','16:00','paused');
INSERT INTO ci_plan_point(plan_id,point_id,template_version_id,seq)
SELECT p.id,t.id,11,t.id-100 FROM ci_plan p CROSS JOIN ci_point t;
INSERT INTO ci_task(id,plan_id,area_id,service_date,shift_key,start_at,due_at,status,completed_at) VALUES
(200,1,2,'2026-12-21','AM','2026-12-21 00:00','2026-12-21 01:00','completed','2026-12-21 00:50'),
(300,2,2,'2026-12-21','PM','2026-12-21 11:00','2026-12-21 12:00','completed','2026-12-21 12:15'),
(400,3,2,'2026-12-21','EXTRA','2026-12-21 07:00','2026-12-21 08:00','cancelled',NULL),
(500,1,2,'2026-12-22','AM','2026-12-22 00:00','2026-12-22 01:00','pending',NULL);
INSERT INTO ci_task_point(id,task_id,point_id,assignee_id,seq,snapshot_json,status,verified_by,verified_at,verified_qr_version)
SELECT t.id*10+p.seq,t.id,p.point_id,IF(t.id=300 AND p.seq=3,2,1),p.seq,
 JSON_OBJECT('name',q.label,'templateVersionId','11','items',v.items_json),
 IF(t.status='completed','inspected','pending'),
 IF(t.status='completed',IF(t.id=300 AND p.seq=3,2,1),NULL),
 IF(t.status='completed',IF(t.id=300 AND p.seq=3,'2026-12-21 12:12:00',DATE_ADD(t.start_at,INTERVAL (p.seq*10) MINUTE)),NULL),
 IF(t.status='completed',1,NULL)
FROM ci_task t JOIN ci_plan_point p ON p.plan_id=t.plan_id JOIN ci_point q ON q.id=p.point_id
JOIN ci_template_version v ON v.id=p.template_version_id;
INSERT INTO ci_task_event(task_id,task_point_id,action,actor_id,old_owner,new_owner,reason,created_at) VALUES
(400,NULL,'cancel',5,NULL,NULL,'临时任务取消','2026-12-21 06:00'),
(300,3003,'block',1,NULL,NULL,'现场封闭','2026-12-21 11:45'),
(300,3003,'missed',NULL,NULL,NULL,'到期未查','2026-12-21 12:00'),
(300,3003,'makeup',5,1,2,'重新开放，安排补巡','2026-12-21 12:05');
INSERT INTO ci_inspection(id,task_point_id,inspector_id,submitted_at) VALUES
(701,2001,1,'2026-12-21 00:12'),(702,2002,1,'2026-12-21 00:25'),(703,2003,1,'2026-12-21 00:50'),
(704,3001,1,'2026-12-21 11:14'),(705,3002,1,'2026-12-21 11:25'),(706,3003,2,'2026-12-21 12:15');
INSERT INTO ci_item_result(id,inspection_id,item_key,verdict,note)
SELECT id*10+1,id,'passage',IF(id=706,'abnormal','normal'),IF(id=706,'纸箱堆放',NULL) FROM ci_inspection
UNION ALL SELECT id*10+2,id,'light','normal',NULL FROM ci_inspection;
INSERT INTO ci_work_order(id,code,point_id,category,status,assignee_id,due_at,closed_at,created_at,version) VALUES
(620,'A201',103,'passage','closed',3,'2026-12-21 13:00','2026-12-21 12:55','2026-12-21 12:15',6),
(621,'A202',101,'light','review',4,'2026-12-21 12:45',NULL,'2026-12-21 11:30',3),
(622,'A203',103,'passage','void',NULL,NULL,NULL,'2026-12-21 12:19',2);
UPDATE ci_work_order SET merged_into_id=620 WHERE id=622;
INSERT INTO ci_report(id,reporter_id,source,item_result_id,point_id,category,note,status,order_id,created_at) VALUES
(810,2,'inspection',7061,103,'passage','楼梯口堆有纸箱','linked',620,'2026-12-21 12:15'),
(811,8,'student',NULL,101,'light','大厅灯不亮','linked',621,'2026-12-21 11:28'),
(812,9,'student',NULL,103,'passage','楼梯口纸箱阻碍通行','linked',620,'2026-12-21 12:18');
INSERT INTO ci_report_event(report_id,actor_id,action,from_state,to_state,reason,payload,created_at) VALUES
(812,5,'merge','linked','linked','现场问题相同','{"from":"622","to":"620"}','2026-12-21 12:21');
INSERT INTO ci_repair_round(id,order_id,round_no,worker_id,note,submitted_at) VALUES
(921,620,1,3,'清理部分纸箱','2026-12-21 12:30'),
(922,620,2,3,'通道已清空','2026-12-21 12:50'),
(923,621,1,4,'灯具已更换','2026-12-21 12:20');
INSERT INTO ci_review(round_id,reviewer_id,decision,reason,reviewed_at) VALUES
(921,5,'return','请清走剩余纸箱','2026-12-21 12:35'),
(922,5,'approve',NULL,'2026-12-21 12:55');
INSERT INTO ci_order_event(order_id,actor_id,action,from_state,to_state,created_at) VALUES
(620,5,'assign','unassigned','assigned','2026-12-21 12:22'),
(620,3,'submit','assigned','review','2026-12-21 12:30'),
(620,5,'return','review','assigned','2026-12-21 12:35'),
(620,3,'submit','assigned','review','2026-12-21 12:50'),
(620,5,'approve','review','closed','2026-12-21 12:55'),
(621,5,'assign','unassigned','assigned','2026-12-21 11:35'),
(621,4,'submit','assigned','review','2026-12-21 12:20'),
(622,5,'merge','unassigned','void','2026-12-21 12:21');
-- 仅模拟文件元数据，非真实存储地址
INSERT INTO ci_attachment(id,storage_key,uploader_id,status,size_bytes) VALUES
(901,'demo/810',2,'bound',1024),(902,'demo/811',8,'bound',1024),(903,'demo/812',9,'bound',1024),
(904,'demo/921',3,'bound',1024),(905,'demo/922',3,'bound',1024),(906,'demo/923',4,'bound',1024);
INSERT INTO ci_attachment_ref(file_id,owner_type,owner_id) VALUES
(901,'item',7061),(901,'report',810),(902,'report',811),(903,'report',812),
(904,'round',921),(905,'round',922),(906,'round',923);
INSERT INTO ci_notice(recipient_id,event_key,title,target_type,target_id) VALUES
(2,'review:922','隐患已处理','report',810),(9,'review:922','隐患已处理','report',812);
COMMIT;
