# CampusGuard 服务端 · 小程序与 Web W1

基于 [RuoYi-Vue 72973e0](https://github.com/yangzongzhuan/RuoYi-Vue/tree/72973e0687b1aa371c942cc7d7727c2f4d5635ce)，保留 [MIT 许可](LICENSE)。父工程裁剪为 common、system、framework 和自研 campus-api。入口只扫描 cn.campusguard，显式导入若依 RedisCache。Web 管理端通过独立 Spring Security 过滤链、若依 SecurityUtils 的 BCrypt 验证及五张用户权限表接入班次查询、排班和人员管理，以 ci_account.sys_user_id 显式映射。未启用若依完整控制台、默认用户或代码生成器。先阅读 [Web 构建与首次开通](../admin-web/README.md)，再打包带有管理端的 JAR。小程序单独运行无需 21 至 24 号脚本。已有 Web 排班环境升级时用 [24 号脚本](../sql/24_plan_edit_grants.sql) 授予服务账号计划字段更新和草稿点位关联替换所需权限。Web 区域与点位维护使用 [23 号脚本](../sql/23_catalog_grants.sql) 增补区域新增、名称和状态更新权限。维护人员授权需执行 [22 号脚本](../sql/22_people_grants.sql)，仅补充两张业务关系表的指定列插入和删除权限。W2 沿用原有计划、任务、事件和幂等记录表，编辑草稿和恢复计划分别沿用创建和发布权限，开通演示校区独立测试员见 [Web 说明](../admin-web/README.md)。

## 请求追踪与异常排查

在微信开发者工具、浏览器或 Apifox 的网络面板打开失败请求，复制响应头 `X-Trace-Id`。小程序和 Web 的控制台也会在收到带有效编号的失败响应时输出 HTTP 状态和编号。HTTP 200 也可能出现客户端无法解析 JSON 或小程序无法核对回执的情况。此时先记录客户端编号和时间，服务端的 200 日志仅在 DEBUG 级别可见。写操作可能已落库，请先核对原记录，内容不变时复用原请求号。使用 `tools/start-local.ps1` 启动时，可以在本机 PowerShell 查询。

```powershell
$trace = Read-Host '输入 32 位请求追踪编号'
if ($trace -cnotmatch '^[0-9a-f]{32}$') { throw '请核对响应头' }
Select-String -LiteralPath "$env:LOCALAPPDATA\CampusGuard\campus.log" -SimpleMatch "traceId=$trace "
```

[ApiTrace](campus-api/src/main/java/cn/campusguard/ApiTrace.java) 在安全过滤链之前生成独立编号，忽略客户端传入的同名头。业务重试复用原 requestId，每次 HTTP 请求都有新追踪号。断网、未抵达后端的请求、部分微信文件接口或网关直接拒绝的请求可能没有编号，此时按操作、时间和客户端提示排查。手机联调网关只透传格式正确的服务端追踪号。

| 级别 | 何时记录 | 排查方法 |
|---|---|---|
| DEBUG | 正常响应，默认关闭 | 需要核对成功请求时，仅将 `cn.campusguard.ApiTrace` 调至 DEBUG |
| INFO | 业务校验、登录、权限或版本冲突等 4xx | 先看操作名、状态和业务错误码。安全链直接返回时错误码可能为空 |
| WARN | 配置缺失导致服务不可用、微信登录上游故障、推送结果不确定、可降级的配置或文件操作失败 | 核对配置和上游状态。推送按 jobId 查 ci_push_job，unknown 不自动重发 |
| ERROR | 系统异常、数据库失败和后台作业异常 | 按操作名与应用栈定位，确认事务回滚及请求回执后再决定是否重试 |

[统一错误处理](campus-api/src/main/java/cn/campusguard/ApiErrors.java) 保留业务错误码、状态及接管挑战。未预期的服务端异常返回 503 和通用提示。[诊断工具](campus-api/src/main/java/cn/campusguard/Diagnostics.java) 最多输出四层异常类型，每层最多五个校园业务栈帧，省略原始异常文本和请求参数。后台任务独立执行，用 jobId、taskId、planId 或 fileId 定位。日志只用于排查故障，业务操作历史仍查审计记录。

以下为格式示意，编号和行号均为示例。

```text
INFO traceId=00000000000000000000000000000001 operation=MobileApi.me status=401 category=rejected code=SESSION_REQUIRED
ERROR traceId=00000000000000000000000000000002 operation=AdminPlanning.create status=503 category=system code=SERVICE_UNAVAILABLE org.springframework.jdbc.UncategorizedSQLException at Planning.saveDraft:297
WARN traceId=- operation=push.unknown jobId=42 java.net.http.HttpTimeoutException at WeChatPush.send:105
```

执行下方隔离联调命令并带上 `--campus --web --contract --web-browser`，可复测[并发追踪及日志脱敏](../tools/verify-trace.cjs)、[排班写入失败与同号重试](../tools/verify-planning.cjs)、整点提交回滚及模拟微信发送超时。测试触发器只建在临时库。另用 `node --test tests/diagnostics.test.js tests/field.test.js` 核对本机存储不足、断网恢复和凭据脱敏。

## 本地复测

从项目根目录运行，使用 JDK 17、Maven、Node 22 和 MySQL 8。Windows 临时实例所需的独立 Redis 测试程序见 [环境说明](../docs/10-数据库实施与若依选型验证.md)。不需要另行下载若依源码。

```powershell
mvn.cmd -B -ntp -f server/pom.xml package
node tools/verify-mysql.cjs --campus
```

测试脚本使用 34179、36379、38197 三个本地端口与临时回环 HTTP 服务。仅在测试进程使用随机端口模拟微信 code 换取身份，真实 API、Redis 会话和 SQL 参与验证。campus.integration-port 仅限脚本传入，平时保持为 0。勿与 --boot 同时使用。成功后测试实例关闭。

同步验证 Web 和移动端数据恢复时，执行 `node tools/verify-mysql.cjs --campus --web --recovery`。需要同版本 mysqldump 和管理端测试依赖，详见 [W5 演练与故障核对](../docs/31-空库搭建与数据库照片联合恢复.md)。

验证 Web 排班、移动网关、照片、模拟订阅及复查时执行 `node tools/verify-mysql.cjs --campus --web --joint --slow-upload`。本机业务数据另用只读脚本核对，详见 [真机验收和弱网测试](../docs/32-微信真机与Web联合验收.md)。

### 扫码核验性能

按上方步骤构建后端后运行 `node tools/verify-mysql.cjs --campus --point-benchmark`。单独运行这项测试，避免与其他隔离测试争用端口。需要 MySQL 8 的 Performance Schema 语句摘要统计。[脚本](../tools/benchmark-points.cjs)在临时库生成一个班次，包含 100 个点位，每点两项检查。通过管理接口换发测试码后，巡检员逐个首次核验，最后将全部回执与班次详情逐项比较。

前 20 次预热，后 80 次从本机发起 HTTP 请求计时到解析完响应。计时不含制码、相机、移动网络和页面渲染。按 MySQL 语句摘要增量检查核验写入前后各读一次目标点位，160 次查询合计应返回 160 行。扫描行数和耗时供比较，受数据库执行计划及机器负载影响。

2026-12-28 在同一台 Windows 开发机使用 MySQL 8.0.36 和 JDK 17，改动前跑一轮，改动后跑两轮。只统计点位读取语句的行数，耗时覆盖完整核验接口。

| 版本 | 返回行数 | 检查行数 | HTTP 中位数 | HTTP P95 |
| --- | ---: | ---: | ---: | ---: |
| `8373680` 整班读取 | 16,000 | 576,960 | 36.11 ms | 44.57 ms |
| 按班次点位编号读取 | 160 | 1,440 | 25.59 ms | 33.12 ms |
| 重跑并检查返回行数 | 160 | 1,440 | 28.01 ms | 34.27 ms |

## 常驻开发环境

1. 在独立空库 campus_guard 执行 [建表](../sql/01_schema.sql)。仅在空白演示环境导入 [样例](../sql/02_demo.sql)。开发库账号默认为 campus_guard，读取班次只需查询权限，绑定功能还需下文的列级授权。此前临时测试库不可复用。
2. 在启动进程环境配置 CAMPUS_DB_PASSWORD。连接地址、账号可分别用 SPRING_DATASOURCE_URL、SPRING_DATASOURCE_USERNAME 覆盖。Redis 默认 127.0.0.1:6379，按需配置 SPRING_DATA_REDIS_HOST、SPRING_DATA_REDIS_PORT 和 SPRING_DATA_REDIS_PASSWORD。
3. 直接运行 Java 时成对配置服务端 CAMPUS_WECHAT_APPID、CAMPUS_WECHAT_SECRET，确保与微信端项目一致。使用 Windows 本机启动脚本时也可按下节从加密文件读取。将受控测试人员在该应用下的 OpenID 预先映射到 ci_account.binding_key，binding 需为 approved。未匹配时进入绑定申请。不要提交凭据、真实 OpenID 或测试账号映射。
4. 电脑联调时从项目根目录运行 `powershell.exe -NoProfile -File tools/start-local.ps1`。默认监听 127.0.0.1:8080。在微信开发者工具选 `pages/home/index`，启动参数填 `mode=live`。普通编译仍进入本地演示。
5. 如需同时用手机调试，在启动前设置 `$env:CAMPUS_BIND_ADDRESS='192.168.1.20'`，示例地址需换成电脑当前 Wi-Fi 的私网 IPv4。先用 Maven 重新打包，再启动项目。脚本会检查端口占用，等两个地址的 GET / 均返回 CampusGuard 后才显示就绪。服务只在回环和指定网卡上监听。恢复仅电脑模式时清除该变量并重启项目。

### 临时 HTTPS 联调

适用于手机使用流量或 Wi-Fi 设备间隔离的开发测试。使用 [Pinggy 免费隧道](https://pinggy.io/help/) 转发 HTTPS。该服务会终止 TLS，能接触请求及响应，请使用开发账号和测试数据。免费地址包含出口 IP，重启后会变化。生产环境应使用自己的正式服务和合法域名。

1. 本机准备 Node.js 22 或更高版本、Windows OpenSSH 客户端，并启动 127.0.0.1:8080 的 CampusGuard。无需给数据库、Redis 或 Java 新增入站放行。开发者工具的本地编译配置中需有名为 `pages/home/index` 的同名启动页。
2. 在项目根目录执行 `node tools/phone-preview.cjs`。工具校验 SSH 主机公钥，在 .vendor/phone 生成独立的开发密钥，用临时地址自检，确认未携带联调凭据的接口返回 403、缺少登录会话的接口返回 401。显示 Ready 后选择 `pages/home/index`，重新编译并点「真机调试」扫码。启动参数为 `mode=live&phoneOrigin=tunnel`。模拟器继续使用回环，开发版手机从本地生成的文件读取地址。开发者工具若保留旧编译参数，重开项目再扫码。
3. 调试期间保持服务、隧道及电脑联网。根路径仅返回 CampusGuard。临时网关只转发小程序用到的业务路径，后端仍负责登录和岗位校验。手机请求、上传和下载都携带临时校验头。该文件 `miniprogram/api/phone-local.js` 由脚本生成，已排除在 Git 之外，请勿分发测试包或分享请求头。
4. 结束时在项目根目录执行 `node tools/phone-preview.cjs stop`，或在启动终端按 Ctrl+C。工具会停掉连接、清空临时凭据并恢复未被手动改动的原编译参数。免费服务有 60 分钟时限，脚本每次最长运行 59 分钟，网络中断或域名变化可能提前结束。重新启动后需生成新码。发布前应结束联调，确认本地文件不含临时凭据。

### 手机预览

电脑和手机连接同一 Wi-Fi。在手机浏览器打开 `http://192.168.1.20:8080/`，确认出现 CampusGuard。若连接失败，先检查当前 IP、Wi-Fi 客户端隔离和 Windows 入站设置。开发库仍由后端通过回环地址访问，手机只需要访问 8080。

开发版可在微信开发者工具的 `pages/home/index` 编译项设置 `mode=live&phoneOrigin=http%3A%2F%2F192.168.1.20%3A8080`。手机使用指定地址，模拟器继续使用回环。原有 `apiOrigin` 参数优先级更高，显式指定时手机和模拟器都会使用该地址。只把个人电脑的地址保存在本机忽略的编译配置中。更换 Wi-Fi 后同步更新启动脚本的环境变量和编译项，重新编译并扫码。正式环境使用配置好的 HTTPS 服务域名。

微信真机调试连接正常时，业务请求仍可能失败。在 Network 中检查登录请求的 Request URL。手机上的 127.0.0.1 指向手机自身。若地址正确且手机浏览器也无法打开服务首页，先确认电脑对应网卡已监听，再核对当前网络配置文件的入站规则和设备间是否隔离。电脑访问自己的 Wi-Fi 地址成功只能证明本机可用。

### 独立学号登录

1. 在本机 `campus_guard` 开发库完成 04–15 授权后，以维护账号执行 [16_campus_login.sql](../sql/16_campus_login.sql)。旧库创建凭据表，新库补列级改密权限。不会创建初始用户或改动既有微信绑定。再在该库执行一次 [17_field_routes.sql](../sql/17_field_routes.sql) 增加坐标、核验参考与路线版本。再执行 [18_login_role.sql](../sql/18_login_role.sql)，旧凭据按 student 迁移，已存在字段时跳过。然后在所选开发库执行 [19_login_event.sql](../sql/19_login_event.sql) 创建登录记录并仅授权查询、必要列的插入和状态更新。最后执行 [20_subscriptions.sql](../sql/20_subscriptions.sql) 建立订阅与发送记录。新库同样要执行授权。升级前会话需重新登录。详见[管理端接入](../docs/20-巡检计划联调与验收.md)。
2. 如需额外的本地演示账号，在仓库根目录运行 `powershell.exe -NoProfile -File tools/add-student.ps1`，按提示录入专用测试学号和单人初始密码。脚本依赖 Node 和 MySQL 的 campus-admin 登录配置，事务只创建 MAIN 校区 student 身份。重复学号会失败，不能重置已有账号。不要使用学校统一认证密码。
3. 自定义编译 `pages/home/index`，参数 `mode=live`。选择「学号登录」。微信会话已登录时先到「我的」退出。初始密码登录允许推迟改密。新密码 15–128 位，保存后换发本机会话，旧版本会话下次请求失效。五分钟内同一学号连续验证失败五次后暂时限制，正确验证会清除计数。服务端按随机盐和 60 万轮 PBKDF2-HMAC-SHA256 验证，客户端不持久化任何密码或令牌。
4. 学号可用于 student、inspector、worker 或区域 admin，实际岗位须唯一且等于凭据 login_role。校区级管理员使用微信。原有 add-student 脚本仍只开通 student。已有账号通过 Web 人员与授权换岗。升级时由数据库管理员执行 [30_login_role_grant.sql](../sql/30_login_role_grant.sql)，仅补充登录岗位列的更新权限。本机独立 admin 角色可另用 [31_people_appoint_demo.sql](../sql/31_people_appoint_demo.sql) 开启区域任免，脚本会核对角色与账号归属。详见[人员与权限验收](../docs/25-人员与权限验收.md)。
5. 学号入口限本机模拟器和 HTTPS 手机联调。Pinggy 为临时开发通道，第三方终止 TLS，只能使用演示凭据与演示资料。上线使用校方受控 HTTPS 域名和统一身份认证或独立的一次性激活方式。当前没有对接学校统一认证。
6. [学校配置](../miniprogram/api/campus.js) 统一显示名称、楼栋别名和地图参考点。换校演示需替换配置与区域点位、重新编译，独立配置小程序 AppID、服务、数据库、Redis 和附件目录。没有运行时跨校切换或租户隔离。地图不采集当前位置，室内仍以班次顺序和点位码为准。
6. 消息留在服务端，读后记录时间。小程序每页 20 条，翻页替换，离开消息视图清空。未启用服务端定时删除。归档前要确认学校的保留期和事件去重要求，不能靠删除已读消息清理审计历史。

### Windows 本机微信登录

在微信开发者工具中为本地项目选择对应的小程序 AppID。已有开发环境可在当前 Windows 用户的 PowerShell 中运行以下命令，按提示输入对应的 AppSecret。只需在首次配置或更换密钥时保存。不要将密钥写入仓库、脚本或聊天记录。

```powershell
$dir = Join-Path $env:LOCALAPPDATA 'CampusGuard'
New-Item -ItemType Directory -Path $dir -Force | Out-Null
Read-Host 'WeChat AppSecret' -AsSecureString | Export-Clixml -LiteralPath (Join-Path $dir 'wechat.xml')
```

从项目根目录运行 `powershell.exe -NoProfile -File tools/start-local.ps1`。如果项目已经运行，重启本项目后端才会重新读取。成对设置的环境变量优先。两项均未设置时，启动脚本读取本地 miniprogram/project.config.json 的 appid 和当前用户的加密文件。没有文件时仍可启动服务，微信登录会提示尚未配置。更换项目 AppID 时需同步更换密钥。

用自定义编译打开 `pages/home/index`，启动参数为 `mode=live`。首次成功换码且尚无对应档案时应出现「绑定校园身份」。管理员由维护人员核实后另行绑定，不能通过填写演示管理员编号自行授权。仅看到服务首页或用无效 code 收到 401，不能证明真实微信登录已成功。

## 接口范围

[契约](../docs/openapi.json) 中已接入 POST /sessions/wechat、POST /sessions/logout、GET /me、GET /tasks、GET /tasks/{id} 和下节 4 个绑定操作，共同前缀 /api/v1。会话令牌有效期一小时，客户端只在页面内存中保存。支持微信加密缓存的本机模拟器和 HTTPS 联调客户端可用独立的一次性凭据调用 POST /sessions/resume 恢复原会话，不续期。普通局域网 HTTP 不支持恢复。退出时使用当前 Authorization 调用 POST /sessions/logout，按当前会话删除 Redis 记录，重复请求返回同一结果。保留校园绑定。单账号只允许一个有效会话，过期会话的退出请求不会影响新登录。见[接管流程](../docs/09-关键业务时序与接口.md)。未绑定及待审核用户也可退出。登录失败重新获取微信 code。任务按班次开始日筛选，mine 按实际点位负责人过滤，managed 需管理员授权。详情 actions 包含 verify 时可核验，含 fill 时可填写并提交。另已实现区域、点位、模板、计划、调度及取消。

## 微信绑定申请与审核

开发版仅用于测试。配置 CAMPUS_WECHAT_APPID 与 CAMPUS_WECHAT_SECRET 后重启。管理员须事先由维护人员核实身份并绑定。新库先通过 tools/init-local.ps1 创建应用账号，由管理员执行 [列级授权](../sql/04_binding_grants.sql)。已有库只补授权，不重复建库。应用不需要 root 或删除权限。

1. 未登记微信首次登录只创建无权限的临时身份。GET /bindings/organizations 返回可选校区和楼栋。小程序选择与人员档案授权相同的区域并提交校内编号。POST /bindings 保存申请，不自动授予岗位。
2. 管理员以自己的会话调用 GET /bindings 获取辖区待审队列。必须通过校方渠道独立核验申请人身份。POST /bindings/{id}/review 传 requestId、version、decision 和 reason。审核界面尚未实现。驳回后可修正重提。
3. 审核通过仅支持同一区域、已有岗位、未绑定微信的普通档案。管理员及跨区域岗位需由维护人员单独核验。通过后临时身份停用，原会话无效。待审核时下拉刷新复用当前会话。审核通过后再次下拉，原临时身份失效，重新换码登录并沿用目标档案的岗位和班次。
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

小程序 mode=live 中，核验后点位 actions 含 fill 可填写。异常项最多拍 6 张。移除会更新本机草稿，未绑定的照片到期清理。

## M3 整点提交和结果回查

在 04、06、07、08 授权基础上应用 [09 实查授权](../sql/09_inspection_grants.sql)。仅向开发库账号授予实查相关的列级写权限。不要重复初始化已有数据。

1. 巡检员在当前班次核验点位，取得任务点位 id、最新 version 和全部检查项。按模板要求逐项填写，异常项先暂存本人照片。
2. 在 Apifox 调用 POST /api/v1/task-points/{id}/submit。[提交请求与回执](../docs/09-关键业务时序与接口.md)中的编号和版本请换成当前班次的实际值。正常项只传 key 和 verdict。异常项还要填写 note 和 fileIds。照片不能跨项复用。超时后原样重试。
3. 首次成功返回 inspectionId。同点位同类别已有未结工单时，新上报保留为 pending，管理员收到待核实通知。否则创建待派工单。一个点位只计一次实查，最后一处提交后班次完成。管理员可从辖区工单安排整改。
4. 调用 GET /api/v1/inspections/{inspectionId}，原巡检员须仍有该点位权限，辖区管理员也可查。返回逐项结论、附件编号与原提交回执。旧样例缺少请求回执，按提交时间和记录编号还原当时剩余数。
5. 运行 `node tools/verify-mysql.cjs --campus --contract`，脚本仅在隔离库模拟上报写入失败，验证回滚、原请求重试、分单、通知范围、并发和已完成班次的历史回执。真实库无需创建测试触发器。

## M3 照片预览与本机草稿

GET /api/v1/attachments/{id} 返回 url 和 expiresAt。预览使用已去除原始元数据的存储版本。临时链接默认 120 秒有效。用同一账号的 Bearer 会话访问返回的地址可获取 JPEG 或 PNG。服务端在下载时重新检查暂存有效期、归属和当前岗位辖区。暂存照片仅上传者本人可读，实查照片遵循实查记录的权限。无法进入的照片仅原登记人和当前辖区管理员可查看，均须仍具备相应辖区权限。链接过期时重新申请预览。样例数据库只提供照片元数据，缺少实体文件时返回 404。

本机默认使用 http://127.0.0.1:8080。局域网预览时照片链接自动使用请求到达的私网地址。部署到外部服务时配置后端 CAMPUS_PUBLIC_ORIGIN 为外部 HTTPS 源地址，不附带路径或尾部斜杠。小程序 transport.js 的 base 需使用相同源地址并追加 /api/v1。微信侧还要配置请求、上传和下载域名。不要记录或共享预览链接和会话令牌。

重新进入联调模式时，先联网确认账号和点位权限，再从本机恢复同一账号、同一任务点位、同一版本的结论、说明、有效照片编号和未确认的提交请求号。已过期或未上传完成的照片需重拍。提交成功后只清除该点位的草稿。草稿不跨设备同步，本机存储失败时会提示仅保留在页面内存。

## M3 无法进入、交接与补巡

在 04–09 授权基础上应用 [10 调度授权](../sql/10_point_changes_grants.sql)，新增任务点位 assignee_id 更新权限和调度事件 task_point_id、old_owner 新增权限。启用前要确认开发库里已有的逾期班次，服务启动后会为未取消班次补记漏巡事件。

小程序使用 mode=live。巡检员从本人班次展开点位，管理员从辖区班次进入。兼任两种岗位的账号可在列表上切换。任务详情按点位 actions 展示可用操作。每个请求用本次读取的 version，新操作生成新 requestId，超时后原样重试。

| 操作 | 入口与请求 | 结果 |
|---|---|---|
| 登记无法进入 | 班次已开始，本人点位未查且未登记。POST /api/v1/task-points/{id}/block，填写 reason 和 fileIds，无照片时传空数组 | 状态 blocked，清除原核验，实查数不变。辖区管理员收到待调度通知 |
| 安排补巡 | 管理员在 GET /api/v1/tasks/{id}?scope=managed 查看无法进入或逾期未查点位。POST /api/v1/task-points/{id}/makeup，填写 reason 和 assigneeId | 同一点位进入 makeup，负责人重新扫码，不改截止时间 |
| 交接 | 管理员对可交接点位调用 POST /api/v1/task-points/{id}/transfer，填写 reason 和另一名巡检员的 assigneeId | 清空原核验，原负责人失去操作权。补巡交接继续保持补巡状态 |

管理员可通过 GET /api/v1/assignees?role=inspector&areaId={pointAreaId} 查询候选人。服务端按物理点位所在区域及祖先区域检查执勤资格。附件、调度事件、状态、站内通知和请求回执同事务保存。小程序当前使用内嵌调度表单，Web W03 页面仍待开发。

默认启动 10 秒后执行漏巡检查，之后每 60 秒检查一次，每批最多 100 个班次。提交和调度时也会核对原截止时间。晚于截止时刻才实查的点位仍保留漏巡事实。服务中断后的补记通过历史交接和补巡事件还原当时负责人。检查用例见 [T10、T11](../docs/07-需求验收清单.md)。

## M4 随手拍与上报受理

在 04–10 的基础上应用 [11 上报授权](../sql/11_report_grants.sql)。只补充上报的处理字段和两类事件的新增字段。无需重新建库。当前契约的 60 个操作均已接入。以下路径统一加 /api/v1 前缀。

1. 师生以 mode=live 进入「随手拍」，通过 GET /points?scope=report 选取本人授权区域内的启用点位。接口仅返回编号和位置。填写类型和说明，用 POST /attachments 上传 1–6 张照片，再 POST /reports。网络超时后在当前表单重试相同内容沿用原请求号。
2. GET /reports?scope=mine 查看本人记录，GET /reports/{id} 查看进度和材料。本人可在待受理阶段 POST /reports/{id}/withdraw，须填写原因。巡检异常不能撤回。
3. 管理员在辖区班次页进入「上报受理」。GET /reports?scope=inbox&status=pending 查询辖区队列。GET /orders?pointId=102&category=passage&openOnly=true 可对照相同点位、同类未结单，按最近事件排序。候选列表中的上报说明和时间只向辖区管理员展示。整改员查询仅限本人负责且在授权区内的工单。
4. POST /reports/{id}/accept 新建待派工单，/link 关联已有工单，/reject 驳回。各动作带 requestId 和 version，关联还需 orderId、orderVersion 和 reason，驳回须填 reason。并发冲突返回 409，重新查看最新状态。站内通知可在首页消息中心查看。
5. 从仓库根目录运行 `node tools/verify-mysql.cjs --campus --contract` 验证隔离后端。运行 `node tools/build-preview.cjs` 后执行 `node tools/check-intake.cjs`，浏览器用模拟响应检查表单、失败重试、候选选择和三种屏宽。真机需另验微信登录、选图、上传及跨账号消息。

## M4 工单详情、派单和转派

[Apifox 请求示例和分角色验收](../docs/21-工单派单与转派联调.md)

在 04–11 授权基础上应用 [12 工单授权](../sql/12_order_grants.sql)，仅补充 ci_work_order 的负责人、期限、优先级、状态、版本更新权限和 ci_order_event 的原因新增权限。无需重建开发库。以下接口沿用 /api/v1 和 Bearer 会话。

1. 以 mode=live 进入，管理员打开「辖区工单」，GET /orders?scope=managed&status=unassigned 查待派单。整改员打开「我的工单」，GET /orders?scope=mine&status=assigned 先看最早到期的本人任务。双岗可切换两种入口。省略 scope 时保留原查询的授权并集。隐患地图另用 GET /orders/map，必须指定 scope=managed 或 mine。按点位聚合授权范围内全部未结单和逾期单，详见[页面交互复核与隐患地图](../docs/22-页面交互复核与隐患地图.md)。
2. GET /orders/{id} 返回实际点位区域 areaId、来源说明与附件、处理记录和已存在的整改轮次。可查看者为辖区管理员和持有对应区域整改授权的当前负责人。处置照片在申请预览和下载时分别校验。初始样例 620、621 中的 demo 路径只用于验证数据关联，实图需用新上传的照片测试。
3. 当 actions 含 assign 时，GET /assignees?role=worker&areaId=12 查询该区域可选整改员。POST /orders/{id}/assign 携带 requestId、version、assigneeId、priority 和 dueAt。优先级为 regular 或 priority。页面按北京时间选择，接口发送含时区的未来时间。
4. 当 actions 含 transfer 时，POST /orders/{id}/transfer 携带 requestId、version、assigneeId 和非空 reason。须改派给不同的有效整改员。原期限和优先级保持不变，新旧负责人分别收到通知记录。原负责人无独立权限时不能再查看该工单和照片。
5. 超时重试复用原请求号和原载荷。状态冲突返回 409，页面刷新工单，保留本次转派意见供复制，不自动重放。浏览器复测运行 `node tools/build-preview.cjs` 和 `node tools/check-dispatch.cjs`。隔离联调沿用 `node tools/verify-mysql.cjs --campus --contract`，覆盖并发派单、跨账号转派、旧照片地址失权及授权撤销。真实微信登录与真机原生日期选择器仍需验收。

## 整改与复查

在 04–12 授权基础上应用 [13 整改授权](../sql/13_round_grants.sql)，无需重建库。以下路径统一加 /api/v1 前缀。

1. 整改员打开「我的工单」，详情 actions 包含 submit 时填写说明并上传 1 至 6 张本人照片。POST /orders/{id}/rounds 传 requestId、version、note、fileIds。返回 roundId、roundNo、orderId 与新版本。转派后原负责人无法提交。
2. 管理员在「辖区工单 → 全部」打开待复查工单，对照现场与历次照片。actions 包含 review 时，向 POST /rounds/{id}/review 传最新轮次编号，正文使用 requestId、工单 version 和 review。decision 为 return 时需填 reason，为 approve 时可省略意见。参与过本单任一轮整改的账号不能复查。
3. 退回后原期限不变，整改员重新提交新的照片。通过后工单关闭，所有关联上报的公开进度同步显示已处理。冲突刷新后需重新核对。[请求样例](../docs/09-关键业务时序与接口.md)与[验证步骤](../docs/21-工单派单与转派联调.md)。
4. 微信开发者工具出现连接错误时查看 Console 的 [CampusGuard] 记录，按请求方法、资源和错误类别定位。不要复制会话、登录码或其他个人信息。同机访问 HTTP 回环地址若提示「域名校验失败」，仅在开发者工具本项目的本地设置中勾选「不校验合法域名」并重新编译，对应本机 project.private.config.json 的 urlCheck 为 false。真机和正式环境需配置可访问的 HTTPS 服务及合法域名。超时或连接拒绝时检查代理和服务监听。

## 合并与作废

在 04–13 授权基础上应用 [14 合并授权](../sql/14_merge_grants.sql)，只增加 merged_into_id 字段的更新权限。使用独立测试工单，不要修改历史验收数据。

1. 辖区管理员在「辖区工单 → 待派单」打开详情。actions 中的 merge 和 void 分别对应合并、作废。两者都需填写原因并二次确认。
2. POST /api/v1/orders/{id}/merge 传 requestId、version、targetOrderId、targetVersion、reason。源单只能是待派单，目标必须同点位、同类别、未结且不是源单。材料转入目标单，源单作废，双方版本递增。处理记录可追溯两个编号。
3. POST /api/v1/orders/{id}/void 传 requestId、version、reason。误报作废保留原单材料，上报人看到未受理。两个接口都返回原单 id、status、version、eventId。收到 409 后刷新，不自动重放。
4. 运行 node tools/verify-mysql.cjs --campus --contract 检查 T14 的权限、版本、来源迁移、通知失败回滚和并发派单。运行 node tools/build-preview.cjs 后执行 node tools/check-dispatch.cjs，检查候选、原因、取消和确认。

## 个人消息中心

新库的 [01 建表脚本](../sql/01_schema.sql)包含 `ix_notice_timeline(recipient_id,created_at,id)`。已有库可在选中目标库后由维护账号执行 [29 消息时间索引](../sql/29_notice_timeline.sql)，同名索引存在时跳过。脚本只补索引，不授予应用账号建表或建索引权限。对较大的消息表应安排维护时间。保留原有 `ix_inbox` 支持未读筛选。旧库缺少新索引时查询仍可用，默认列表可能需要额外排序。

在仓库根目录运行 `node tools/verify-mysql.cjs --campus --inbox-benchmark`。脚本仅在临时实例中移除、补齐新索引，重放两次迁移，并核对前后首页内容、数据库读取量和排序行数。测量范围见[质量复查](../docs/33-代码质量复查与回归.md#消息列表的读取成本)。

在 04–14 授权基础上应用 [15 消息授权](../sql/15_notice_grants.sql)，只允许更新 ci_notice 的 read_at 和 version。无需重建开发库。以下路径统一加 /api/v1 前缀。

1. 已绑定账号以 mode=live 进入首页，GET /me 和登录响应中的 profile 返回 unreadCount 与 overview。后者按当前岗位授权累计非作废工单和有效随手拍，缺省状态按零计，详见[接口契约](../docs/09-关键业务时序与接口.md)。点右上角铃铛，GET /notices?page=1&size=20 获取本人消息，按创建时间和编号倒序。unread=true 只看未读，false 只看已读，不传则显示全部。每页最多 100 条。total 随筛选变化，unreadCount 始终统计本人所有未读消息。
2. POST /notices/read 使用 requestId 和 selection。ids 传 1 至 100 个消息编号字符串。任一消息不属于本人或不存在时整批返回 404。through 传列表最新消息的 createdAt，包含该时刻，不能使用未来时间。两个条件只能选一个。返回 changed，表示实际变更条数。相同请求号和内容重试返回原结果，换内容返回 409。
3. 点未读消息先标记，再进入对应工单、上报或班次。scope 仅决定建议视图，业务服务重新校验权限。原负责人从转派前消息进入会被拒绝。已读消息仍保留在全部列表。
4. 从根目录执行 node tools/verify-mysql.cjs --campus --contract，T19 在临时库验证同一事件多收件人、重复写入、并发重试、分页和截止时间。运行 node tools/build-preview.cjs 后执行 node tools/check-inbox.cjs，用模拟响应验证三种屏宽、失权提示和网络重试。

## 管理员统计概览与明细

M5 的统计接口和首页卡片已接通。管理员只能统计当前授权区域及其下级区域，选择 1、7 或 30 日范围。GET /api/v1/statistics/overview 返回固定 asOf 快照及九项计数；GET /api/v1/statistics/details 使用相同的 areaId、日期范围和 asOf，按 metric 分页返回原始任务点位或工单。班次按开始日，工单按北京时间创建日归属。详情链接还会重新检查当前权限。

在隔离数据库运行 `node tools/verify-mysql.cjs --campus --contract`，T20/T23 覆盖历史截止、区域隔离、分页、空日期及从统计 HTTP 结果下钻；浏览器复测运行 `node tools/build-preview.cjs` 和 `node tools/check-statistics.cjs`，检查失败重试、空状态、点位/工单详情及 320、375、430 CSS px。真实微信、生产库和部署环境尚待验收。

## 帮助与反馈

OpenAPI 2.15.0 为已批准账号提供可选的 maskedPersonNo，只返回校内编号末两位，过短编号和微信临时标识不显示。打开帮助页时请求 `GET /api/v1/me?includeSupport=true`。普通身份查询不读帮助文件，无需新增数据库权限或迁移。

将 [support.example.json](support.example.json) 复制到运行 Java 的用户目录下的 `.campusguard/support.json`。可用 `--campus.support-file=文件路径` 覆盖。文件使用 UTF-8 JSON，每次进入帮助页重新读取，修改后返回再进入即可。真实联系方式放在部署文件中，示例保留空值。

- `qq` 使用 5 至 12 位数字字符串，首位非零。留空或无效时隐藏 QQ 与服务时间。所有已批准用户都可看到，建议使用项目专用号码。
- `hours` 为可选的服务时间说明，最多 60 字符。
- `faq` 最多展示 12 组有效问答，question 最多 60 字符，answer 最多 400 字符。单条不符合要求时跳过。
- 文件缺失、无法解析或超过 32 KiB 时返回空配置，仍可使用微信意见反馈和复制模板。所有字段均为展示用途，勿填写密钥和用户资料。

### 学号密码找回

按[分账号验收步骤](../docs/25-人员与权限验收.md)由微信校区管理员当面核验证件并签发一次性码。无需新增数据库权限。重置码只通过本机回环或 HTTPS 传输，请关闭相关请求及响应正文日志，保护 Redis 访问权限。详见[接口文档](../docs/09-关键业务时序与接口.md)。

## 微信服务通知

默认无配置时关闭。运行用户目录的 .campusguard/subscriptions.json 控制各场景模板和跳转版本，修改后重启。使用当前微信应用的服务端凭据获取接口令牌。授权入口、示例配置、发送状态、联调步骤见[微信订阅消息](../docs/26-微信订阅消息.md)。隔离脚本使用空微信凭据和本地模拟接口。
