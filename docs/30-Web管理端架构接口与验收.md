# 30　Web 管理端架构、接口与验收

[产品](28-Web管理端产品与交互设计.md) · [界面规格](29-Web管理端视觉与动效规范.md) · [管理端 API](admin-openapi.json) · [移动端 API](openapi.json) · [现有授权模型](13-组织与权限模型.md)

## 1　工程边界

[管理端工程](../admin-web/README.md)已采用 Vue 3、TypeScript、Vite 和 Element Plus。前端由 Maven 打入同一个 JAR。登录与只读班次先用组件状态管理。以下分层是模块增多后的目标，Pinia 与 ECharts 留待有跨页状态和统计需求时引入。

| 目录草案 | 职责 |
|---|---|
| src/app | 路由、会话初始化、权限入口、全局错误与布局 |
| src/theme 和 src/ui | 设计变量、键盘焦点、按钮、面板、抽屉、数据容器及状态组件 |
| src/api | 按 OpenAPI 生成的类型、统一请求、取消请求、错误映射、文件预览 |
| src/features | 按人员、资源、排班、任务、隐患、统计拆分。每个模块自带视图、转换函数和测试 |
| tests | 契约样例、授权矩阵、浏览器操作和截图。演示夹具不进入生产构建 |

日期范围、已选区域和对象编号放进路由，登录态、当前授权和界面偏好由应用持有。列表按账号、授权范围、操作和参数区分缓存。表单输入保留在当前编辑器。切号时取消在途请求，销毁私有图片和未提交数据。旧响应不能覆盖新范围。

## 2　管理端身份和接入边界

**现状**　当前 `campus-api` 只扫描校园业务包。[服务端说明](../server/README.md)和 [MobileApi](../server/campus-api/src/main/java/cn/campusguard/MobileApi.java) 中的登录入口处理微信及学号会话。若依底层模块已引入，[管理安全链](../server/campus-api/src/main/java/cn/campusguard/AdminSecurity.java)独立处理本机管理登录，以若依五表和已审核校园档案共同授权。移动端 71 项操作包含登录、找回和受会话保护的业务操作。管理端 1.17.0 有 74 项操作，两个入口分别验收。

**接入方案**　同一 Spring Boot 应用通过 `/api/admin/v1` 提供受保护的管理入口，保留 `/api/v1` 现有语义。管理控制器适配身份和参数，领域查询、业务校验、幂等及事务复用现有服务。凡有逻辑留在移动控制器中，先抽取并跑原测试，避免维护两套状态机。

```mermaid
flowchart LR
  W[浏览器] --> A[管理端会话与功能权限]
  A --> B[后台用户映射校园账号]
  M[微信小程序] --> C[既有移动会话]
  B --> D[当前账号和岗位辖区校验]
  C --> D
  D --> S[领域服务与事务]
  S --> DB[(MySQL)]
  S --> R[(Redis)]
  S --> P[私有附件]
```

- W1 已复用若依账号、角色和菜单权限表，以及密码校验工具。通过 `ci_account.sys_user_id` 唯一映射到已批准的校园人员。禁止按同名、学号或浏览器传入的账号编号自动绑定。首个管理员由维护流程核验并显式关联，不在迁移中写入密码。
- 建议同源 HTTPS 部署，管理端使用独立服务端会话与受保护的 Cookie。写操作校验 CSRF。管理安全过滤链与现有移动入口分开。Web 和小程序允许同人协作，Web 登录不消耗微信订阅、不触发移动会话接管。Web 多浏览器并发策略在登录方案评审时定稿。
- 功能权限和业务授权同时校验。先根据后台用户确定能否执行操作，再按校园角色及其关联辖区过滤。区域选择只能缩小范围。人员停用、岗位回收、转派、切换账号后，列表、总数、文件、导出和写入都重查权限。拒绝响应不带越权详情。
- 登录页、错误页、浏览器标题和业务菜单使用 CampusGuard 的产品名称。复用来源、修改和许可留在工程与论文的选型说明，见 [16](16-第三方项目调研.md)。

## 3　逐项核对接口

下面列的是已存在的移动端操作。路径省略 `/api/v1`，GET 表示查询，其他操作为 POST。下表为设计时的能力对照。W1 至 W4 已完成的管理操作以独立的 [管理端契约](admin-openapi.json) 为准。

