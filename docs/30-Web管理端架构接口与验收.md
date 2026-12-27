# 30　Web 管理端架构、接口与验收

[产品](28-Web管理端产品与交互设计.md) · [界面规格](29-Web管理端视觉与动效规范.md) · [当前 API](openapi.json) · [现有授权模型](13-组织与权限模型.md)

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

## 2　接入前必须解决的问题

**现状**　当前 `campus-api` 只扫描校园业务包。[服务端说明](../server/README.md)和 [MobileApi](../server/campus-api/src/main/java/cn/campusguard/MobileApi.java) 中的登录入口处理微信及学号会话。若依底层模块已引入，[管理安全链](../server/campus-api/src/main/java/cn/campusguard/AdminSecurity.java)独立处理本机管理登录，以若依五表和已审核校园档案共同授权。现有 71 项操作含登录、找回和受会话保护的业务操作。后端有业务能力与 Web 端能够直接调用是两项独立验收。

**接入方案**　同一 Spring Boot 应用增设受保护的管理入口 `/api/admin/v1`，保留 `/api/v1` 现有语义。先做一个只读班次的端到端验证，再批量扩展。管理控制器适配身份和参数，领域查询、业务校验、幂等及事务复用现有服务。凡有逻辑留在移动控制器中，先抽取并跑原测试，避免维护两套状态机。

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

下面列的是已存在的移动端操作。路径省略 `/api/v1`，GET 表示查询，其他操作为 POST。下表为设计时的能力对照。W1 至 W3 已完成的管理操作以独立的 [管理端契约](admin-openapi.json) 为准。

| 范围 | 可复用的业务能力 | Web 需要补齐 |
|---|---|---|
| 会话与授权 | GET /me 对应的档案及岗位范围查询 | 独立登录、登出、当前管理身份、功能权限及会话失效处理 |
| 人员与审核 | GET /bindings、POST /bindings/{id}/review、GET /assignees | 全员分页、人员详情、岗位与区域成对授予、撤权影响查询、停用及留痕。候选人接口不能代替人员管理 |
| 区域与点位 | GET /areas、GET 和 POST /points、位置 /location 与换码 /reissue | 区域增改、点位编辑和停用、停用影响、二维码打印与补打。区域树须处理分页 |
| 标准与路线 | GET 和 POST /templates、/templates/{id}/versions、/routes，GET /routes/{id}?version=，POST /routes/{id}/versions 和 /routes/{id}/retire | 组合编辑器、版本比较。当前可按编号查看历史路线，尚无路线版本目录查询。创建计划只能引用当前启用版本 |
| 排班 | /plans、/plans/{id}、/plans/{id}/publish、/plans/{id}/pause | 候选日期预览、计划与任务关联、跨计划重叠提示。当前缺少修改已有草稿与恢复已暂停计划的操作 |
| 执行 | GET /tasks、/tasks/{id}、/inspections/{id}，取消、交接、补巡 | 周视图批量执行人摘要、操作条件与结果回查。核验、上传、实查仍由移动端发起 |
| 上报与工单 | /reports 系列受理、关联、驳回，/orders 系列派单、转派、合并、作废，/rounds/{id}/review | 管理端附件鉴权、批量摘要、证据对照和覆盖范围校验 |
| 统计与记录 | GET /statistics/overview、/statistics/details，已有业务事件 | 部分统计按到期或创建日期分组。独立操作审计、汇总导出、备份恢复验收待建 |

**关键字段缺口**　当前 TaskSummary 有起止时间、区域、路线名、实查数、总数和逾期标记，未提供计划编号和班次负责人姓名。TaskPoint 的 assigneeId、assigneeName 可按点位变化。正式周视图须补充按权限聚合的计划来源和实际执行人摘要，或只在选中班次后读取详情。禁止给一周每个格子逐一请求详情。缺字段时显示「查看详情」，不能从路线名反推负责人。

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

W1 已实现 GET /csrf、POST /sessions、POST /sessions/logout、GET /me、GET /areas、GET /tasks 和 GET /tasks/{id}。登录使用表单，登录和退出成功为 204。W2 在 [AdminPlanning](../server/campus-api/src/main/java/cn/campusguard/AdminPlanning.java) 增加计划列表、详情、建草稿、重复发布、暂停、未实查取消、人员与资源查询及重叠候选，共 12 项。W3 在 [AdminPeople](../server/campus-api/src/main/java/cn/campusguard/AdminPeople.java) 增加人员查询、详情、变更预览、保存、微信待审队列和审核 6 项。区域与点位在 [AdminCatalog](../server/campus-api/src/main/java/cn/campusguard/AdminCatalog.java) 再增 11 项，共 36 项。正式周历汇总暂未实施。使用 [Web 联调验证](../tools/verify-web.cjs) 检查权限与响应契约。

