# CampusGuard 服务端 · M1

基于 [RuoYi-Vue 72973e0](https://github.com/yangzongzhuan/RuoYi-Vue/tree/72973e0687b1aa371c942cc7d7727c2f4d5635ce)，保留 [MIT 许可](LICENSE)。父工程裁剪为 common、system、framework 和自研 campus-api。入口只扫描 cn.campusguard，显式导入若依 RedisCache。后台登录、菜单、若依用户映射、定时任务和代码生成器均未启用。M1 使用 ci_account 预绑定微信身份，等接入 Web 再对接 sys_user_id。

## 本地复测

从项目根目录运行，使用 JDK 17、Maven、Node 22 和 MySQL 8。Windows 临时实例所需的独立 Redis 测试程序见 [环境说明](../docs/10-数据库实施与若依选型验证.md)。不需要另行下载若依源码。

```powershell
mvn.cmd -B -ntp -f server/pom.xml package
node tools/verify-mysql.cjs --campus
```

测试脚本使用 34179、36379、38197 三个本地端口与临时回环 HTTP 服务。仅在测试进程使用随机端口模拟微信 code 换取身份，真实 API、Redis 会话和 SQL 参与验证。campus.integration-port 仅限脚本传入，平时保持为 0。勿与 --boot 同时使用。成功后测试实例关闭。

## 常驻开发环境

1. 在独立空库 campus_guard 执行 [建表](../sql/01_schema.sql)。仅在空白演示环境导入 [样例](../sql/02_demo.sql)。开发库账号默认为 campus_guard，读取班次只需查询权限，绑定功能还需下文的列级授权。此前临时测试库不可复用。
2. 在启动进程环境配置 CAMPUS_DB_PASSWORD。连接地址、账号可分别用 SPRING_DATASOURCE_URL、SPRING_DATASOURCE_USERNAME 覆盖。Redis 默认 127.0.0.1:6379，按需配置 SPRING_DATA_REDIS_HOST、SPRING_DATA_REDIS_PORT 和 SPRING_DATA_REDIS_PASSWORD。
3. 配置服务端 CAMPUS_WECHAT_APPID、CAMPUS_WECHAT_SECRET，确保与微信端项目一致。将受控测试人员在该应用下的 OpenID 预先映射到 ci_account.binding_key，binding 需为 approved。未匹配时进入绑定申请。不要提交凭据、真实 OpenID 或测试账号映射。
4. 运行 `java -jar server/campus-api/target/campus-api.jar`。默认只监听 127.0.0.1:8080，GET / 返回 CampusGuard。在微信开发者工具中以 pages/home/index 和参数 mode=live 启动。默认无参数仍进入独立演示。联调开放身份申请和本人任务查询，选择 2026-12-22 可核对样例早班。
5. 本地回环地址仅适用于同机工具。真机前须在 [请求模块](../miniprogram/api/live.js) 配置可访问的 HTTPS 服务地址和小程序请求域名。发布前需移除演示入口、切换正式地址并复测，当前版本仅供开发。

## 接口范围

[契约](../docs/openapi.json) 中已接入 POST /sessions/wechat、GET /me、GET /tasks、GET /tasks/{id} 和下节 4 个绑定操作，共同前缀 /api/v1。会话令牌有效期一小时，客户端只在页面内存中保存。登录失败重新获取微信 code。任务按班次开始日筛选，mine 按实际点位负责人过滤，managed 需管理员授权。详情 actions 包含 verify 时可核验，含 fill 时可填写并提交。另已实现区域、点位、模板、计划、调度及取消。

## 微信绑定申请与审核

开发版仅用于测试。配置 CAMPUS_WECHAT_APPID 与 CAMPUS_WECHAT_SECRET 后重启。管理员须事先由维护人员核实身份并绑定。新库先通过 tools/init-local.ps1 创建应用账号，由管理员执行 [列级授权](../sql/04_binding_grants.sql)。已有库只补授权，不重复建库。应用不需要 root 或删除权限。

1. 未登记微信首次登录只创建无权限的临时身份。GET /bindings/organizations 返回可选校区和楼栋。小程序选择与人员档案授权相同的区域并提交校内编号。POST /bindings 保存申请，不自动授予岗位。
2. 管理员以自己的会话调用 GET /bindings 获取辖区待审队列。必须通过校方渠道独立核验申请人身份。POST /bindings/{id}/review 传 requestId、version、decision 和 reason。审核界面尚未实现。驳回后可修正重提。
3. 审核通过仅支持同一区域、已有岗位、未绑定微信的普通档案。管理员及跨区域岗位需由维护人员单独核验。通过后临时身份停用，原会话无效。小程序刷新审核状态重新登录，沿用目标档案原有岗位和班次。
4. 申请与审核按操作者、操作和 requestId 保存回执。相同内容重试返回原结果，变更内容或版本过期返回 409。登录与申请接口仍需在试运行前增加频率限制，制定临时账号清理规则。

## M2 区域与点位管理（管理员接口）

先由数据库维护人员对本地开发账号执行 [点位列级授权](../sql/05_point_grants.sql)。使用 tools/start-local.ps1 时，签名密钥首次生成后保存在 Windows 用户目录下的 CampusGuard/qr-secret.xml，使用当前用户凭据保护。其他启动方式需固定配置 CAMPUS_QR_KEY（至少 32 字符）。不要将密钥加入仓库或 Apifox。更换签名密钥会影响旧码核验。

在 Apifox 重新导入 [业务契约](../docs/openapi.json)，前缀 /api/v1，使用已绑定管理员的 Bearer 令牌。以下请求在开发库会写入数据，自动测试使用独立库。

1. GET /areas 查看管理员辖区及其下级区域。parentId 筛选直属子区域。GET /points?areaId=11&enabled=true 查询直接挂在 11 号区域的点位。两者均先过滤辖区再分页。
2. POST /points 创建点位。示例请求体为 `{"requestId":"create-a1-001","areaId":"11","code":"A1-001","name":"东侧楼梯口"}`。成功返回 id、status、version、qrVersion 和 qrContent。编码最多 80 字符，名称最多 100 字符。
3. POST /points/{id}/reissue 使用上一步的 id 和记录 version。例如 `{"requestId":"replace-a1-001","version":0,"reason":"原标牌损坏"}`。成功返回新的 version、qrVersion、pointId 和 qrContent。版本过期或点位停用返回 409。网络重试复用同一请求号和原始内容，每次新操作另取请求号。
4. 只将原始 qrContent 编入二维码。内容含点位、码版本与签名。换码不修改历史实查记录。扫码核验时还需对照当前数据库版本和任务归属，核验已实现，打印界面尚待开发。现有演示二维码仅用于本地原型。

## M2 模板与排班

使用 [06 排班授权](../sql/06_planning_grants.sql) 补齐开发账号的列级权限。完整请求和验证见 [20 巡检计划联调](../docs/20-巡检计划联调与验收.md)。Spring 定时任务按上海时区检查今天应生成的计划，可用 CAMPUS_DISPATCH_INITIAL_MS 和 CAMPUS_DISPATCH_DELAY_MS 配置首次延时与间隔。

## M3 点位核验

开发库附加 [核验权限](../sql/07_verification_grants.sql)，班次状态权限沿用 06。POST /api/v1/task-points/{id}/verify 使用任务点位编号。请求体包含 requestId、任务点位的 version 和扫码得到的 qrContent。二维码使用点位创建或换发时的原始内容，演示打印页的旧码不能用于真实联调。

本人任务在开放时间内返回 verify 操作。核验成功后状态变成 verified，班次进入 in_progress，实查数不变。重复请求需使用原请求号和原始内容。二维码换发后，未提交点位重新核验。扫码只能验证点位码，不能证明本人到场。正式提交时仍需复核人员、点位状态和码版本。

## M3 检查草稿与照片暂存

开发库应用 [08 附件授权](../sql/08_attachment_grants.sql)。确认服务账号可写用户目录下的 .campusguard/photos，可通过 CAMPUS_PHOTOS 指定独立的非公开目录。每个环境单独存储，运行期间不要更换目录。

用巡检员会话在 Apifox 请求 POST /api/v1/attachments。选择 multipart/form-data，添加文本 requestId 和单个文件 file。测试 JPEG 或 PNG，原始和处理后的文件均限 5 MiB，最多 1600 万像素。服务端重新编码并返回 fileId、ready 和 expiresAt。网络失败时原样重试，同一请求号换文件返回 409。暂存 24 小时，默认每 15 分钟清理一批过期且未绑定的照片，每批最多 100 张。

小程序 mode=live 中，核验后点位 actions 含 fill 可填写。异常项最多拍 6 张。移除仅解除本页关联，照片到期清理。检查表仅在本页内存中保留，重新登录、点位版本变化或退出页面后需重新填写。已绑定附件的原图预览待开发。

## M3 整点提交和结果回查

在 04、06、07、08 授权基础上应用 [09 实查授权](../sql/09_inspection_grants.sql)。仅向开发库账号授予实查相关的列级写权限。不要重复初始化已有数据。

1. 巡检员在当前班次核验点位，取得任务点位 id、最新 version 和全部检查项。按模板要求逐项填写，异常项先暂存本人照片。
2. 在 Apifox 调用 POST /api/v1/task-points/{id}/submit。[提交请求与回执](../docs/09-关键业务时序与接口.md)中的编号和版本请换成当前班次的实际值。正常项只传 key 和 verdict。异常项还要填写 note 和 fileIds。照片不能跨项复用。超时后原样重试。
3. 首次成功返回 inspectionId。同点位同类别已有未结工单时，新上报保留为 pending，管理员收到待核实通知。否则创建待派工单。一个点位只计一次实查，最后一处提交后班次完成。派单及后续处置仍待接入。
4. 调用 GET /api/v1/inspections/{inspectionId}，原巡检员须仍有该点位权限，辖区管理员也可查。返回逐项结论、附件编号与原提交回执。旧样例缺少请求回执，按提交时间和记录编号还原当时剩余数。
5. 运行 `node tools/verify-mysql.cjs --campus --contract`，脚本仅在隔离库模拟上报写入失败，验证回滚、原请求重试、分单、通知范围、并发和已完成班次的历史回执。真实库无需创建测试触发器。
