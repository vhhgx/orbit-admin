# 揽星 0.6.0 版本与升级手册

本次交付一套累计版本。主程序、揽星前端和开发者包同为 0.6.0，可选服务分析组件为 1.0.0。历史规划的 0.2、0.3、0.4、0.5、0.6 表示功能批次和数据库兼容起点，未分别发布五个二进制版本。

## 版本记录

| 阶段 | 数据库边界 | 主要变化 |
| --- | --- | --- |
| 0.1 基线 | 010 | 原有系统、任务和客户表，未删除客户名称唯一 |
| 0.2 首次交付 | 011 | 工作台、收件箱、列表纠错、空白初始化、表单和菜单发布检查 |
| 0.3 模块复用 | 012 至 014 | 交付向导、模块清单、生成器、个人视图、权限解释与企业空间 |
| 0.4 业务协作 | 015 至 017 | 客户负责人和修订号、附件、批量与任务、配置迁移、转交、报修 |
| 0.5 升级与企业接入 | 018 | 登录状态、外部身份、离职交接、移动待办、字段权限、升级与试点 |
| 0.6 独立交付 | 019 至 020 | 计量对账、消息投递、工作负载、离线安装、诊断、验收及授权 |

## 适配范围

| 项目 | 已实现的范围 | 使用说明 |
| --- | --- | --- |
| Node.js | `^22.20.0 \|\| >=24.12.0` | 本地开发使用 24.24.0。离线包自带构建时的运行时 |
| 前端 | Vue 3.5.42、TypeScript、Tailwind CSS，保留官方 3.9.2 API | 新功能集中于 `web/`。旧客户端源码由完整工作区保留 |
| 数据库 | SQLite、MySQL 8.0.13 及以上的 8.0 系列 | 跨库复制需原始迁移记录连续，且业务表均已注册 |
| 缓存与文件 | 内存或 Redis，本地文件或 S3 兼容存储 | 实测 Redis 7、MinIO。托管企业使用 SQLite、内存和本地文件 |
| 离线 | Linux x86-64、glibc 单机 | 在断网、普通用户、只读程序目录的 Debian Bookworm 容器中验证。其他架构或系统需单独构建和复测 |
| 协议 | 模块 `format=1`、`orbit-admin-config/1`、`orbit-admin-archive/1` | 配置 JSON 用于跨环境部署，整库归档用于迁移恢复。只接收可信来源 |

## 升级前先停写

已有服务启动会自动执行前向迁移。先在独立目录解压新程序，核对连接配置，**暂不启动新服务**。先用当前程序或升级工具创建一致的备份。建议另有可恢复的数据库原生备份，连同旧服务、部署配置和密钥独立保存。备份明文包含业务数据、用户认证材料和可能的扩展源码，归档目录不得放在上传或公开静态目录下。

1. 主管理员在 **升级与恢复** 查看数据库迁移、模块注册、版本、归档盘可用空间和排队任务。企业管理员看到本企业的文件用量及限额，主机剩余空间由运营人员核对。处理未完成的导入导出、分片上传、审批和外部投递，暂停业务写入和调度。预演可以在窗口前进行，实际切换须取得停写后的最终快照。
2. 代码部署通过 `DB_CLIENT`、`DB_FILENAME` 或 `DB_HOST` 等指定数据库。核对 `PROFILE_PATH`、`FILE_STORAGE_DRIVER`、`S3_BUCKET`、`S3_PREFIX` 与 `RELEASE_ROOT`。针对远程数据库按部署要求配置 `DB_SSL_CA_FILE`，本机隔离 Compose 使用挂载的 `DB_SERVER_PUBLIC_KEY_FILE`。命令从项目根目录运行。
3. 生产环境切换时检查平台和企业实例。托管模式需另行备份各企业的库和文件。见[企业交接](TENANCY.md)。

## 备份、验证、恢复

界面可创建、下载、恢复演练和导出报告。命令行适合停服后执行。下列示例针对已正确配置的单项目，路径取自本次操作输出。所有候选目录和归档文件名需尚未存在。

```bash
npm run release -- check
npm run release -- backup /srv/backups
```

把上一步返回的 `directory` 设为 `ARCHIVE`。`check` 中的 `pending` 表示副本将执行的迁移。工具支持具有完整 001 至 010 基线及已知后续记录的安装。更早安装先在副本上按旧版说明补到 010。出现重名客户、未知迁移或未注册的定制数据表，先由业务与开发负责人核对。工具不会删除历史记录或代替业务决定冲突。

```bash
npm run release -- verify "$ARCHIVE"
npm run release -- drill "$ARCHIVE"
npm run release -- pack "$ARCHIVE" /srv/transfer/site.tar.gz
npm run release -- unpack /srv/transfer/site.tar.gz /srv/staging/verified
npm run release -- upgrade /srv/staging/verified /srv/staging/candidate
npm run release -- restore /srv/staging/verified /srv/staging/recovery
```

