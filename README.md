# CampusGuard · 校园安全巡检系统

软件工程毕业设计《基于小程序的校园安全巡检系统设计与实现》。微信小程序支持扫码巡检、师生上报、工单派发、整改和复查。默认入口使用本地演示数据，早期文档中的 CampusInspect 是项目原名。

![校安巡检四屏预览](design/校安巡检四屏.png)

[项目交接与接手步骤](HANDOFF.md) · [项目规划](docs/01-项目规划.md) · [验收步骤](docs/03-小程序验收.md)

## 开发入口

[巡检计划联调、Apifox 示例与验收步骤](docs/20-巡检计划联调与验收.md)

[启动 CampusGuard 后端与 M1 联调](server/README.md) · 默认小程序仍为本地演示，启动参数 `mode=live` 进入身份绑定、任务、扫码、拍照、提交与记录回查联调。启动页为 `pages/home/index`，需启动后端并配置微信登录。未提交的草稿按账号保存在本机，联网核对任务权限后恢复。提交后重新展开点位可查看结果和照片。巡检员可以登记无法进入，辖区管理员可以在小程序里安排补巡和交接。师生可随手拍、查看本人进度或撤回，管理员可核对候选并受理、关联或驳回。派单、整改和复查目前只在演示模式可操作。

[协作与提交规则](AGENTS.md) · [交接与开工准备](HANDOFF.md) · [界面基准与设计参考](docs/19-设计系统规范.md)

[11 总体架构设计](docs/11-总体架构设计.md) · [12 完整功能清单](docs/12-完整功能清单.md) · [13 组织与权限模型](docs/13-组织与权限模型.md) · [14 核心业务状态机](docs/14-核心业务状态机.md) · [15 数据库架构定稿](docs/15-数据库架构定稿.md) · [16 第三方项目调研](docs/16-第三方项目调研.md) · [17 基础设施设计](docs/17-基础设施设计.md) · [18 开发路线与里程碑](docs/18-开发路线与里程碑.md) · [19 设计系统规范](docs/19-设计系统规范.md)

首轮联调使用 [业务契约 v2.4.0](docs/openapi.json)（格式为 OpenAPI 3.0.3）。[请求样例](docs/09-关键业务时序与接口.md) · [M1 验收](docs/18-开发路线与里程碑.md)

## 设计评审

1. [需求、权限矩阵与业务流程](docs/05-需求与业务设计.md)
2. [技术选型、实体关系与接口草案](docs/06-技术与数据库设计.md)
3. [23 项验收用例与统计口径](docs/07-需求验收清单.md)
4. [小程序页面、角色导航与交互细节](docs/08-小程序页面与交互设计.md)
5. [关键业务时序与联调约定](docs/09-关键业务时序与接口.md) · [OpenAPI 3.0.3 接口文件](docs/openapi.json)
6. [数据库实施、统计对账与若依选型验证](docs/10-数据库实施与若依选型验证.md)

05–09 描述目标系统。小程序已对接部分 CampusGuard 接口，具体范围见[项目交接](HANDOFF.md)。

## 数据库验证

项目根目录运行 `node tools/verify-mysql.cjs`，需要 PATH 中可用的 MySQL 8.0 服务端与客户端。脚本使用本机回环地址和临时数据目录。若依启动验证使用额外的 `--boot` 参数，准备步骤见第 10 份文档。

[建表](sql/01_schema.sql) · [测试数据](sql/02_demo.sql) · [统计样例](sql/03_metrics.sql)

## 本地演示

下载仓库后在浏览器打开 [交互预览](design/玻璃导航预览.html)。[四屏截图](design/校安巡检四屏.png) · [验收说明](docs/03-小程序验收.md) · [点位二维码](docs/点位二维码.html)

首次进入选择巡检员可从零巡检，也可用「载入示例工单」直接体验派单、整改和复查。首页右上角的姓氏按钮可切换演示身份。在「我的」中重置本地演示。

微信开发者工具导入 miniprogram 目录。预设游客 AppID，真机调试需要自己的测试 AppID。本地演示中的微信端照片暂用临时文件，重启可能失效。演示数据保存在本机，浏览器与微信端各自独立。真实微信登录待验证，Web 管理端页面尚未开发。

## 开发与测试

使用 Node.js 22。修改页面后运行 `node tools/build-preview.cjs` 重新生成离线预览，仅用于当前页面使用的 WXML 子集。浏览器验收使用本机 Chrome 和 `npm install --prefix .vendor/browser playwright-core`，运行 `node tools/workflow.cjs`。

运行 `node tools/check-route.cjs` 可在 Chrome 中复测联调入口的路线与检查表。脚本使用模拟班次和微信接口，检查 320、375、430 CSS 像素下的实际内容宽度、横向溢出和表单操作。微信真机上的相机、键盘及安全区需单独验收。

在项目根目录运行 `node --test tests/inspection.test.js tests/live-checks.test.js`。组件库已预留，需恢复依赖时在 miniprogram 内运行 `npm ci`。

工程参考 [TDesign Starter](https://github.com/TDesignOteam/tdesign-miniprogram-starter/tree/80142f36468c0499a8d0f69b1e7f0c8c695b8662)，原样保留 utils/util.js 用于时间格式化，见 [MIT 许可](docs/TDesign-Starter-LICENSE)。业务页面与本地数据逻辑独立实现。原始模板和独立编译工具保存在本地 .vendor 目录，不参与小程序打包。