| 范围 | 可复用的业务能力 | Web 实施范围与进度 |
|---|---|---|
| 会话与授权 | GET /me 对应的档案及岗位范围查询 | 已接入独立登录、登出、当前管理身份、功能权限及会话失效处理 |
| 人员与审核 | POST /people、GET /bindings、POST /bindings/{id}/review、GET /assignees | 已接入辖区分页、人员详情、普通岗位与区域成对授予、撤权影响查询、授权留痕和绑定审核。普通人员停用支持预览影响、阻断未交接事项、结束旧会话 |
| 区域与点位 | GET /areas、GET 和 POST /points、位置 /location 与换码 /reissue | 已接入区域增改、点位编辑和停用、停用影响、二维码打印与补打。区域树逐页读取，批量打印待实施 |
| 标准与路线 | GET 和 POST /templates、/templates/{id}/versions、/routes，GET /routes/{id}?version=，POST /routes/{id}/versions 和 /routes/{id}/retire | 已实现组合编辑、历史版本目录与版本比较。创建计划只能引用当前启用版本 |
| 排班 | /plans、/plans/{id}、/plans/{id}/draft、/plans/{id}/publish、/plans/{id}/pause、/plans/{id}/resume | 已实现草稿编辑、候选日期预览、发布回执回查、跨计划重叠提示、暂停和恢复。恢复时复核负责人和点位 |
| 执行 | GET /tasks、/tasks/{id}、/inspections/{id}，取消、交接、补巡 | 周视图批量执行人摘要、操作条件与结果回查。核验、上传、实查仍由移动端发起 |
| 上报与工单 | /reports 系列受理、关联、驳回，/orders 系列派单、转派、合并、作废，/rounds/{id}/review | 已实现辖区上报、照片鉴权、候选对照与受理。工单查询、整改历史、派单和转派已接入。已实现复查通过与退回、合并与作废 |
| 统计与记录 | GET /statistics/overview、/statistics/details、POST /statistics/export，已有业务事件 | 统计概览、九项明细和独立只读审计已实现。支持 Excel 汇总导出，联合恢复见 [W5 演练](31-空库搭建与数据库照片联合恢复.md) |

**周历执行人**　Web GET /tasks 可传 withAssignees=true。由同一可见点位集合按序聚合 assigneeNames，按账号去重，同名不同人分别保留。默认请求和小程序契约保持原样。每次只查询选中班次的点位详情。计划编号不在摘要中提供，不能从路线名或计划负责人推断点位执行人。

## 4　第一批管理端接口

以下为操作摘要，准确参数、路径和权限见管理端契约与运行说明。响应中 ID 统一使用十进制字符串；时间戳传 UTC，服务日按 Asia/Shanghai 的开始日期归属。复用已有字段时遵循当前 schema。

| 操作 | 输入 | 成功结果与拒绝条件 |
|---|---|---|
| POST /sessions | 后台登录凭据 | 建立独立会话。凭据无效、未映射、已停用、无管理范围分别在测试中覆盖 |
| GET /me、POST /sessions/logout | 当前管理会话 | 登录人、管理范围、功能权限或退出结果。已退出不能继续读写 |
| GET /areas、/assignees、/routes | 人员按 areaId 过滤且固定巡检岗，区域和路线返回授权范围内分页 | 前端按计划范围选择当前启用的路线版本 |
| GET /routes/{id}、/plans、/plans/{id} | 路线编号与版本、计划筛选与分页或计划编号 | 预览路线，恢复已创建的草稿并核对计划点位。历史路线只读 |
| GET /tasks、/tasks/{id} | from、to、areaId、分页或指定任务 | 周班次及详情。限定管理范围，不允许从查询参数切到他人身份 |
| POST /plans | CreatePlanInput | 返回 MutationResult。使用 routeId 与 routeVersion 或显式 points，二选一。负责人和路线必须匹配范围 |
| POST /plans/{id}/publish | PublishPlanInput | 返回 planId、version、taskIds。校验计划版本与日期，生成新任务时再检查执行人和计划点位 |
| POST /plans/{id}/pause、/tasks/{id}/cancel | requestId、目标 version、reason | 分别返回暂停或取消结果。暂停仅允许 active 计划，取消单个任务不改变计划 |