### 写入与错误处理

- 每个逻辑动作独立 requestId。创建与发布用两个请求号。重试保持原请求号和内容，表单改动后产生新号。已创建未发布时提示草稿编号并允许继续。
- 发布、暂停、取消、换码、复查使用各自对象的 version。409 时保留未提交内容，重读现状并提示变化；禁止自动覆盖。取消仅限无实查的可取消班次，必须记录原因。
- 401 结束当前管理会话并返回登录。403 清空原对象及附件预览。422 将问题标到具体字段。网络中断时先查回执或使用同请求号重试，收到确认前禁止显示完成。
- 统计明细沿用 overview 的 asOf 和筛选。跨午夜、零分母、补巡后漏巡数与尚未补巡数分别按 [07](07-需求验收清单.md) 对账。

### W1 读模型与授权

[当前安全入口](../server/campus-api/src/main/java/cn/campusguard/CampusGuard.java)采用无状态过滤链和移动端路径清单。W1 已给管理路径单独匹配更高优先级的安全链，未声明的管理路径默认拒绝。先验证登录、会话过期、退出和跨端身份隔离，禁止把管理接口整体加入移动端放行清单。独立开发库中的 sys_user_id 可以为空，启动时不得自动把第一个登录人提升为管理员。

W1、W2 已启用 campus:task:read、campus:plan:read 和下表的计划写入及取消权限，W3 已启用下表人员和点位权限。文件和审计权限仍为候选值。每行同时要求账号启用、绑定已批准、后台映射有效且具备对应管理辖区。

| 候选权限 | 允许的动作 | 必测拒绝路径 |
|---|---|---|
| campus:task:read | 查询可见班次和点位 | 仅有巡检岗、仅有其他楼栋管理岗、篡改详情编号 |
| campus:plan:create / campus:plan:publish / campus:plan:pause | 各自负责建草稿、发布、暂停 | 建草稿者无发布权，核对后授权被收回 |
| campus:task:cancel | 取消未实查任务 | 已实查任一点、范围只覆盖部分点位、版本落后 |
| campus:people:read | 查询辖区人员、详情 | 人员账号试读班次，排班账号试读人员 |
| campus:binding:review / campus:people:grant | 审核申请、维护岗位辖区分别授权 | 审核人尝试自行提权或授予超出自身管理范围的辖区 |
| campus:point:read | 目录、点位和停用影响 | 跨区查看影响或标签 |
| campus:area:edit / campus:point:edit | 在管理辖区新增下级区域、更名，点位建档、标定及启停 | 楼层下添加区域、失效版本、未完成事项阻断 |
| campus:point:print / campus:point:reissue | 打印权限可取得当前标签，新建及换码另需各自操作权限 | 无打印权限获取码值、停用后读码、旧标签复用 |
| file:read / audit:read | 查看有权读取的对象材料或操作日志 | 凭旧链接读取转派或撤权后的材料，绕过对象范围直接下载 |

读查询以 [CampusMapper.xml](../server/campus-api/src/main/resources/campus/CampusMapper.xml) 为对照。隔离样例 M1 管理 A 栋并在 B 栋巡检。移动端对照请求为 `GET /api/v1/tasks?scope=managed&from=2030-01-07&to=2030-01-13&page=1&size=20`。Web 在服务端固定管理视角。两端按任务 ID 集合与每个可见点位核对，不能混入 B 栋个人任务。

- 管理辖区沿区域树向下展开并去重，查询得到可见点位后按班次计数。现有 areaId 精确筛班次所属区域。跨楼班次可能只返回部分点位，展示「辖区内已查」，不推断整班已完成。整班操作须单独校验完整范围。
- 现有分页从 1 开始，默认 20，最大 100。周历须取齐所选范围再统计，某页失败时保留重试入口并标记数据未齐。按任务 ID 去重、按开始时间和 ID 排序，分页期间数据变化导致数量不符时重新读取。测试至少准备 101 班，覆盖重复授权和尾页。
- overdue 只标记已过截止时间的 pending、in_progress。completed 的按期结果须另查完成时间或统计明细。缺少证据时不标注按期或超时。

### W3 区域与点位验收

