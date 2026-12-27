# CampusGuard 管理端 · W3 区域、点位、人员与排班

本机入口为 [巡检班次](http://127.0.0.1:8080/admin/index.html)。从仓库根目录运行以下命令。使用后台账号登录，微信和学号会话独立。当前可按开始周、班次所属区域和状态查询，浏览每页 10 个班次。点选班次可看辖区实查、每站负责人、异常标记、调度说明和检查标准。原只读账号仍只显示班次。具备计划权限的账号可从右上角「巡检计划」进入排班。

## 已开通的本机账号

已由维护人员开通本机测试账号时，在同一 Windows 用户下执行以下命令。终端会显示用户名，随机密码复制到剪贴板，请直接粘贴到登录页。剪贴板可能有历史记录，使用结束后自行清除。登录成功后刷新页面仍可查看班次，退出将结束本浏览器会话。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1
```

### 点位测试员

账号为 `campus-catalog`。在同一 Windows 用户下复制密码，进入「区域与点位」。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1 -Catalog
```

1. **只读核对**　在全部辖区输入 C14，可按楼栋、楼层、名称或编码定位。点「查看与打印」核对位置、点位编号与码版本。补打保留原码，打印前会重新获取当前有效标签。打印时关闭浏览器自带页眉页脚。点「停用点位」查看影响后取消，不会更改数据。
2. **新增测试点**　在已授权的校区选择楼栋或新建楼栋，选择楼栋新增楼层，再选楼层新增点位。区域编号和点位编码各自唯一，确认后保存到开发库。改名需原因，保留物理编号和所属层级。名称改动也会反映在引用该名称的历史查询中。
3. **辅助定位**　填写 GCJ-02 纬度、经度或勾选清除标定。此操作不换码，不改变小程序宽松到场核验规则。
4. **使用专门测试点操作**　换发需填写原因，确认后旧码立即失效，替换张贴并回收旧标签。停用会再次使旧码失效。活跃路线、有效计划、未完成站点、待受理上报或未结工单需先处理。草稿仅提示。重新启用后重新打印。请勿在现场使用的点位试验换码或停用。

### 人员测试员

登录 `campus-people` 后直接进入「人员与授权」。该账号不能查看班次或发布计划。若同时具备人员和班次查询权限，可从页头切换。复制人员测试员的密码用以下命令。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1 -People
```

1. 在「人员档案」输入姓名或内部档案编号。辖区外的授权不会展示，人员编号仅显示末四位。管理员、本人、Web 账号、跨辖区和停用档案无编辑按钮。
2. 对普通档案点「调整授权」。逐行选岗位与辖区，填原因后点「预览变更」。核对新增、移除和需要先移交的班次、启用计划、工单。点「取消」不写入。**确认保存会修改本机实际授权**，小程序下次请求按新范围校验。独立学号账号只能调整原登录岗位的辖区。
3. 「绑定审核」只列待处理的微信申请。核对校园证件、候选档案和所属区域后填写意见。未匹配时只能驳回。通过后申请人重新微信登录。请勿为了试用而审核真实申请，隔离回归自动创建样例。

### 排班测试员

本机演示库已开通时，账号为 `campus-planner`。使用下面的命令复制该账号的密码。不带参数时仍复制原只读账号的密码。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1 -Planner
```

1. 登录后点击「巡检计划 → 新建计划」。选择计划区域和该区域的巡检员。已有启用路线时选择路线和当前版本。没有路线时可直接添加点位、选模板、调整顺序。点位与模板须在计划区域及其下级范围内。
2. **本机 C14 示例**　选择 C14 宿舍，指定有该区域巡检岗位的本人账号，输入容易识别的班次名称。单次选开始日期和时间，选择已有点位和检查模板。点「保存草稿」后只生成计划。刷新页面仍可在列表找到。发布前注意这一步之后的操作将写入实际开发库。
3. 核对负责人、跨日提示、站点顺序和模板版本。每周计划可分段发布，单次含首尾最多 31 天。点「核对发布」检查匹配日期和其他计划中的重叠班次。点「确认发布」后按回执里的任务编号查看具体班次。补发时已存在的任务沿用原编号，已取消的班次不会恢复。
4. 微信开发者工具用 pages/home/index 和 mode=live，切换到对应巡检员，选择班次开始日并下拉刷新。按任务编号、时间和站点顺序核对。排班发布不触发微信订阅消息。结束时刻早于开始时刻时，按次日结束。
5. 暂停计划仅停止后续生成，已有班次保留。取消单班需要该班次未实查且仍待执行或进行中。两种操作都必须填原因，当前没有恢复入口。需要测试变更时使用独立批次。
6. 超时后保留页面和原输入，再点原按钮会复用同一请求号。刷新或退出会丢失内存中的请求号，此时先核对已保存的计划和班次。冲突后刷新重读版本。现阶段不支持修改已保存的草稿或恢复已暂停的计划。

## 首次搭建

先按[服务端说明](../server/README.md)准备校园开发库、微信身份、Redis、MySQL 维护连接和 Java。以下步骤面向本机 Windows 开发。建议使用 Node 22.16+ 或 24、JDK 17、Maven。前端构建产物位于 dist，打包时复制到 JAR 的 static/admin。后端单独编译仍可使用移动 API。

```powershell
npm.cmd ci --prefix admin-web
npm.cmd run build --prefix admin-web
mvn.cmd -B -ntp -f server/pom.xml clean package
```

- **只在首次开通时执行。** 先核对本人授权、实际姓名、账号编号、微信绑定与 admin 辖区。请勿按示例姓名、序号开通。使用本机已有的 mysql login-path campus-admin。下面命令仅适用于空的若依权限表，账号编号须替换为已核实的内部编号。
- 脚本检查指定账号已审核、已绑定微信、未映射且具有管理辖区。若尚未安装五张若依权限表，自动执行 [21 号脚本](../sql/21_web_access.sql)。本机凭据加密保存在当前 Windows 用户的 `%LOCALAPPDATA%\CampusGuard\web-reader.xml`。已有凭据或若依用户时拒绝覆盖。数据库事务提交失败时先核实库中映射和凭据文件，再由维护人员处理。
- 已有若依系统由维护人员核对表结构和同库授权，显式设置 ci_account.sys_user_id，按需授予有效角色 campus:task:read、campus:people:read 或 campus:point:read 作为登录入口。禁止导入默认用户和密码。服务运行账号只需对五表读取。

```powershell
$account = Read-Host 'Verified internal campus account ID'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-local.ps1 -AccountId $account -Username campus-reader
```

点位模块使用原业务表。在新演示库完成 W1 后，按开通授权执行一次 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-catalog.ps1`，自动应用 [23 号授权](../sql/23_catalog_grants.sql) 并建立独立账号。凭据同目录存为 web-catalog.xml。须配置原有的点位签名密钥，浏览器仅接收服务端签发的标签内容。

人员模块使用原业务表。新演示库在 W1 之后经授权执行一次 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-people.ps1`，自动应用 [22 号数据库授权](../sql/22_people_grants.sql) 并创建独立账号，凭据同目录存为 web-people.xml。其他环境按[权限表](../docs/30-Web管理端架构接口与验收.md)分配菜单，禁止照搬演示账号。

W2 不新增业务表。新的本机演示库如需专用排班账号，先完成 W1 只读登录，再经维护人员确认执行以下命令一次。脚本只适用于名为「演示校区」的本机开发库，创建独立校园测试档案、若依账号、角色及菜单记录。不会更改原账号，也不绑定微信或设置学号密码。已有排班权限配置时请核对当前角色，避免重复导入。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-planner.ps1
```

| 后台权限 | 允许操作 |
|---|---|
| campus:point:read | 读取辖区区域树、点位及停用影响，为以下四项的前置权限 |
| campus:area:edit | 新增楼栋与楼层、修改区域名 |
| campus:point:edit | 修改名称、标定和启停。新建点位同时需要打印权限 |
| campus:point:print | 取得当前有效标签并打印 |
| campus:point:reissue | 换发标签，同时需要打印权限 |
| campus:people:read | 读取辖区人员、脱敏编号与本辖区岗位 |
| campus:binding:review | 核验普通微信申请，另需人员查询权限 |
| campus:people:grant | 预览并保存普通人员的岗位与辖区，另需人员查询权限 |
| campus:task:read | 读取辖区班次与点位，排班模块前置权限 |
| campus:plan:read | 查询计划、路线版本、可选巡检员、模板、点位和重叠候选 |
| campus:plan:create | 保存新草稿，另需计划查询权限 |
| campus:plan:publish | 发布、补发，另需计划查询权限 |
| campus:plan:pause | 暂停已启用计划，另需计划查询权限 |
| campus:task:cancel | 取消辖区内符合条件的班次 |

确认 8080 空闲后按[本机启动说明](../server/README.md)启动。修改 Vue 时可另开终端运行 `npm.cmd run dev --prefix admin-web`，按终端的 /admin/ 地址访问。只在 127.0.0.1 调试。Vite 仅代理 /api/admin/。正式部署前需另做 HTTPS 和访问控制评审，当前不支持局域网或公网管理登录。

## 登录与查询约定

[管理端 OpenAPI 1.3.0](../docs/admin-openapi.json) 共 36 项，引用[移动端契约](../docs/openapi.json)中的班次与区域结构。统一前缀 /api/admin/v1。所有 ID 在响应中按字符串传递。

1. GET /csrf，保留同源 Cookie，将 token 作为 X-CSRF-TOKEN 请求头。POST /sessions 使用表单 username、password。凭据错误、未映射、无权限统一返回 401。同名失败 5 次后 10 分钟窗口内返回 429。成功返回 204，并更新会话标识。
2. GET /me 返回显示名、管理辖区和功能权限。GET /areas 分页读取可选区域。GET /tasks 使用 from、to，含首尾不超过 31 个日历日，支持 page、size、areaId、status、overdue。按北京时间开始日归属。查询区域精确匹配班次所属区域，跨楼班次可选全部授权区域查找。GET /tasks/{id} 仅返回当前可见点位。切换条件丢弃旧响应。
3. 退出前重新 GET /csrf，再 POST /sessions/logout。空闲超时 30 分钟，服务重启后重登。每次业务请求重查用户、角色、菜单、校园映射及辖区。权限撤销后的请求清除旧视图。即使是若依超级管理员，也必须显式映射并拥有功能授权与校园辖区。
4. 管理会话保存在服务器内存，限本机。Web 登录不替换移动令牌。排班操作沿用原请求日志、版本和任务事件。暂未提供多浏览器接管、找回管理密码或独立审计页面。已有 QA 批次保持不变。

## 回归

先完成以上构建，安装[契约检查依赖](../docs/20-巡检计划联调与验收.md)及 Chrome。使用临时 MySQL、Redis、模拟微信和真实浏览器，独立于常驻库。

```powershell
npm.cmd install --prefix .vendor/browser playwright-core@1.66.1
node tools/verify-mysql.cjs --campus --contract --web --web-browser
```

覆盖登录前拒绝、CSRF、错误凭据、登录限流、会话轮换、撤权、跨区列表和详情、跨岗隐藏、手机会话共存、点位交接、翻周和空态、筛选、刷新及退出。[排班用例](../tools/verify-planning.cjs)另测路线换版、重复请求、跨端任务核对、暂停和取消。浏览器验证跨日发布、点位自选、回执回跳及补发。[人员回归](../tools/verify-people.cjs)覆盖脱敏、候选版本、审核后重登、撤权、进行中工作与幂等回执。[点位回归](../tools/verify-catalog.cjs)另测跨区、重复请求、二维码与小程序可见性。标签样张保存在 .vendor/catalog-label.pdf。截图保存在 .vendor/web-catalog-宽度.png、.vendor/web-live-宽度.png、.vendor/web-people-宽度.png 和 .vendor/plan-*.png，仅使用隔离样例。

## 已引入依赖

构建版本以 [package-lock.json](package-lock.json) 为准。Vue 3.5.48、Element Plus 2.14.10、Element Plus Icons Vue 2.3.2、Vite 7.3.8、Vue 插件 6.1.2、vue-tsc 3.4.5 为 MIT。TypeScript 5.9.3 为 Apache-2.0。qrcode 1.5.4 及 @types/qrcode 1.5.6 为 MIT，按需加载，不向第三方上传标签内容。bcryptjs 3.0.3 为 BSD-3-Clause，仅用于本机开通和隔离测试。若依五表结构及 SecurityUtils 的来源与许可见[服务端说明](../server/README.md)。