W1 已实现 GET /csrf、POST /sessions、POST /sessions/logout、GET /me、GET /areas、GET /tasks 和 GET /tasks/{id}。登录使用表单，登录和退出成功为 204。W2 在 [AdminPlanning](../server/campus-api/src/main/java/cn/campusguard/AdminPlanning.java) 增加计划列表、详情、新建和编辑草稿、重复发布、暂停、恢复、未实查取消、人员与资源查询及重叠候选，共 14 项。W3 在 [AdminPeople](../server/campus-api/src/main/java/cn/campusguard/AdminPeople.java) 增加人员查询、详情、变更预览、保存、微信待审队列、审核、停用预览和确认、新建普通档案、移交核对、发起、列表及决定共 13 项。区域与点位在 [AdminCatalog](../server/campus-api/src/main/java/cn/campusguard/AdminCatalog.java) 再增 11 项，[AdminStandards](../server/campus-api/src/main/java/cn/campusguard/AdminStandards.java) 增加标准与路线 8 项。W4 在 [AdminReports](../server/campus-api/src/main/java/cn/campusguard/AdminReports.java) 增加上报受理 7 项，[AdminOrders](../server/campus-api/src/main/java/cn/campusguard/AdminOrders.java) 增加工单调度 6 项、复查 1 项、合并与作废 3 项，[AdminApi](../server/campus-api/src/main/java/cn/campusguard/AdminApi.java) 增加统计 3 项，[AdminAudit](../server/campus-api/src/main/java/cn/campusguard/AdminAudit.java) 增加操作记录 1 项，管理端共 74 项。班次列表可选带回辖区执行人，周历复用已有班次接口。使用 [Web 联调验证](../tools/verify-web.cjs) 检查权限与响应契约。

### 写入与错误处理

