# 使用揽星生成器开发业务模块

适用主程序 0.6.x，模块清单 `format: 1`。项目自带两个业务样板。客户模块演示历史、附件、字段权限和转交。设备台账由单表模板生成，维修流程写在扩展目录。先运行下列测试可以从空注册表观察完整安装和再生成。

```bash
npm ci
npm --prefix web ci
npm run test:module
```

测试在临时工程中从真实生成接口创建 ZIP，安装 9 个文件，再装一次应为 0 个差异。校验服务端编译、前端生产构建、普通用户的数据范围和导出。最后修改手写区、模拟生成区冲突，再次核对主布局、路由、认证和通用表格没有变化。临时工程随测试结束清理。

## 1　从一张业务表开始

`scripts/equipment-example.ts` 展示了如何在隔离数据库创建台账、登录、导入、保存列配置、生成 ZIP。要得到同样的示例文件，先在可写目录选择一个不存在的目标文件。

```bash
npm run example:equipment -- /tmp/equipment-example.zip
npm run module -- /tmp/equipment-example.zip
```

随源码提供的设备模块已经注册，原样生成会保留维修规则。开发另一个模块时，在开发数据库准备一张业务表，例如下面的 MySQL 仪器台账。

```sql
CREATE TABLE biz_instrument (
  instrument_id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  instrument_name VARCHAR(100) NOT NULL,
  serial_no VARCHAR(64) NOT NULL,
  calibration_date DATE,
  status CHAR(1) NOT NULL,
  remark TEXT
);
```

1. 使用有生成权限的账户进入「代码生成」`/tool/gen`。选择导入表和揽星 `web` 目标，勾选 `biz_instrument`。旧模板仍可选择。
2. 编辑表配置，选择单表 CRUD，业务名称 `instrument`，功能名「仪器台账」。给每列设置显示名称。名称设为新增、编辑、列表和模糊查询，状态列关联 `sys_normal_disable`，日期按日期字段处理，备注选文本域。必填字段必须允许新增，主键由数据库生成。
3. 保存后先预览文件。选择 ZIP 输出，下载到本地。导入接口的目标参数是 `tplWebType=web`。发布菜单时只将注册清单内的组件发给揽星。官方专用入口选择官方目标。

**首版约束**　单个自增整数主键，业务字段 1 至 100 个。支持文本、整数、数字、日期、日期时间。查询可用 EQ、LIKE、NE、GT、GE、LT、LE。模块 ID 为小写字母开头的 2 至 32 位字母数字串。保留系统表、已有客户表和内部名称。精确金额、复合主键、主子表、独立唯一索引与特殊默认值请写明确的数据库迁移和领域代码。普通数字字段会用双精度建表。

## 2　审查安装范围

```bash
npm run module -- /tmp/biz_instrument.zip
npm run module -- /tmp/biz_instrument.zip --apply
npm run typecheck
npm run build
npm --prefix web run build
npx vitest run test/instrument.generated.test.ts
```

把示例路径改成实际下载路径。工具只读取 `src/extensions/<id>/module.json` 并按本地模板重建。单包最大 8 MiB，至多 20 个定义，每份定义最大 256 KiB。第一次命令只显示差异，`--apply` 才写入。预检后文件发生变化会中止。遇到同名表、未知文件或已改注册表，请先合并本地变更。不要直接解压外来的 ZIP 到代码目录。

| 文件 | 维护方式 |
| --- | --- |
| `src/extensions/<id>/module.json`、`definition.generated.ts` | 清单、字段与验证规则，生成区 |
| `web/src/extensions/<id>/resource.generated.ts` | 表单、列表和字典映射，生成区 |
| `test/<id>.generated.test.ts`、`docs/extensions/<id>.md` | 生成的基础测试和安装说明 |
| `src/extensions/<id>/index.ts` | 首次生成后保留，接入服务或流程规则 |
| `web/src/extensions/<id>/index.vue` | 首次生成后保留，自定义页面与业务按钮 |
| `src/extensions/index.ts`、`src/shared/extension-pages.ts` | 工具维护的服务和页面注册表。不要在此添加业务规则 |

表结构变更先在副本执行数据库迁移，重新同步和生成，使用 `npm run module -- 文件.zip --regenerate` 查看差异。确认后再加 `--apply`。工具会核对旧模板的生成内容，保留已有的两个手写入口，拒绝覆盖已被手动修改的生成文件。将新增的独立业务文件与生成文件一起加入版本管理。

## 3　启用、授权、验收

1. 重启后端与揽星前端，在「模块管理」中找到新的模块并安装预检。目标没有表时按定义建表，已有表会检查缺列与未知列。字典需有启用项。安装会补充 `dept_id`、`create_by_user_id`、`rh_revision` 元数据。已有行若无归属，仅具全部数据范围的角色能看见，回填前要由业务确认归属。
2. 确认启用。给两个测试角色分配业务目录、`business:instrument:list` 与 `query`，分别授予本部门或仅本人范围，只有一个角色可 `export`。核对列表、详情、直接访问与导出。再测试 `add`、`edit`、`remove` 和版本冲突。
3. 默认生成器提供标准增删改查与导出。客户样例另行实现回收站、字段权限、批量和时间线。高风险删除请按业务要求设计可恢复策略，并补充独立测试。
4. 在途工作清零后停用模块，检查旧链接和请求被拒绝，恢复后核对原记录。托管试点仅允许客户与设备，新增模块先在独立安装中验证。

## 4　从设备台账扩展出报修

以已集成的 `equipment` 为例。重新生成标准台账时，保留下列三处业务文件和手写入口。要从全新生成的台账复现报修，可在同版本项目中依次核对这些差异。

- [服务入口](../../src/extensions/equipment/index.ts) 在 `defineGeneratedModule(definition)` 返回的模块上登记 `report`、`dispatch`、`repair`、`accept`、`statistics`，绑定 `workflow` 和 `inFlight`。核心通过模块注册表加载路由及菜单。
- [维修规则](../../src/extensions/equipment/repairs.ts) 实现 `read`、`readBatch`、`validate` 和 `transition`。验证受理人能读取设备，派工时分离维修人和验收人，完工必须填写结果。流程按阶段读取实时角色、行版本和数据范围。
- [页面](../../web/src/extensions/equipment/index.vue) 复用生成的列表和编辑器，增加报修入口。具体操作与手机审批复用「我的待办」。`rh_work`、`rh_work_log`、`rh_repair` 和业务事件由 017 迁移提供。未装设备时这些公共结构不开放设备入口。

共享约定在 [BusinessModule](../../src/modules/atelier/module-types.ts)、[Workflow](../../src/modules/work/model.ts) 和[工作服务](../../src/modules/work/service.ts)。运行 `npm run test:work` 验证从报修到验收的界面，运行 `npx vitest run test/work.integration.test.ts` 核对重复提交、退回、跨角色查询与消息投递。

## 贡献与适配

提交一个可独立复现的改动。说明解决的业务任务、涉及的页面与权限、已有数据如何升级和恢复。扩展请附清单、迁移、两个不同范围的角色用例、关键界面操作和异常路径。优先在扩展目录增加规则。修改共享接口时，明确其他模块如何迁移，执行 `npm run verify` 和受影响的隔离数据库测试。

文档和截图使用虚构数据。提交前检查不含真实令牌、私钥、备份、客户资料和未经核准的素材。对新增依赖保留来源、锁定版本和许可证说明。发布与发行包边界见[版本手册](../product/RELEASE.md)。
