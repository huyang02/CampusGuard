# CampusGuard 管理端 · W4 上报受理、工单调度、整改复查、工单处置、统计与审计

本机入口为 [巡检班次](http://127.0.0.1:8080/admin/index.html)。从仓库根目录运行以下命令。使用后台账号登录，微信和学号会话独立。默认以[周历](#班次周历)展示已生成班次，也可切换为每页 10 班的列表。点选班次可看辖区实查、每站负责人、异常标记、调度说明和检查标准。原只读账号仍只显示班次。具备计划权限的账号可从右上角「巡检计划」进入排班。

## 班次周历

1. 用班次只读账号或排班账号登录。按北京时间从周一看到周日。点击日期可选周，「本周」回到当前周。区域按班次所属区域精确匹配，实查数、总点数和执行人只对应授权内的点位。
2. 顶部「共」为当前条件下的全部结果，「有效」剔除取消班次。逾期未完成单独计数，不与待巡检或进行中重复。跨夜班归开始日，结束时间前显示「次日」。未发布的草稿不占班次数。
3. 同一时段超过两班时点「另有 N 班」展开当日。选中班次后查看路线、点位实际执行人、首个未查点和检查标准。窄屏可用「返回班次」回到原选择。切换列表与周历保留当前选择，列表自动定位到相应页。
4. 刷新浏览器会恢复周、区域、状态、视图和可见的班次。离开班次模块或退出时清除这些地址参数。若显示「整周数据未齐」，请重试。切换到其他标签页再回来会刷新，填写取消原因时保留表单。
5. 已构建管理端时可以运行 `node tools/check-week-layout.cjs` 查看模拟的 22 班布局回归。真实接口、跨区过滤和 101 班翻页测试使用下文隔离命令。两类截图均在本机 .vendor 目录。

## 已开通的本机账号

已由维护人员开通本机测试账号时，在同一 Windows 用户下执行以下命令。终端会显示用户名，随机密码复制到剪贴板，请直接粘贴到登录页。剪贴板可能有历史记录，使用结束后自行清除。登录成功后刷新页面仍可查看班次，退出将结束本浏览器会话。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1
```

### 审计测试员

账号 `campus-audit` 只读。用开通账号时的 Windows 用户从仓库根目录运行命令，粘贴密码至[本机管理页](http://127.0.0.1:8080/admin/index.html)。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1 -Audit
```

1. 选择「工单」，输入完整工单号或内部数字编号，再点「查询」。日期按北京时间含首尾，不填则不限。选择一条记录查看操作前后状态、时间和内部账号编号。
2. 在已有演示数据中可用工单 A201 核对派单、两次提交和两次复查。编号在不同类型间可能相同，指定类型可缩小范围。
3. 点「查看该对象的全部记录」取消日期限制，沿用当前查询时点。点「返回原查询」恢复原条件、页码和选中项。窄屏点「返回选中行」可回到列表。需要查看之后发生的操作时重新查询。
4. 当前覆盖有事件、审核结论、实查或指定成功回执的变更。登录、浏览、失败请求和导出不在本页。自动操作显示「系统自动」，不提供照片、学号、原因原文或变更入口。人员授权显示前后岗位与辖区组合的条数，相同条数也可能对应不同组合。

### 统计测试员

用开通账号时的 Windows 用户在仓库根目录复制密码，以 `campus-statistics` 登录[本机管理页](http://127.0.0.1:8080/admin/index.html)。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1 -Statistics
```

1. 默认显示首个授权辖区近 7 天的数据，可切换今日、近 30 天或自选日期，日期含首尾。页面顶部显示北京时间。点「更新统计」获取新的统计时点。
2. 点击完成率查看已完成班次，点击按期完成率查看按期完成班次，点击关闭率查看已关闭工单。没有分母时显示横线。已有分母但没有完成记录时显示 0.0%。
3. 选择九项计数中的任意一项查看记录。点「漏巡点位」可见当时漏巡但已补查的点位，点「尚未补巡」仅列出截至统计时点仍未查的点位。核对时保留相同辖区、日期与时点。
4. 点「导出汇总」下载 Excel。文件包含筛选辖区、含首尾的日期范围、北京时间、九项计数及三项比率。比率提供分子、分母及计算方式，分母为零时显示横线。文件按 A4 单页排版。未开通导出权限时按钮隐藏。
5. 导出使用当前概览时点，切换辖区或日期会取消正在进行的下载请求。若汇总数字发生变化，先点「重新统计」，核对后再下载。网络失败时可重试。个人姓名、账号、工单明细和照片不进入文件。查看原单或处理业务须另行授权。

### 工单处置测试员

账号为 `campus-resolution`。使用开通时的 Windows 用户复制密码并登录[本机管理页](http://127.0.0.1:8080/admin/index.html)。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1 -Resolution
```

1. **先看影响**　在「工单管理 → 待派单」选择一张工单。点「合并工单」或「作废工单」查看影响。查看现有记录时用「返回工单」退出。两种操作都要填写原因并再次确认，确认会写入开发库并通知上报人。
2. **合并重复单**　用独立测试数据，在同一点位以同一类别提交两条上报，分别受理建单。选择需要作废的来源单，再选保留工单。对照双方编号、原始上报和照片，核对方向与合并后的上报数量。提交后来源单已作废，所有关联上报转到保留单，双方「处理记录」均可核对去向。
3. **单独作废**　另选一张待派测试单。注明核实依据后确认，工单不再派发，原上报与照片仍在原单。当前未提供撤销操作。
4. 合并目标只显示同点位、同类别的其他待派、整改中或待复查工单。若无候选或候选变化，请刷新核对。目标版本发生变化时必须重新读取，不会自动替换。

### 复查测试员

账号为 `campus-review`。在开通时的 Windows 用户下执行以下命令，把密码粘贴到[本机管理页](http://127.0.0.1:8080/admin/index.html)。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1 -Review
```

1. **只看材料**　在「工单管理 → 待复查」选择工单，点「复查整改」。左侧按上报编号查看原始描述及照片，右侧按轮次查看整改说明、材料和历史结论。窄屏上下排列。点照片放大，按 Esc、点遮罩或关闭按钮退出。样例附件可能缺少实图，完整演示用新拍摄的测试照片。
2. **先核对**　只有最新未处理轮次可填写意见。点「核对结论」后仍可返回修改。确认会写入实际开发库并通知整改员，请用独立测试工单。查看已有工单后可直接返回，放弃未提交的意见。
3. **退回再通过**　整改员在小程序提交一轮材料。复查员选「退回整改」，填写具体原因并确认。原负责人在小程序核对意见与原期限，补拍并提交新一轮。复查员刷新后核对两轮材料，选「通过关闭」并确认。工单转为已关闭，上报人可查看处理进度。
4. **账号边界**　该账号不能派单或转派。本人曾提交过任意一轮整改时，即使已换人，也需其他授权管理员复查。并发冲突会显示最新状态，重读后再核对。网络超时可保持原输入重试，刷新后须先按工单号回查。

### 派单测试员

账号为 `campus-dispatch`。在开通时的 Windows 用户下运行以下命令，在[本机管理页](http://127.0.0.1:8080/admin/index.html)粘贴密码。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1 -Dispatch
```

1. **只读检查**　在「工单管理」切换阶段，输入工单号或地点，选择创建日期或勾选「仅逾期」后查询。点选工单，在详情里切换「原始上报」「整改轮次」「处理记录」。照片点开时才读取，可按 Esc、点遮罩或右上角关闭。早期样例可能只有附件编号。
2. **准备独立记录**　用师生小程序账号上报，受理测试员建单，记下回执里的工单号。退出后用派单测试员登录。以下确认动作会写入开发库并通知相关人员，试用时请保留已有工单。
3. **派单**　在待派单中选中测试工单，点「安排整改」，选整改员、未来的北京时间和优先级，核对后确认。回查工单、负责人和截止时间。整改员应在小程序看到同一单。
4. **转派**　在整改中的测试工单点「转派工单」，选其他整改员并填写交接原因。核对原期限与优先级后确认。旧负责人失去由原指派获得的工单和照片访问权，独立管理权限仍按辖区判断。核对步骤见 [21 工单联调](../docs/21-工单派单与转派联调.md)。
5. **冲突与超时**　其他人已修改时重读工单。网络超时时保留输入并重试，刷新后先按工单号查最新处理记录。派单账号只读复查结果，提交结论使用独立复查账号。

### 受理测试员

账号为 `campus-intake`。在开通账号的 Windows 用户下执行以下命令，再到[本机管理页](http://127.0.0.1:8080/admin/index.html)登录。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1 -Intake
```

1. **只读查看**　默认打开「待受理」。点选一条上报，核对地点、说明和现场照片。点照片放大，按 Esc、点遮罩或关闭按钮返回。查看其他状态时可输入上报编号跨状态查询。
2. **测试前准备**　用小程序师生账号在授权区域提交两条同点位、同类别的测试上报，记下各自编号。以下确认操作会写入实际数据库并通知上报人，请用独立测试记录。
3. **创建和关联**　对第一条选「受理建单」，核对后确认。记下工单号。打开第二条，在候选工单中对照原说明、时间及状态，选中同一工单并填写关联原因。确认后按上报编号查回两条记录，应指向同一工单。小程序可在本人上报查看受理进度。
4. **驳回**　对另一条需要补充信息的测试记录填写具体原因。确认前可返回修改。驳回原因向上报人展示。关联原因仅供管理端核查。
5. **并发**　对方已受理、撤回或修改目标工单时，重新读取上报，核对最新结果。网络超时保留页面和原输入重试。刷新后先按编号确认结果。此角色不能派单或修改人员授权。

### 标准与路线测试员

使用 `campus-standards` 登录。以下命令在当前 Windows 用户下复制该账号的密码。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1 -Standards
```

1. **只读核对**　在「检查标准」选模板，查看检查项编号、分类、标准及异常照片要求。「巡检路线」按顺序显示位置与所用的检查标准版本。存在多个版本时可选择查看版本及对比基准，核对增减、顺序、内容和版本变化。历史版本只读。
2. **创建独立测试模板**　选择区域及名称，核对后先保存空模板。选择「编写首版」，填写检查项唯一编号、名称、分类、检查标准和 1 至 6 张异常照片要求。核对后确认发布。修改已有标准时从最新版进入，保留同一检查项的编号以便对照。编辑中的内容未自动存为在线草稿。
3. **创建测试路线**　选定区域，逐站选择区域内已启用的点位和已发布的标准版本。可上移、下移或移除站点。同一路线不能重复选点。核对后发布。新标准不会自动替换路线上的旧标准，更换前请核查版本与排序。
4. **排班核对**　退出后用排班测试员选择相同计划区域，在新建计划里选择新版路线。旧计划继续使用原先的顺序和标准。停用路线后不能再用它新建计划，已有草稿仍可发布，已经启用的计划不会自动暂停。停用没有恢复入口，仅对专门的测试路线操作。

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

**新建档案与绑定**　使用「新建档案」填写姓名、学号或工号、所属区域、初始岗位和建档原因。编号区分大小写，保留前导零，最长 64 位，以英文字母或数字开头，也可包含点、短横线和下划线。初始岗位可多选师生、巡检员、整改员。所有初始岗位须共用一个校区或楼栋。选择校区会覆盖其下级区域，按实际所需范围选择。

点「核对档案」后可返回修改。「确认建档」会写入当前环境，并按新档案编号定位到待绑定记录。编号不可用时不会覆盖已有档案。超时可保持原内容重试。建档不会分配密码或 Web 登录。本人在小程序通过微信登录，选择相同的校区或楼栋并输入相同编号，审核人员核验证件并通过后，本人重新登录。需要管理多个区域时，绑定后再调整授权。隔离库自动验证建档与审批，日常检查可在提交前取消。

1. 在「人员档案」输入姓名或内部档案编号。辖区外的授权不会展示，人员编号仅显示末四位。管理员、本人、Web 账号、跨辖区和停用档案无编辑按钮。
2. 对普通档案点「调整授权」。逐行选岗位与辖区，填原因后点「预览变更」。核对新增、移除和需要先移交的班次、启用计划、工单。点「取消」不写入。**确认保存会修改本机实际授权**，小程序下次请求按新范围校验。独立学号账号只能调整原登录岗位的辖区。
3. 「绑定审核」只列待处理的微信申请。核对校园证件、候选档案和所属区域后填写意见。未匹配时只能驳回。通过后申请人重新微信登录。请勿为了试用而审核真实申请，隔离回归自动创建样例。
4. 「停用账号」需要独立授权。填写原因后点「检查停用影响」。核对所有失效的岗位与辖区，按编号先移交或处理未完成班次、暂停有效计划、处理待整改或复查工单。对范围外的遗留工作联系上级管理员核对。预览可直接取消。
5. **确认停用会结束该人员当前登录，页面没有恢复入口。** 仅对已经核实离岗的人员勾选姓名和档案编号，再点「确认停用」。确认时会重新检查权限、档案版本和待办。保留原档案、历史岗位和业务记录。停用后的学号和微信无法登录。实际停用验收使用隔离库即可。

### 跨区移交

1. 接收人登录「人员与授权 → 移交记录」，将页面上的**接收人编号**和目标**楼栋编号**提供给发起人。演示接收账号为 campus-receiver，密码可由本机用户运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1 -Receiver` 复制。可用独立浏览器配置或无痕窗口让两个账号同时登录。
2. 原辖区人员管理员打开一份已审核、全部普通岗位在同一栋楼的档案。点「跨区移交」，输入两个编号和原因，核对接收人、楼栋及保留的岗位。清理未完成班次、有效计划和待整改或待复查工单后再发起。预览可取消，接收前不会改变岗位与辖区。
3. 在「移交记录」查看待接收申请。发起人可撤回，接收人可拒绝或接收，均须填写意见。双方都能查看原因与意见，避免填写证件号等隐私。自发起起 7 天内有效，人员版本变化后原申请失效。逾期或档案变更后需重新发起。
4. 接收成功后原岗位全部切换到新楼栋，人员编号、绑定和历史工作保留。小程序刷新后核对新权限，原辖区管理员只在仍有相应授权时可打开档案。**实际接收会更改授权**，日常回归使用隔离库。

**本机演示初始化**　已有独立的 campus-people 后，仅首次经授权执行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-receiver.ps1 -BuildingId 3`。示例 3 是演示库 B 栋编号。脚本应用 [27 号移交表与授权](../sql/27_people_transfer.sql)，给原人员角色增加移交菜单，并创建只有指定楼栋人员查询和移交权限的独立账号。凭据保存在本机 CampusGuard 目录的 web-receiver.xml，已开通时跳过。其他环境按实际辖区分别配置两个管理员。

### 排班测试员

本机演示库已开通时，账号为 `campus-planner`。使用下面的命令复制该账号的密码。不带参数时仍复制原只读账号的密码。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1 -Planner
```

1. 登录后点击「巡检计划 → 新建计划」。选择计划区域和该区域的巡检员。已有启用路线时选择路线和当前版本。没有路线时可直接添加点位、选模板、调整顺序。点位与模板须在计划区域及其下级范围内。
2. **本机 C14 示例**　选择 C14 宿舍，指定有该区域巡检岗位的本人账号，输入容易识别的班次名称。单次选开始日期和时间，选择已有点位和检查模板。点「保存草稿」后只生成计划。刷新页面仍可在列表找到。发布前注意这一步之后的操作将写入实际开发库。
   选择已保存的草稿，点「编辑草稿」修改负责人、时间、执行日或站点。计划区域固定，切换区域需新建计划。原路线即使已换版仍按原版本回填，也可主动选择启用中的新版。「保存修改」沿用计划编号，保存后需重新核对发布。
3. 核对负责人、跨日提示、站点顺序和模板版本。每周计划可分段发布，单次含首尾最多 31 天。点「核对发布」检查匹配日期和其他计划中的重叠班次。点「确认发布」后按回执里的任务编号查看具体班次。补发时已存在的任务沿用原编号，已取消的班次不会恢复。
4. 微信开发者工具用 pages/home/index 和 mode=live，切换到对应巡检员，选择班次开始日并下拉刷新。按任务编号、时间和站点顺序核对。排班发布不触发微信订阅消息。结束时刻早于开始时刻时，按次日结束。
5. 暂停计划保留已有班次。选中已暂停计划，点「恢复计划」，写明原因并确认。系统重新校验负责人和路线，恢复有效期内今天及后续的调度，过期计划只能手动补发。暂停和取消也须填原因。取消单班要求未实查且仍待执行或进行中，取消后无法重开。
6. 超时后保留页面和原输入，再点原按钮会复用同一请求号。刷新或退出会丢失内存中的请求号，此时先核对已保存的计划和班次。冲突后刷新重读版本。

## 首次搭建

先按[服务端说明](../server/README.md)准备校园开发库、微信身份、Redis、MySQL 维护连接和 Java。以下步骤面向本机 Windows 开发。建议使用 Node 22.16+ 或 24、JDK 17、Maven。前端构建产物位于 dist，打包时复制到 JAR 的 static/admin。后端单独编译仍可使用移动 API。

```powershell
npm.cmd ci --prefix admin-web
npm.cmd run build --prefix admin-web
mvn.cmd -B -ntp -f server/pom.xml clean package
```

- **只在首次开通时执行。** 先核对本人授权、实际姓名、账号编号、微信绑定与 admin 辖区。请勿按示例姓名、序号开通。使用本机已有的 mysql login-path campus-admin。下面命令仅适用于空的若依权限表，账号编号须替换为已核实的内部编号。
- 脚本检查指定账号已审核、已绑定微信、未映射且具有管理辖区。若尚未安装五张若依权限表，自动执行 [21 号脚本](../sql/21_web_access.sql)。本机凭据加密保存在当前 Windows 用户的 `%LOCALAPPDATA%\CampusGuard\web-reader.xml`。已有凭据或若依用户时拒绝覆盖。数据库事务提交失败时先核实库中映射和凭据文件，再由维护人员处理。
- 已有若依系统由维护人员核对表结构和同库授权，显式设置 ci_account.sys_user_id，按需授予有效角色 campus:task:read、campus:people:read、campus:point:read、campus:standard:read、campus:report:read 或 campus:order:read 作为登录入口。禁止导入默认用户和密码。服务运行账号只需对五表读取。

```powershell
$account = Read-Host 'Verified internal campus account ID'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-local.ps1 -AccountId $account -Username campus-reader
```

审计复用现有只读查询权限。经授权执行一次 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-audit.ps1`，凭据本机加密保存在 web-audit.xml。仅增加独立的 campus:audit:read 菜单和账号。

统计使用现有业务表。经授权执行一次 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-statistics.ps1`，本机加密保存 web-statistics.xml。新账号有统计查询和汇总导出两项权限。已有独立统计账号的本机演示库经确认后可用 [28 号脚本](../sql/28_statistics_export_demo.sql) 单独开通汇总导出。已开通时跳过，无需新增业务表或数据库写权限。

工单处置使用已有上报、工单、事件及通知权限。开通派单模块后，经授权执行一次 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-resolution.ps1`，凭据加密保存在同目录下的 web-resolution.xml。角色复用工单查询和证据查看菜单，独立开通合并与作废，不授予派单及复查权限。

复查模块复用移动端 [13 号授权](../sql/13_round_grants.sql) 以及派单模块的查询和证据菜单。演示库已开通派单模块后，经授权执行一次 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-review.ps1`，在同目录下加密保存 web-review.xml。仅新建复查角色并关联所需菜单，不改变原派单角色。

工单模块复用已有业务表和移动端派单写权限。完成 W1 后经确认可运行一次 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-dispatch.ps1` 开通独立派单测试员，凭据保存为 web-dispatch.xml。该账号不会获得人员目录、上报受理或排班权限。

受理模块复用上报、工单、附件、事件和通知表。新演示库完成 W1 并确认开通后一次性运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-intake.ps1`，凭据加密保存在同一目录下的 web-intake.xml。需要已有移动端上报受理权限所对应的数据库授权，无需新表。

标准与路线模块复用已有表。新演示库在 W1 后经确认执行一次 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-standards.ps1`，在同目录加密存放 web-standards.xml。无需另加数据库授权脚本。

点位模块使用原业务表。在新演示库完成 W1 后，按开通授权执行一次 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-catalog.ps1`，自动应用 [23 号授权](../sql/23_catalog_grants.sql) 并建立独立账号。凭据同目录存为 web-catalog.xml。须配置原有的点位签名密钥，浏览器仅接收服务端签发的标签内容。

人员建档、停用与岗位调整使用原业务表。新演示库在 W1 之后经授权执行一次 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-people.ps1`，自动应用 [22 号数据库授权](../sql/22_people_grants.sql) 并创建独立账号，凭据同目录存为 web-people.xml。新建人员测试员包含建档和停用权限。已有本机演示角色经授权可执行 [26 号脚本](../sql/26_people_create_demo.sql) 增加普通人员建档菜单。已有单用户演示角色经确认可执行一次 [25 号脚本](../sql/25_people_disable_demo.sql) 增加此菜单，仅适用于 campus-people 独占 campus_people 角色的本机演示库。已开通的环境跳过此步。其他环境按[权限表](../docs/30-Web管理端架构接口与验收.md)分配菜单，禁止照搬演示账号。

W2 不新增业务表。已有排班账号的本机开发库升级时，由数据库管理员执行一次 [24 号授权](../sql/24_plan_edit_grants.sql)，允许服务更新计划内容和替换草稿点位。无需重建账号。新库的排班初始化脚本会自动应用该授权。新的本机演示库如需专用排班账号，先完成 W1 只读登录，再经维护人员确认执行以下命令一次。脚本只适用于名为「演示校区」的本机开发库，创建独立校园测试档案、若依账号、角色及菜单记录。不会更改原账号，也不绑定微信或设置学号密码。已有排班权限配置时请核对当前角色，避免重复导入。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-planner.ps1
```

| 后台权限 | 允许操作 |
|---|---|
| campus:statistics:read | 读取辖区概览及明细摘要 |
| campus:statistics:export | 下载 Excel 汇总，另需统计查询权限 |
| campus:order:read | 读取辖区工单、来源、整改和事件，为以下六项的前置权限 |
| campus:order:evidence | 读取当前工单关联的现场和整改照片 |
| campus:order:assign | 查询待派工单的可用整改员并首次派单 |
| campus:order:transfer | 查询整改中工单的可用整改员并转派，须填写原因 |
| campus:order:review | 查看原始材料并复查最新整改，另需工单证据权限，禁止参与者自审 |
| campus:order:merge | 查询合并候选并把待派单并入同点位的同类未结工单 |
| campus:order:void | 单独作废待派工单，保留其原有上报 |
| campus:report:read | 读取辖区上报和处理结果，为以下两项的前置权限 |
| campus:report:evidence | 查看绑定在该上报的现场照片 |
| campus:report:decide | 比对同点位同类候选、受理建单、关联或驳回 |
| campus:standard:read | 查看模板、标准版本、路线及点位。以下三项要求此权限 |
| campus:standard:publish | 创建检查模板并发布检查项版本 |
| campus:route:publish | 创建启用路线或发布新版本 |
| campus:route:retire | 填写原因并停用路线 |
| campus:point:read | 读取辖区区域树、点位及停用影响，为以下四项的前置权限 |
| campus:area:edit | 新增楼栋与楼层、修改区域名 |
| campus:point:edit | 修改名称、标定和启停。新建点位同时需要打印权限 |
| campus:point:print | 取得当前有效标签并打印 |
| campus:point:reissue | 换发标签，同时需要打印权限 |
| campus:people:read | 读取辖区人员、脱敏编号与本辖区岗位 |
| campus:binding:review | 核验普通微信申请，另需人员查询权限 |
| campus:people:create | 新建待绑定普通人员档案及同一组织内的初始岗位，另需人员查询权限 |
| campus:people:transfer | 在本人辖区发起、接收、拒绝或撤回楼栋间人员移交，另需人员查询权限 |
| campus:people:disable | 核查停用影响并停用普通人员账号，另需人员查询权限 |
| campus:people:grant | 预览并保存普通人员的岗位与辖区，另需人员查询权限 |
| campus:task:read | 读取辖区班次与点位，排班模块前置权限 |
| campus:plan:read | 查询计划、路线版本、可选巡检员、模板、点位和重叠候选 |
| campus:plan:create | 新建和修改草稿，另需计划查询权限 |
| campus:plan:publish | 发布、补发和恢复计划，另需计划查询权限 |
| campus:plan:pause | 暂停已启用计划，另需计划查询权限 |
| campus:task:cancel | 取消辖区内符合条件的班次 |

确认 8080 空闲后按[本机启动说明](../server/README.md)启动。修改 Vue 时可另开终端运行 `npm.cmd run dev --prefix admin-web`，按终端的 /admin/ 地址访问。只在 127.0.0.1 调试。Vite 仅代理 /api/admin/。正式部署前需另做 HTTPS 和访问控制评审，当前不支持局域网或公网管理登录。

## 登录与查询约定

[管理端 OpenAPI 1.17.0](../docs/admin-openapi.json) 共 74 项，引用[移动端契约](../docs/openapi.json)中的班次与区域结构。统一前缀 /api/admin/v1。失败响应的 X-Trace-Id 可在浏览器网络面板查看，控制台按 HTTP 状态与编号输出，参见[异常排查](../server/README.md#请求追踪与异常排查)。所有 ID 在响应中按字符串传递。

1. GET /csrf，保留同源 Cookie，将 token 作为 X-CSRF-TOKEN 请求头。POST /sessions 使用表单 username、password。凭据错误、未映射、无权限统一返回 401。同名失败 5 次后 10 分钟窗口内返回 429。成功返回 204，并更新会话标识。
2. GET /me 返回显示名、管理辖区和功能权限。GET /areas 分页读取可选区域。GET /tasks 使用 from、to，含首尾不超过 31 个日历日，支持 page、size、areaId、status、overdue。按北京时间开始日归属。查询区域精确匹配班次所属区域，跨楼班次可选全部授权区域查找。GET /tasks/{id} 仅返回当前可见点位。切换条件丢弃旧响应。
3. 退出前重新 GET /csrf，再 POST /sessions/logout。空闲超时 30 分钟，服务重启后重登。每次业务请求重查用户、角色、菜单、校园映射及辖区。权限撤销后的请求清除旧视图。即使是若依超级管理员，也必须显式映射并拥有功能授权与校园辖区。
4. 管理会话保存在服务器内存，限本机。Web 登录不替换移动令牌。排班操作沿用原请求日志、版本和任务事件。操作记录使用 GET /audit。暂未提供多浏览器接管或找回管理密码。已有 QA 批次保持不变。

## 回归

先完成以上构建，安装[契约检查依赖](../docs/20-巡检计划联调与验收.md)及 Chrome。使用临时 MySQL、Redis、模拟微信和真实浏览器，独立于常驻库。

```powershell
npm.cmd install --prefix .vendor/browser playwright-core@1.66.1
node tools/verify-mysql.cjs --campus --contract --web --web-browser
```

覆盖登录前拒绝、CSRF、错误凭据、登录限流、会话轮换、撤权、跨区列表和详情、跨岗隐藏、手机会话共存、点位交接、翻周和空态、筛选、刷新及退出。[排班用例](../tools/verify-planning.cjs)另测草稿编辑、路线换版、失败回滚、重复请求、跨端任务核对、暂停、恢复和取消。浏览器验证跨日发布、点位自选、回执回跳及补发。[人员回归](../tools/verify-people.cjs)覆盖建档、重复编号、脱敏、候选版本、审核后重登、撤权、进行中工作、停用后的微信及学号登录、预览后新增待办与幂等回执。[审计回归](../tools/verify-audit.cjs)核对十类对象、范围隔离、脱敏、分页和撤权，截图位于 .vendor/web-audit-宽度.png。[统计回归](../tools/verify-statistics.cjs)逐项核对与移动端相同的时点、明细、越权、空数据和分页，另用 [PowerShell 校验工作簿](../tools/read-statistics-xlsx.ps1) 中的数值和统计时点。浏览器截图位于 .vendor/web-statistics-宽度.png。[处置回归](../tools/verify-resolution.cjs)验证候选范围、重复请求、附件归属和作废后的上报进度。截图位于 .vendor/web-resolution-宽度.png。[复查回归](../tools/verify-review.cjs)覆盖退回、跨轮自审、并发复查和结果回查，截图位于 .vendor/web-round-场景-宽度.png。[工单回归](../tools/verify-dispatch.cjs)验证工单范围、重复派单、转派前后材料权限和原期限，浏览器截图保存在 .vendor/web-dispatch-场景-宽度.png。[上报回归](../tools/verify-intake.cjs)覆盖跨区访问、附件错配、撤权、重复受理、关联冲突和移动端回查，浏览器截图位于 .vendor/web-intake-宽度.png。[标准路线回归](../tools/verify-standards.cjs)验证发布、撤权、重复请求及跨版任务快照。[点位回归](../tools/verify-catalog.cjs)另测跨区、重复请求、二维码与小程序可见性。标签样张保存在 .vendor/catalog-label.pdf。截图保存在 .vendor/web-catalog-宽度.png、.vendor/web-live-宽度.png、.vendor/web-people-宽度.png、.vendor/plan-*.png 和[标准与路线截图](../docs/29-Web管理端视觉与动效规范.md#标准与路线实装)，仅使用隔离样例。

## 已引入依赖

构建版本以 [package-lock.json](package-lock.json) 为准。Vue 3.5.48、Element Plus 2.14.10、Element Plus Icons Vue 2.3.2、Vite 7.3.8、Vue 插件 6.1.2、vue-tsc 3.4.5 为 MIT。TypeScript 5.9.3 为 Apache-2.0。qrcode 1.5.4 及 @types/qrcode 1.5.6 为 MIT，按需加载，不向第三方上传标签内容。bcryptjs 3.0.3 为 BSD-3-Clause，仅用于本机开通和隔离测试。若依五表结构及 SecurityUtils 的来源与许可见[服务端说明](../server/README.md)。