- 管理接口每次响应带 X-Trace-Id，包含会话过滤链返回的 401、403 和无正文的 204。记录错误时在浏览器控制台和后端日志核对同一编号。系统故障返回 503 和通用提示，凭据、堆栈及 SQL 不进入错误正文。见[异常排查](../server/README.md#请求追踪与异常排查)。

- 每个逻辑动作独立 requestId。创建与发布用两个请求号。重试保持原请求号和内容，表单改动后产生新号。已创建未发布时提示草稿编号并允许继续。
- 发布、暂停、取消、换码、复查使用各自对象的 version。409 时保留未提交内容，重读现状并提示变化；禁止自动覆盖。取消仅限无实查的可取消班次，必须记录原因。
- 401 结束当前管理会话并返回登录。403 清空原对象及附件预览。422 将问题标到具体字段。网络中断时先查回执或使用同请求号重试，收到确认前禁止显示完成。
- 统计明细沿用 overview 的 asOf 和筛选。跨午夜、零分母、补巡后漏巡数与尚未补巡数分别按 [07](07-需求验收清单.md) 对账。

### W1 读模型与授权

[当前安全入口](../server/campus-api/src/main/java/cn/campusguard/CampusGuard.java)采用无状态过滤链和移动端路径清单。W1 已给管理路径单独匹配更高优先级的安全链，未声明的管理路径默认拒绝。先验证登录、会话过期、退出和跨端身份隔离，禁止把管理接口整体加入移动端放行清单。独立开发库中的 sys_user_id 可以为空，启动时不得自动把第一个登录人提升为管理员。

W1、W2 已启用 campus:task:read、campus:plan:read 和下表的计划写入及取消权限，W3 已启用下表人员、点位和标准路线权限。W4 启用上报查询、受理、工单查询、派单、转派、复查、合并、作废、统计、操作记录以及两类独立的证据查看权限。通用文件权限仍为候选值。每行同时要求账号启用、绑定已批准、后台映射有效且具备对应管理辖区。

| 候选权限 | 允许的动作 | 必测拒绝路径 |
|---|---|---|
| campus:task:read | 查询可见班次和点位 | 仅有巡检岗、仅有其他楼栋管理岗、篡改详情编号 |
| campus:plan:create / campus:plan:publish / campus:plan:pause | 分别负责新建与编辑草稿、发布与恢复、暂停 | 建草稿者无发布权，核对后授权被收回 |
| campus:task:cancel | 取消未实查任务 | 已实查任一点、范围只覆盖部分点位、版本落后 |
| campus:people:read | 查询辖区人员、详情 | 人员账号试读班次，排班账号试读人员 |
| campus:people:create | 新建待绑定档案并设置初始普通岗位，另需人员查询 | 重复编号、楼层、管理岗、越界和撤权 |
| campus:people:transfer | 两名管理员分别覆盖原楼栋、接收楼栋，另需人员查询 | 自接收、跨区代办、接收前撤权或新增待办 |
| campus:people:disable | 预览和确认停用普通档案，另需人员查询 | 撤权、越界、仍有待办、管理员及 Web 映射档案 |
| campus:binding:review / campus:people:grant | 审核申请、维护岗位辖区分别授权 | 审核人尝试自行提权或授予超出自身管理范围的辖区 |
| campus:point:read | 目录、点位和停用影响 | 跨区查看影响或标签 |
| campus:area:edit / campus:point:edit | 在管理辖区新增下级区域、更名，点位建档、标定及启停 | 楼层下添加区域、失效版本、未完成事项阻断 |
| campus:point:print / campus:point:reissue | 打印权限可取得当前标签，新建及换码另需各自操作权限 | 无打印权限获取码值、停用后读码、旧标签复用 |
| campus:standard:read / campus:standard:publish | 查看标准与路线，另行授权建模板及发布版本 | 重复检查编号、越区或并发覆盖 |
| campus:route:publish / campus:route:retire | 分别授予创建改版和停用权限 | 停用后新排班、停用点位、越区标准、重复站点 |
| campus:report:read | 辖区上报列表、详情和当前处理结果 | 跨区编号不返回结果，详情不回退到个人身份 |
| campus:report:evidence | 仅查看所属上报绑定的现场照片，另需上报查询权限 | 撤权后重读、串用另一上报的附件编号 |
| campus:report:decide | 读取候选、受理建单、关联或驳回，另需上报查询权限 | 无受理权限、已撤回、过期版本、错点位或类别 |
| campus:order:read | 读取辖区工单和历史，只返回当前用户可执行的派单及转派动作 | 跨区查详情、借个人岗位扩大管理范围 |
| campus:order:evidence | 另需工单查询权限，按当前关联读取现场或整改照片 | 用其他工单拼接文件编号、撤权重读 |
| campus:order:assign / campus:order:transfer | 分别授权首次派单、转派和对应候选查询，另需工单查询权限 | 选无效整改员、向原人转派、已复查或版本过期 |
| campus:order:review | 对辖区最新整改提交通过或退回，另需工单查询、证据查看权限 | 曾参与任一轮整改、缺少材料权限、旧轮次、失效版本或空白退回原因 |
| campus:order:merge / campus:order:void | 分别授权合并（含候选查询）与作废，均需工单查询权限，照片另需工单证据权限 | 非待派来源单、目标等于原单、目标版本过期、跨点位或类别合并 |
| campus:statistics:export | 另需统计查询权限，导出当前范围汇总 | 单独授予导出、修改数字、撤权、越界、时点异常 |
| campus:statistics:read | 查看辖区统计和指标摘要 | 访问授权范围外的上级或其他区域，凭统计权限读取工单照片 |
| campus:audit:read | 查询辖区内的变更摘要 | 查看跨区人员授权、读取私密材料、撤权后翻页 |
| file:read | 查看有权读取的对象材料 | 凭旧链接读取转派或撤权后的材料，绕过对象范围直接下载 |

读查询以 [CampusMapper.xml](../server/campus-api/src/main/resources/campus/CampusMapper.xml) 为对照。隔离样例 M1 管理 A 栋并在 B 栋巡检。移动端对照请求为 `GET /api/v1/tasks?scope=managed&from=2030-01-07&to=2030-01-13&page=1&size=20`。Web 在服务端固定管理视角。两端按任务 ID 集合与每个可见点位核对，不能混入 B 栋个人任务。

- 管理辖区沿区域树向下展开并去重，查询得到可见点位后按班次计数。现有 areaId 精确筛班次所属区域。跨楼班次可能只返回部分点位，展示「辖区内已查」，不推断整班已完成。整班操作须单独校验完整范围。
- 现有分页从 1 开始，默认 20，最大 100。周历须取齐所选范围再统计，某页失败时保留重试入口并标记数据未齐。按任务 ID 去重、按开始时间和 ID 排序，分页期间数据变化导致数量不符时重新读取。[整周读取](../admin-web/src/week.ts)发现总数变化、重复编号或页长不匹配时从第一页重试一次，仍不一致就清空本周内容并提示重试。分页无法保证所有页来自同一个数据库快照，状态变化后可手动刷新。
- [隔离用例](../tools/verify-week.cjs)准备 101 班，重复覆盖同一楼层，首班混入一处无权查看的外楼点位。检查末页人数和点位数、第二页中断、总数变化重读、无重复详情请求、展开折叠、刷新恢复和撤权。地址只记录 week（周一）、area、status、view 和 task，恢复时按新请求的可见范围校验。
- overdue 只标记已过截止时间的 pending、in_progress。completed 的按期结果须另查完成时间或统计明细。缺少证据时不标注按期或超时。

### W4 操作记录验收

1. [审计测试员](../admin-web/README.md#审计测试员)通过 GET /audit 查询。可选 kind、number、from、to、asOf、page、size。编号精确匹配对象内部编号或工单展示编号。起止日期按北京时间含首尾。页码从 1 起，默认 20，最大 100。页面每页 8 条，按时间倒序，同一时刻按来源和来源记录编号稳定排序。翻页及对象回查沿用服务端返回的时间上限，每次重新校验权限。
2. 数据来自班次、上报、工单事件，另取实查、扫码核验、绑定审核及人员授权、计划、点位、区域、路线、检查模板相关的指定回执。模板发布由版本回查所属模板。已写事件的动作无需再读同一操作的请求回执。自动事件省略 actorId。before 与 after 表示事件记录的状态，人员变更仅表示授权条数。回执以外的未记录动作、失败请求、浏览和登录不在范围内。回执留存时间会影响可回查历史，当前无独立归档或防篡改机制。
3. 按[权限模型](13-组织与权限模型.md#Web-操作记录)过滤后再计算总数。无关辖区与不存在的编号均返回空列表。无授权 403，会话或身份失效 401。类型未知、时间倒置、未来时点和错误分页返回 422。页面清除无权查看的列表与详情。
4. [接口回归](../tools/verify-audit.cjs)验证十类来源、内外编号、混合辖区授权、状态顺序、时点、空页和脱敏。[浏览器回归](../tools/check-web.cjs)检查工单 A201 历史、日期冲突、原列表恢复、空结果、撤权和窄屏焦点。

### W4 统计验收

1. [统计测试员](../admin-web/README.md#统计测试员)使用 GET /statistics/overview，传 areaId、from、to，可选 asOf。首次查询由服务端给出时点。GET /statistics/details 使用相同参数和返回的 asOf，另传 metric、page、size。页码从 1 起，默认 20，最大 100。Web 页每页 6 条。授权区域含其下级。跨区或缺少统计授权返回 403，失去管理身份返回 401。日期倒置、未来时点、未知指标或缺失明细时点返回 422。
2. 两端复用 [Statistics](../server/campus-api/src/main/java/cn/campusguard/Statistics.java)。按北京时间起始日取到期且未取消班次。任务完成率和按期完成率均以到期班次为分母，前者包含逾期完成。漏巡按到期时未查的任务点位计次，尚未补巡再排除统计时点前已补查的记录。按创建日取有效工单，排除截至时点已作废的来源单。关闭率以有效工单为分母。另列逾期未结和未派单。无分母显示横线。
3. [隔离回归](../tools/verify-statistics.cjs)对比两端同一时点的九项计数及逐条记录，核对补巡前后、分页、空数据、撤权及越权。[浏览器回归](../tools/check-web.cjs)检查日期改变、空分母、分页、明细数量变化和撤权清屏。选择其他指标只请求明细。明细总数与概览不一致时清空列表，提示重新统计。
4. 明细中的任务点位显示所属班次，工单带业务单号。只读统计不授予查看原单或证据的权限。
5. POST /statistics/export 需要查询与导出权限及 CSRF 请求头。提交 areaId、from、to、asOf 和 counts（概览中除 asOf 外的九项原始计数）。复用概览查询，重新校验辖区和时间，逐项比较计数。参数错误返回 422，统计变化返回 409，无权返回 403。前端遇到冲突须重新查询，遇到撤权清屏。
6. 200 响应为不缓存的 XLSX 附件，含辖区及编号、筛选日期、北京时间、九个数量、三项可计算比率及分子分母。按单页打印设置生成，不写个人、业务明细、附件或公式。导出不持久化文件，未纳入操作记录。浏览器验证下载、网络异常、数据冲突及撤权，隔离脚本解开 XLSX 核对单元格及空分母。

### W4 合并与作废验收

1. 用[工单处置测试员](../admin-web/README.md#工单处置测试员)进入辖区待派工单。GET /orders/{id}/merge-targets 分页返回同点位、同类别的其他待派、整改中或待复查工单。仅有作废权限不能查候选。仅有合并权限不能作废。缺少权限返回 403。
2. POST /orders/{id}/merge 和 POST /orders/{id}/void 均提交 requestId、version、reason，原因必填，最多 500 字符。合并另带 targetOrderId 与 targetVersion。空白原因、合并到本单返回 422。来源已派、版本变化、目标已结或不匹配返回 409，要求重新读取。
3. [工单事务](../server/campus-api/src/main/java/cn/campusguard/Orders.java)先锁点位，按编号锁工单并校验双方版本。合并后来源工单作废，全部关联上报移入保留工单，照片仍随各自上报。用原单请求这些照片返回 404。保留工单增加版本，阶段、整改员和期限不变。两单事件均可核对方向。
4. 单独作废保留原单关联的上报和照片。上报仍为 linked，移动端进度为 rejected。两种操作都记录原因和上报事件，为来源单上报人写入站内通知。重复请求返回同一回执。当前无恢复入口。
5. [隔离回归](../tools/verify-resolution.cjs)覆盖权限拆分、同单与失效目标、照片归属、重放和并发作废。[浏览器流程](../tools/check-web.cjs)检查空白原因、双方照片、返回修改、确认及处理记录。写操作仅用独立样例。

### W4 整改复查验收

POST /rounds/{id}/review 沿用 [ReviewRoundInput](openapi.json)。路径参数是整改轮次 ID，version 取自工单详情。传入 requestId、version、review.decision（approve 或 return）及可选的 review.reason。退回时必须说明原因，最多 500 个字符。过期工单返回 409，缺少权限或本人参与整改返回 403，空白退回意见返回 422。成功回执包含工单 ID、新版本、状态和事件 ID。

| 核对场景 | 预期结果 |
|---|---|
| 第一次提交整改后退回 | 工单回到 assigned。原整改员收到意见，负责人、期限与优先级保留。重复提交相同请求只保留一次决定 |
| 补交照片后通过 | 原轮次及意见保留，只有最新一轮可复查。通过写入关闭时间，上报进度变为 resolved |
| 上轮整改人退出整改岗位并换人 | 只要参与过任意一轮整改，本人仍不能复查。不能通过手工构造请求绕开 |
| Web 与移动端同时复查 | 一端成功，另一端 409。数据库只有一条结论。Web 遇到冲突时读取最新状态，需重新进入才能继续操作 |

接口和权限测试见 [verify-review](../tools/verify-review.cjs)，浏览器操作见 [check-web](../tools/check-web.cjs)。照片通过工单附件接口单独鉴权。复查提交复用 [Orders.reviewRound](../server/campus-api/src/main/java/cn/campusguard/Orders.java) 的事务、锁、幂等回执与通知。

### W4 工单调度验收

| 操作 | 请求范围 | 结果和约束 |
|---|---|---|
| GET /orders | status、overdue、keyword、from、to、page、size | 固定管理视角。按工单号或地点检索，日期按北京时间创建日归属。仅 assigned 和 review 未完成且超过截止时间时计为逾期 |
| GET /orders/{id} | 服务端校验点位管理辖区 | 返回多条来源、按轮次倒序的整改记录、复查结果、事件和当前允许的操作。非辖区工单返回 404 |
| GET /orders/{id}/files/{fileId} | 核对工单及当前来源或整改轮次的附件归属 | 返回禁止缓存的 JPEG 或 PNG，不复用客户端旧链接 |
| GET /orders/{id}/workers | page、size。按工单状态检查派单或转派权限 | 从工单点位取区域并固定 worker 岗位。非派单或转派阶段返回 409 |
| POST /orders/{id}/assign | requestId、version、assigneeId、priority、dueAt | 仅 unassigned 可指派。使用未来时间，优先级为 regular 或 priority |
| POST /orders/{id}/transfer | requestId、version、assigneeId、reason | 仅 assigned 可转派给其他人。保留原期限和优先级 |

两项写入均校验 CSRF，由 [Orders](../server/campus-api/src/main/java/cn/campusguard/Orders.java) 统一校验人员、范围、状态和版本，写入事件与通知。用[隔离测试](../tools/verify-dispatch.cjs)从上报创建独立工单，重放首次派单，验证转派前取得的照片链接失效，新负责人读取期限和优先级保持不变。手工步骤见[派单测试员](../admin-web/README.md#派单测试员)。

### W4 上报受理验收

| 操作 | 输入和范围 | 结果 |
|---|---|---|
| GET /reports、/reports/{id} | 列表支持 page、size、status、id。状态为 pending、linked、invalid、withdrawn，省略时查全部 | 按创建时间和编号倒序。详情有当前工单号、处理原因和附件编号时一并返回，不返回上报人身份 |
| GET /reports/{id}/files/{fileId} | 核对上报辖区、附件绑定与照片读取范围 | 返回禁止缓存的 JPEG 或 PNG。撤权后拒绝访问，附件不匹配返回 404 |
| GET /reports/{id}/candidates | 按上报取点位和类别，分页列出待派、整改中、待复查工单 | 返回编号、版本、时间、状态和原描述。已处理的上报返回 409 |
| POST /reports/{id}/accept、link、reject | 均需 CSRF、requestId 和上报 version。关联另带 orderId、orderVersion、reason，驳回另带 reason | 建单返回新工单，关联与驳回返回上报变更回执。复用 [Reports](../server/campus-api/src/main/java/cn/campusguard/Reports.java) 事务与通知 |

[隔离测试](../tools/verify-intake.cjs)从移动接口提交照片和上报。验证重复建单回执一致、关联冲突不改变上报、驳回原因可从移动端查回。跨区列表为空，详情返回 404，写入返回 403。浏览器端重试同一请求复用请求号，刷新后需按编号回查。工单查询与派单另行验收。

### W3 标准与路线验收

POST /templates 建立空模板，GET 与 POST /templates/{id}/versions 查看和发布检查项。GET /template-versions 提供版本编号与模板对照。POST /routes 创建路线，GET 与 POST /routes/{id}/versions 查询历史和发布新版本，POST /routes/{id}/retire 提交停用原因。停用操作改变记录版本号，展示历史以实际发布序号为准。模板改版不会自动迁移路线。通过[隔离用例](../tools/verify-standards.cjs)核对旧计划、新计划、路线停用和移动端标准。

用隔离数据按以下顺序复查，避免停用现场正在使用的路线。记录模板版本 ID、路线发布序号、计划 ID 和任务 ID。模板的第 2 版与路线的第 2 版是独立编号。

| 步骤 | 输入或操作 | 验收结果 |
|---|---|---|
| 1　保留旧草稿 | 标准第 1 版要求出口通畅，异常至少 1 张照片。路线第 1 版使用点位 101 和该标准，保存计划甲 | 再次并发提交同一标准请求号得到相同回执。重复检查项编号、重复点位均返回 422 |
| 2　切换版本 | 标准第 2 版增加指示灯检查，异常至少 2 张照片。路线第 2 版改为点位 103 并选新标准，保存计划乙 | 甲保留 101，乙使用 103。再选路线第 1 版新建计划返回 409。撤销路线发布权限后改版返回 403 |
| 3　停用后回查 | 停用该测试路线，再用最新路线新建计划。分别发布已保存的甲和乙 | 新建返回 409，历史仍有两版。两个草稿在点位与人员仍有效时均可发布。用巡检员身份按任务 ID 读回两套原标准 |

排班员有计划查询权限时可读取排班所需的路线和模板目录。查看标准全文历史与版本索引还需标准查询权限。仅有标准查询权限的人员可查看辖区点位，标签、人员档案和计划各自单独授权。

### W3 区域与点位验收

GET /catalog/areas 按权限返回带编号、版本及可见父节点的区域分页。GET /points 兼容原排班查询。POST /areas 新增下级区域，/areas/{id}/rename 改名。POST /points 建档，点位子路径 rename、location、disable、enable 和 reissue 使用请求号和版本。GET /points/{id}/impact 只返回影响计数，保存时锁定点位重新计算。停用时作废原码，启用后须打印当前版本。GET /points/{id}/label 必须携带点位 version，返回当前有效标签，补打不换版。具体操作见[点位回归](../tools/verify-catalog.cjs)。

### W3 人员与绑定审核验收

人员移交的 POST /people/{id}/transfer-preview 与 POST /people/{id}/transfers 使用档案编号，提交 version、targetId、receiverId、reason、requestId。目标须为另一楼栋，接收人为不同的有权管理员。GET /transfers 仅展示本人参与且仍管理相应楼栋的记录，按待接收优先、编号倒序分页。POST /transfers/{id}/decision 使用移交编号，提交 action（accept、reject 或 withdraw）、reason 和 requestId。接收方可接收或拒绝，只有发起人可撤回。接收前锁定移交记录与人员，重新检查双方权限、人员版本、岗位与未结工作。接收时统一变更全部原岗位的辖区并记录授权快照，其他决定不修改人员。[隔离验证](../tools/verify-transfers.cjs)覆盖权限、到期、版本变化、重复提交和跨端生效。

POST /people 传 name、personNo、areaId、roles、reason 和 requestId。档案、初始岗位辖区与操作记录在同一事务提交。仅接受一个可管理的校区或楼栋，返回内部编号、版本及 unbound。相同请求重试复用回执，重复编号或同一请求号改内容返回 409。不生成凭据。GET /people 按姓名或档案 ID 分页，GET /people/{id} 仅展示辖区内授权。POST /people/{id}/preview 核对受影响班次、有效计划和工单。POST /people/{id}/grants 重新检查权限、版本和工作覆盖，阻断尚需移交的授权变更。POST /people/{id}/disable-preview 和 POST /people/{id}/disable 均提交 version、reason、requestId。预览返回停用后失效的岗位及待移交编号。写入前锁定档案并重新核查，成功后清退会话、保留档案与审计快照。GET /bindings 返回脱敏队列，POST /bindings/{id}/review 通过时须携带匹配档案编号及版本。写入使用 CSRF、请求号、版本和原因。详见[隔离回归](../tools/verify-people.cjs)。

### W2 从草稿到手机的对账

使用[排班操作说明](../admin-web/README.md)复测。GET /plans/{id}/overlaps 按授权点位的当前执行人筛出其他计划在相邻日内的有效班次，前端再按执行星期与北京时间比较半开时间区间。重叠只提示，允许人工确认。计划启用后调度器仍按当天执行日补发。历史草稿继续使用已保存点位。排班写入的自动用例见 [verify-planning](../tools/verify-planning.cjs)。

1. 从 [20 的隔离样例](20-巡检计划联调与验收.md)取得 A 栋、巡检员和模板版本。按原例用 101、103 创建显式点位计划，再以独立请求号测试引用路线的计划。两个输入分支分别验证，避免将样稿里的 B 栋和数据库中的 A 栋混用。
2. 按 [Planning](../server/campus-api/src/main/java/cn/campusguard/Planning.java) 核对创建时的区域、当前路线版本、执行人和模板。旧版本创建应冲突。建好草稿后改版路线，重读草稿仍按原有序点位展示。草稿编号和版本来自创建回执。用 POST /plans/{id}/draft?version=N 提交与新建相同的完整表单和新请求号。区域固定，保留原路线版本时复用点位，切换路线时校验当前版本。保存后核对编号不变、版本递增、旧版本修改被拒绝。
3. 按 [Dispatch](../server/campus-api/src/main/java/cn/campusguard/Dispatch.java) 发布 7–13 日的周一、周三夜班。用返回的 taskIds 重读两份任务，核对服务日、跨日截止、执行人、点位顺序和检查标准。管理员看 managed，巡检员看 mine。手机切至对应开始日后主动刷新。现有微信订阅没有排班发布事件。
4. 模拟发布已提交但响应丢失。原请求重试回执一致。另用最新版本和新请求号重发同一区间，已有编号不变。取消其中未实查的一班后重发，仍须读回 cancelled。暂停计划后现有班次可查，新增发布应失败。用 POST /plans/{id}/resume 提交 version、reason 和 requestId。确认恢复后不会自动补发往日班次，原取消状态不变。
5. 单独覆盖执行人撤权、点位停用、无匹配星期和两人同时发布。候选日期为零时界面拦截。失败时核实计划版本、任务数和事件无部分写入。保留账号代号、请求号、计划编号及版本、两端任务编号、实测结果和脱敏证据。

## 5　开发顺序与验收

| 阶段 | 可独立检查的结果 | 核心用例 |
|---|---|---|
| W0 设计评审 | 打开[排班样稿](../design/Web巡检排班评审.html)，核对 29 的比例、状态和键盘操作，记录待改项 | 仅模拟数据，不计为实现 |
| W1 登录与只读 | 登录后按区域查看真实班次清单与点位详情 | 同账号移动会话仍有效。无映射拒绝；跨区详情、附件、数量均受限 |
| W2 排班闭环 | 从已有人员、路线和标准创建并发布计划，小程序同步读取 | 重复发布、跨日、版本冲突、无效执行人、编辑失败回滚、暂停、恢复与取消各测一次。按 [20](20-巡检计划联调与验收.md) 对账 |
| W3 基础配置 | 完成人员授权、身份审核、区域、点位、标准和路线维护 | 跨岗权限、旧码失效、路线改版后旧任务保持、停用影响可查 |
| W4 隐患和统计 | 上报到复查关闭，提供可下钻统计及审计 | 转派后旧人不可读、本人整改不能自审、并发复查仅一份结果、零分母正确 |
| W5 交付 | [微信真机与 Web 联合演示](32-微信真机与Web联合验收.md)，[空库搭建和备份恢复](31-空库搭建与数据库照片联合恢复.md) | 数据库与照片同时恢复，按编号核实材料、事件及统计。演示环境禁用共享初始密码 |

跨端发布前需重跑小程序回归。每阶段在 HANDOFF 写清已实现、仅演示、已联调和未验收，记录契约版本与验证命令。