GET /catalog/areas 按权限返回带编号、版本及可见父节点的区域分页。GET /points 兼容原排班查询。POST /areas 新增下级区域，/areas/{id}/rename 改名。POST /points 建档，点位子路径 rename、location、disable、enable 和 reissue 使用请求号和版本。GET /points/{id}/impact 只返回影响计数，保存时锁定点位重新计算。停用时作废原码，启用后须打印当前版本。GET /points/{id}/label 必须携带点位 version，返回当前有效标签，补打不换版。具体操作见[点位回归](../tools/verify-catalog.cjs)。

### W3 人员与绑定审核验收

GET /people 按姓名或档案 ID 分页，GET /people/{id} 仅展示辖区内授权。POST /people/{id}/preview 核对受影响班次、有效计划和工单。POST /people/{id}/grants 重新检查权限、版本和工作覆盖，阻断尚需移交的授权变更。GET /bindings 返回脱敏队列，POST /bindings/{id}/review 通过时须携带匹配档案编号及版本。写入使用 CSRF、请求号、版本和原因。详见[隔离回归](../tools/verify-people.cjs)。

### W2 从草稿到手机的对账

使用[排班操作说明](../admin-web/README.md)复测。GET /plans/{id}/overlaps 按授权点位的当前执行人筛出其他计划在相邻日内的有效班次，前端再按执行星期与北京时间比较半开时间区间。重叠只提示，允许人工确认。计划启用后调度器仍按当天执行日补发。历史草稿继续使用已保存点位。复查写入的自动用例见 [verify-planning](../tools/verify-planning.cjs)。

1. 从 [20 的隔离样例](20-巡检计划联调与验收.md)取得 A 栋、巡检员和模板版本。按原例用 101、103 创建显式点位计划，再以独立请求号测试引用路线的计划。两个输入分支分别验证，避免将样稿里的 B 栋和数据库中的 A 栋混用。
2. 按 [Planning](../server/campus-api/src/main/java/cn/campusguard/Planning.java) 核对创建时的区域、当前路线版本、执行人和模板。旧版本创建应冲突。建好草稿后改版路线，重读草稿仍按原有序点位展示。草稿编号和版本来自创建回执。
3. 按 [Dispatch](../server/campus-api/src/main/java/cn/campusguard/Dispatch.java) 发布 7–13 日的周一、周三夜班。用返回的 taskIds 重读两份任务，核对服务日、跨日截止、执行人、点位顺序和检查标准。管理员看 managed，巡检员看 mine。手机切至对应开始日后主动刷新。现有微信订阅没有排班发布事件。
4. 模拟发布已提交但响应丢失。原请求重试回执一致。另用最新版本和新请求号重发同一区间，已有编号不变。取消其中未实查的一班后重发，仍须读回 cancelled。暂停计划后现有班次可查，新增发布应失败。
5. 单独覆盖执行人撤权、点位停用、无匹配星期和两人同时发布。候选日期为零时界面拦截。失败时核实计划版本、任务数和事件无部分写入。保留账号代号、请求号、计划编号及版本、两端任务编号、实测结果和脱敏证据。

## 5　开发顺序与验收

| 阶段 | 可独立检查的结果 | 核心用例 |
|---|---|---|
| W0 设计评审 | 打开[排班样稿](../design/Web巡检排班评审.html)，核对 29 的比例、状态和键盘操作，记录待改项 | 仅模拟数据，不计为实现 |
| W1 登录与只读 | 登录后按区域查看真实班次清单与点位详情 | 同账号移动会话仍有效。无映射拒绝；跨区详情、附件、数量均受限 |
| W2 排班闭环 | 从已有人员、路线和标准创建并发布计划，小程序同步读取 | 重复发布、跨日、版本冲突、无效执行人、暂停与取消各测一次。按 [20](20-巡检计划联调与验收.md) 对账 |
| W3 基础配置 | 完成人员授权、身份审核、区域、点位、标准和路线维护 | 跨岗权限、旧码失效、路线改版后旧任务保持、停用影响可查 |
| W4 隐患和统计 | 上报到复查关闭，提供可下钻统计及审计 | 转派后旧人不可读、本人整改不能自审、并发复查仅一份结果、零分母正确 |
| W5 交付 | 微信真机与 Web 联合演示，空库搭建和备份恢复 | 数据库与照片同时恢复，按编号核实材料、事件及统计。演示环境禁用共享初始密码 |

跨端发布前需重跑小程序回归。每阶段在 HANDOFF 写清已实现、仅演示、已联调和未验收，记录契约版本与验证命令。