- `verify` 比较清单和完整文件摘要。`drill` 在临时目录恢复、执行已知迁移和核对，结束后清理。`pack` 返回外部 SHA-256，传输后需由接收方通过可信渠道比对，界面下载的压缩包可直接从 `unpack` 开始。
- `upgrade` 生成新版本候选副本，`restore` 生成保留原数据库版本的恢复副本。两者都移除未完成的登录握手、未使用邀请和临时支持授权。候选写入失败时清理临时目录，不改原库。
- 备份含 `manifest.json`、`workspace.sqlite`、`files/` 和可识别的 `project/` 定制。扩展目录包括 `src/extensions`、`web/src/extensions`、`docs/extensions`、`dist/extensions` 及页面注册表。用户定制的其他目录、业务迁移脚本、环境文件、外部密钥、反向代理、Redis 会话、外部身份源和平台管理的其他企业均需另行保留。
- MySQL 快照通过所需版本的迁移在本地建立可移植 SQLite 副本，分批按键复制并核对行数。支持的范围是本项目管理的结构。视图、存储过程、自定义触发器、额外索引、非注册表和自定义约束需要数据库原生迁移方案。大规模项目先评估备份时长与空间。单份归档清单上限 64 MiB，解包最多 50 万个文件级条目。
- 独立的 MySQL 和对象存储恢复可在验证后执行。先配置目标服务器、凭据和存储桶。数据库需已创建、为空且名称不同于当前库，存储前缀须独立且为空。恢复后检查 MySQL 表、权限和 S3 回读摘要。目标中断时保留现场，下一次使用新目标。

```bash
npm run release -- to-mysql "$ARCHIVE" ry_candidate
npm run release -- to-s3 "$ARCHIVE" candidate_files
```

## 上线与回退

1. 核对候选目录的 `verification.json`。检查 `pending` 为空，用户、角色授权、客户及其他已注册业务数据、附件与工作记录核对通过。关注 `menuChange`、`customChanges`。用户、角色、组织、业务及文件还要从应用侧抽查。原实例保留创建人，迁移将旧记录的负责人初始化为创建人。自定义文件只保存在候选 `project/`，需逐项合并后重新构建。
2. 在隔离端口启动候选实例。SQLite 设置 `DB_FILENAME` 为候选 `workspace.sqlite`，本地存储将 `PROFILE_PATH` 指向候选 `files`。MySQL 和 S3 分别改为新库名与新前缀。使用独立实例密钥并设 `REHEARSAL_MODE=true`。演练会显示环境提醒，使用内存会话，关闭通用调度、逾期扫描、Webhook、收款回调、外部登录、遥测和从库。数据库与文件仍可写，务必确认指向独立副本和独立文件目录。切流量前将开关恢复为 false，核对 Redis 和外部配置。
3. 验证运营和普通账号，检查部门及业务归属、附件、视图、导出、客户转交和一条维修工单。老版本识别的客户模块可能显示「升级至」，先在模块管理预检并确认，再导出新环境配置。新操作及手机号原文权限需单独核准，原角色不会自动扩权。
4. 确认验收后切流量，确认只有一套服务恢复写入、调度和外部通道。若候选异常，先停写并保留候选记录。没有新写入时切回旧程序和原目录，已有新写入时先完成数据核对与补录。011 开始的版本采用前向迁移，回退请使用原部署或与恢复副本同版本的程序。

## 打包与复测

在 Linux x86-64 glibc 构建机上先安装根目录与 `web` 的锁定依赖。离线打包需本机 Node 的许可文件，默认读取 Node 安装根目录的 `LICENSE`，可用 `NODE_LICENSE_FILE` 指向同版本文件。制作发行包需有 npm 网络或完整本地缓存，现场安装过程可断网。

```bash
npm run verify
npm --prefix web audit
npm run package:developer
npm run package:offline
npm run package:pro
npm run test:packages
npm run test:offline
(cd releases && sha256sum -c ./*.sha256)
```

`test:packages` 在临时目录核验开发者包与分析组件，执行文件改动检测、首次联启、构建、窄屏布局、授权与升级测试。`test:offline` 在断网的 Docker 容器中检查安装与升级。默认输出 `releases/`。已有同名包时会拒绝覆盖，可在命令末尾加 `-- /新的输出目录`。离线包可加 `--offline` 仅使用本地 npm 缓存。仅在刚完成同一源码全量构建后才使用 `--reuse-build`。离线包会检查后端构建文件是否都有对应源码。若提示旧版本遗留构建文件，请核对并将原 `dist` 备份至项目外，在干净目录重新构建。完整工作区提供可选组件源码，独立开发者包不含商业组件源文件。

| 发行物 | 包含内容 |
| --- | --- |
| `orbit-admin-developer-0.6.0.tar.gz` | Koa、揽星、迁移、测试、设备扩展、文档和制作工具。安装依赖后可独立开发和升级 |
| `orbit-admin-offline-0.6.0-linux-x64.tar.gz` | Node、生产依赖、编译产物、揽星页面、离线 CLI 和现场手册。详见[断网安装](OFFLINE.md) |
| `orbit-admin-pro-1.0.0.tar.gz` | 独立服务分析组件和安装说明。签发密钥、具体合同、客户授权另行管理，见[签发流程](INTEGRATIONS.md) |

压缩包附 `.sha256` 和包内 `FILES.json`。主程序包还含 `DEPENDENCIES.json` 与 `THIRD-PARTY-NOTICES.txt`。依赖清单的 `manual` 列出需人工核实的项目。`koa-compose@4.1.0` 缺少对应发行物中的独立附文，补充来源见[记录](../../scripts/distribution/notices/SOURCES.md)。

## 公开发布前的边界

- 保留上游 RuoYi 许可说明，开发者包不带官方前端实现、历史截图、用户上传、运行数据库或真实环境文件。开发演示中保留若依兼容数据、示例名称及引用，生产初始化不自动创建演示数据。
- 项目权利人仍需确定自研部分的许可、命名、示例素材使用范围和组件的分发条款。依赖清单和现有附文供审核使用。当前包用于内部交付验证，未对外发布。
- 外部开发者复现与贡献要求见[扩展开发指南](../extensions/DEVELOPMENT.md)。真实试点、签约、服务时效与自动扣款条件见[验收矩阵](ACCEPTANCE.md)。
