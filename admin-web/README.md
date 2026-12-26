# CampusGuard 管理端 · W1

本机入口为 [巡检班次](http://127.0.0.1:8080/admin/index.html)。从仓库根目录运行以下命令。使用后台账号登录，微信和学号会话独立。当前可按开始周、班次所属区域和状态查询，浏览每页 10 个班次。点选班次可看辖区实查、每站负责人、异常标记、调度说明和检查标准。当前只读。创建与发布计划归入 W2。

## 已开通的本机账号

已由维护人员开通本机测试账号时，在同一 Windows 用户下执行以下命令。终端会显示用户名，随机密码复制到剪贴板，请直接粘贴到登录页。剪贴板可能有历史记录，使用结束后自行清除。登录成功后刷新页面仍可查看班次，退出将结束本浏览器会话。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/copy-web-password.ps1
```

## 首次搭建

先按[服务端说明](../server/README.md)准备校园开发库、微信身份、Redis、MySQL 维护连接和 Java。以下步骤面向本机 Windows 开发。建议使用 Node 22.16+ 或 24、JDK 17、Maven。前端构建产物位于 dist，打包时复制到 JAR 的 static/admin。后端单独编译仍可使用移动 API。

```powershell
npm.cmd ci --prefix admin-web
npm.cmd run build --prefix admin-web
mvn.cmd -B -ntp -f server/pom.xml clean package
```

- **只在首次开通时执行。** 先核对本人授权、实际姓名、账号编号、微信绑定与 admin 辖区。请勿按示例姓名、序号开通。使用本机已有的 mysql login-path campus-admin。下面命令仅适用于空的若依权限表，账号编号须替换为已核实的内部编号。
- 脚本检查指定账号已审核、已绑定微信、未映射且具有管理辖区。若尚未安装五张若依权限表，自动执行 [21 号脚本](../sql/21_web_access.sql)。本机凭据加密保存在当前 Windows 用户的 `%LOCALAPPDATA%\CampusGuard\web-reader.xml`。已有凭据或若依用户时拒绝覆盖。数据库事务提交失败时先核实库中映射和凭据文件，再由维护人员处理。
- 已有若依系统由维护人员核对表结构和同库授权，显式设置 ci_account.sys_user_id，授予有效角色对应的 campus:task:read。禁止导入默认用户和密码。服务运行账号只需对五表读取。

```powershell
$account = Read-Host 'Verified internal campus account ID'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/init-web-local.ps1 -AccountId $account -Username campus-reader
```

确认 8080 空闲后按[本机启动说明](../server/README.md)启动。修改 Vue 时可另开终端运行 `npm.cmd run dev --prefix admin-web`，按终端的 /admin/ 地址访问。只在 127.0.0.1 调试。Vite 仅代理 /api/admin/。正式部署前需另做 HTTPS 和访问控制评审，当前不支持局域网或公网管理登录。

## 登录与查询约定

[管理端 OpenAPI 1.0.0](../docs/admin-openapi.json) 共 7 项，引用[移动端契约](../docs/openapi.json)中的班次与区域结构。统一前缀 /api/admin/v1。所有 ID 在响应中按字符串传递。

1. GET /csrf，保留同源 Cookie，将 token 作为 X-CSRF-TOKEN 请求头。POST /sessions 使用表单 username、password。凭据错误、未映射、无权限统一返回 401。同名失败 5 次后 10 分钟窗口内返回 429。成功返回 204，并更新会话标识。
2. GET /me 返回显示名、管理辖区和功能权限。GET /areas 分页读取可选区域。GET /tasks 使用 from、to，含首尾不超过 31 个日历日，支持 page、size、areaId、status、overdue。按北京时间开始日归属。查询区域精确匹配班次所属区域，跨楼班次可选全部授权区域查找。GET /tasks/{id} 仅返回当前可见点位。切换条件丢弃旧响应。
3. 退出前重新 GET /csrf，再 POST /sessions/logout。空闲超时 30 分钟，服务重启后重登。每次业务请求重查用户、角色、菜单、校园映射及辖区。权限撤销后的请求清除旧视图。即使是若依超级管理员，也必须显式映射并拥有功能授权与校园辖区。
4. 管理会话保存在服务器内存，限本机。Web 登录不替换移动令牌。W1 暂无多浏览器接管、找回管理密码、操作审计或写接口。已有 QA 批次保持不变。

## 回归

先完成以上构建，安装[契约检查依赖](../docs/20-巡检计划联调与验收.md)及 Chrome。使用临时 MySQL、Redis、模拟微信和真实浏览器，独立于常驻库。

```powershell
npm.cmd install --prefix .vendor/browser playwright-core@1.66.1
node tools/verify-mysql.cjs --campus --contract --web --web-browser
```

覆盖登录前拒绝、CSRF、错误凭据、登录限流、会话轮换、撤权、跨区列表和详情、跨岗隐藏、手机会话共存、点位交接、翻周和空态、筛选、刷新及退出。截图保存在 .vendor/web-live-宽度.png，仅使用隔离样例。

## 已引入依赖

构建版本以 [package-lock.json](package-lock.json) 为准。Vue 3.5.48、Element Plus 2.14.10、Element Plus Icons Vue 2.3.2、Vite 7.3.8、Vue 插件 6.1.2、vue-tsc 3.4.5 为 MIT。TypeScript 5.9.3 为 Apache-2.0。bcryptjs 3.0.3 为 BSD-3-Clause，仅用于本机开通和隔离测试。若依五表结构及 SecurityUtils 的来源与许可见[服务端说明](../server/README.md)。
