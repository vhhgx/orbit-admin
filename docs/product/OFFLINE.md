# 揽星离线安装与升级

适用环境为 Linux x86-64、glibc 和单机本地磁盘。程序自带构建时的 Node、SQLite 驱动、自研前端和生产依赖。建议用专用普通用户运行。默认只在 `127.0.0.1:8080` 监听，使用 SQLite、内存会话、进程内调度和本地文件。多实例、托管平台、集中登录和外部消息投递请使用源码部署。

## 核验安装介质

先从可信交付渠道核对外部 SHA-256。压缩包旁的摘要和包内文件清单用于发现传输损坏，来源可信度需另外确认。

```sh
sha256sum -c orbit-admin-offline-0.6.0-linux-x64.tar.gz.sha256
tar -xzf orbit-admin-offline-0.6.0-linux-x64.tar.gz
cd orbit-admin-offline-0.6.0-linux-x64
bin/node offline.mjs verify
```

程序目录可只读，勿在其中新增文件。实例目录必须位于包外且首次安装前不存在。预留程序、实例数据、备份和升级副本的空间。

## 安装、检查与启动

以下命令在 Bash 运行，初始密码要求 12 至 20 个字符，首尾无空格。密码不会写进启动文件。

```bash
read -rsp '管理员初始密码 ' INITIAL_ADMIN_PASSWORD
export INITIAL_ADMIN_PASSWORD
bin/node offline.mjs install ../site-a
unset INITIAL_ADMIN_PASSWORD
bin/node offline.mjs check ../site-a
bin/node offline.mjs start ../site-a
```

打开 `http://127.0.0.1:8080`，使用 `admin` 和刚输入的密码登录。先按项目交付向导配置，再按需启用客户或设备。启动器每次检查包内文件。服务活跃时会持有实例目录下的 `.running`。异常断电后须确认进程全部退出、目录和数据库无损再移除残留标记。正常停服用 Ctrl+C 或 SIGTERM。

实例包含 `workspace.sqlite`、`files`、`backups` 和 `instance.json`。配置权限为 600，目录为 700。登录密钥和独立数据监控账号 `monitor` 的密码随机生成。更改 `host`、`port`、`publicKey` 或 `component` 后重启，也可用 `HOST`、`PORT`、`SUPPORT_PUBLIC_KEY_FILE` 和 `SUPPORT_COMPONENT_PATH` 临时指定。外部访问应使用受控反向代理与 HTTPS。不要公开实例目录、密钥或备份。已签发的授权保存在项目库，签发私钥永远留在签发环境。

## 升级与回退

1. 在旧实例的「项目交付 → 升级与恢复」完成预检、备份、恢复演练，下载报告。在维护窗口暂停写入并停服。
2. 在旧版程序目录运行 `bin/node offline.mjs backup ../site-a`。输出 `directory` 指向最终备份。备份是含个人信息与附件的明文归档，使用受控存储保管。
3. 切换到解压并核验过的新版程序目录。将下例最后一个参数换成实际备份路径，支持目录和从控制台下载的 `.tar.gz`。
4. 核对 `verification.json` 的迁移、权限、附件、菜单差异和 `customChanges`。扩展源文件保留在候选目录的 `project`，不会自动加载。若存在差异，请合并到源码、重新构建并再演练。确认公钥和可选组件路径，按需重设监听地址。新实例有独立密钥，需要重新登录。
5. 用备用端口验收，核对数据和权限后再切换。上线前停止旧进程并留存旧程序、旧目录与最终备份。如需回退，停止候选进程，重新启动原程序与原目录。切换后如已产生新写入，先对账补录，避免遗漏。

```sh
bin/node offline.mjs upgrade ../site-b ../site-a/backups/实际备份编号
bin/node offline.mjs check ../site-b
REHEARSAL_MODE=true PORT=8082 bin/node offline.mjs start ../site-b
```

演练模式下仍可写入候选副本，定时任务和逾期扫描暂停。正式切换时停止演练进程，使用默认模式启动新实例。用最终归档重新建立正式目标，避免把演练时创建的测试数据带入业务。

## 现场问题

「现场支持 → 故障诊断」可按错误提示或响应头 `X-Request-Id` 查询。确认预览后再下载 JSON。包中有运行版本、检查结果、故障分类与耗时。登录后失败保留最近 30 天内约 2,000 条，登录前失败只保留在进程最近 512 个故障中。现场记录可登记、响应、解决、退回与关闭。资料传递由双方自行控制，系统不自动发送。验收报告需有成功的恢复演练、环境检查和人工核对记录。

依赖列表见 `DEPENDENCIES.json`，声明见 `THIRD-PARTY-NOTICES.txt`、`bin/LICENSE` 和 `web/LICENSE`。这是内部交付候选包，公开发布或转售前需由项目权利人复核再分发范围、名称、素材和依赖。
