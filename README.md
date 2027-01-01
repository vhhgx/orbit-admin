<div align="center">

# 揽星 Orbit Admin

**RuoYi-Vue API 兼容的企业级后台 · Node.js / Koa 3 / TypeScript / Vue 3**

譬如北辰，居其所而众星共之 —— 后台是业务核心的轨道，揽星让它保持秩序运转。

[![CI](https://github.com/vhhgx/orbit-admin/actions/workflows/ci.yml/badge.svg)](../../actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-22.20%20%7C%2024.12+-green.svg)](.nvmrc)

</div>

---

揽星（Orbit Admin）是一套可从空白开始的企业后台框架，是 [RuoYi-Vue](https://github.com/yangzongzhuan/RuoYi-Vue) 后端 API 的 Node.js 重写版：

- **后端**（`src/`）：Koa 3 + TypeScript + Knex，兼容 RuoYi-Vue 3.9.2 接口契约，支持 SQLite 与 MySQL 8
- **前端**（`web/`）：自研揽星控制台，Vue 3 + TypeScript + Tailwind CSS + Vite
- **兼容层**：官方 RuoYi 前端可直连本后端；内置 FastJSON2 Redis 安全读写兼容层

不依赖 Java 环境，一条命令即可启动完整的权限、审计、代码生成与业务模块体系。

## 特性

- **若依全套能力**：认证、RBAC 权限、数据范围、系统管理、服务监控、定时任务、代码生成器
- **模块生成器**：从一张表生成 TypeScript 后端 + 揽星原生页面（单表模块），保留旧版模板
- **业务示例**：客户管理（详情、时间线、草稿冲突、字段授权、批量预览、转交）、设备台账报修
- **文件体系**：本地 / S3-MinIO 双驱动、可恢复分片上传、`Range` 断点下载、HLS 播放（无转码）
- **数据任务**：异步大文件导入导出，进度、取消、幂等、心跳接管、错误文件
- **交付能力**：品牌向导、模块管理、权限解释、个人列表视图、配置迁移、升级演练
- **多租户**：独立企业边界、订阅试算、单企业迁移
- **可观测性**：Prometheus 指标、Grafana 面板、可选 OpenTelemetry 链路
- **身份源**：OIDC 身份目录接入、消息回调

## 快速开始

要求 Node.js 22.20+ 或 24.12+（推荐 `.nvmrc` 中的 24.24.0）。

```bash
npm run demo
```

演示模式每次使用全新 SQLite 库，账号 `admin`，密码 `123456`。打开 `http://127.0.0.1:8083`（端口占用时自动顺延），从客户管理进入客户详情，或在模块管理中启用设备台账。

```bash
npm run starter
```

空白项目模式，首次启动在终端输出随机管理员密码，适合作为真实项目起点。登录后打开**交付向导**完成品牌与模块初始化。

两条命令均使用 `data/local-projects/` 下的独立数据空间，按 `Ctrl+C` 结束。

### 手动开发环境

```bash
nvm use
npm ci
npm --prefix web ci
npm run db:migrate && npm run db:seed
npm run dev                      # 后端 :8080

# 另一个终端
VITE_API_PROXY_TARGET=http://127.0.0.1:8080 npm --prefix web run dev   # 前端 :8083
```

开发环境首次显式初始化后可用 `admin / 123456` 登录。已有用户时再次执行 `db:seed` 会跳过初始化，保留既有账号与授权。

## Docker Compose 部署

```bash
# 生成一次性密钥与口令
export JWT_SECRET=$(openssl rand -hex 32)     # ≥32 字符，生成后持久保存，不要每次启动更换
export DB_PASSWORD=<设置数据库口令>
export MYSQL_ROOT_PASSWORD=<设置 root 口令>

docker compose build app
docker compose run --rm app node dist/database/cli.js migrate

read -rs -p "首次初始化管理员密码（12–20 位）" INITIAL_ADMIN_PASSWORD
export INITIAL_ADMIN_PASSWORD
docker compose run --rm -e INITIAL_ADMIN_PASSWORD app node dist/database/cli.js seed
unset INITIAL_ADMIN_PASSWORD

docker compose up -d
```

访问 `http://localhost:8081`，`/dev-api` 前缀与原生 API 路径同时可用。生产初始化不创建演示数据。

可选服务：

```bash
docker compose --profile object-storage  up --build -d   # MinIO / S3 兼容存储
docker compose --profile observability   up --build -d   # Prometheus + Grafana
```

> 安全提示：compose 内的 MinIO、监控组件含开发用默认口令，正式部署前务必通过 `.env` 覆盖 `DB_PASSWORD`、`MYSQL_ROOT_PASSWORD`、`JWT_SECRET`、`S3_SECRET_ACCESS_KEY`、`METRICS_BEARER_TOKEN`。

## 文件上传、下载与 HLS

- 普通接口：`POST /common/upload`、`POST /common/uploads`
- 大文件分片（可恢复）：`/common/upload/chunk` 系列接口 —— `init` → `PUT /{uploadId}/{chunkIndex}` → `GET /{uploadId}` 查进度 → `complete` 合并 → `DELETE` 取消
- 下载支持 `Range: bytes=start-end`，返回 `206` / `Content-Range`，同时满足断点续传与 HLS 分片请求
- 前端 `FileUpload` 组件支持 `chunked`、`chunkSize`、`progress` 事件；`HlsVideo` 组件播放已有 m3u8（Safari 原生，其余走 hls.js）

`FILE_STORAGE_DRIVER=local` 时文件写入 `PROFILE_PATH`（默认 `./uploads`）；设为 `s3` 写入 S3/MinIO，分片临时文件仍先落本地区块目录。

## 数据库与升级

- 支持 MySQL 8.0.13+ 与 SQLite，迁移编号当前至 020
- 开发与生产启动时自动执行待迁移；`db:rollback` 仅支持撤销 010 索引迁移
- 升级前请按[版本说明与升级手册](docs/product/RELEASE.md)完成备份与恢复演练
- 数据任务每 20 秒续期心跳，超 120 秒无进度方可接管；多实例需一致系统时间与共享文件存储

## 测试与验证

```bash
npm run verify          # lint + typecheck + 单测 + 构建 + 前端验证 + npm audit
npm run test:module     # 模块生成器端到端
npm run test:e2e        # Playwright 浏览器回归（需 Chrome/Chromium）
npm run test:compose    # Compose 集成（需 Docker）
npm run test:storage    # 存储集成（需 Docker）
```

测试使用独立的 SQLite 内存库、临时文件与本机随机端口，不触碰本机数据。

## 文档

| 主题 | 入口 |
| --- | --- |
| 项目交付、业务流程、权限核对 | [交付与使用手册](docs/product/DELIVERY.md) |
| 导入一张表，开发新模块 | [扩展开发与贡献指南](docs/extensions/DEVELOPMENT.md) |
| 升级旧库、备份恢复、发行包 | [版本说明与升级手册](docs/product/RELEASE.md) |
| 企业边界、订阅、单企业迁移 | [企业边界与运营](docs/product/TENANCY.md) |
| 身份源、消息回调、离线支持 | [接口与配置示例](docs/product/INTEGRATIONS.md) |
| 离线包制作与验收 | [离线部署](docs/product/OFFLINE.md) · [验收矩阵](docs/product/ACCEPTANCE.md) |

## 兼容性说明

- **API 契约**：与 RuoYi-Vue 3.9.2 保持一致（`/login`、`/system/*`、`/dev-api` 前缀等），官方 RuoYi 前端可直连
- **缓存兼容**：`FASTJSON2_COMPAT=true` 时可安全读写原 Java 服务写入 Redis 的数据
- **数据默认值**：为便于从 RuoYi 迁移，数据库用户、S3 桶等默认值沿用 `ruoyi` 命名，可通过环境变量覆盖

## 贡献

欢迎 Issue 与 PR。提交前请运行 `npm run lint && npm run typecheck && npm test`，并遵循 [扩展开发指南](docs/extensions/DEVELOPMENT.md) 中的模块规范。

## 许可

[MIT](LICENSE) © 2026 vhhgx · 基于 [RuoYi-Vue](https://github.com/yangzongzhuan/RuoYi-Vue)（MIT, Copyright © 2018 RuoYi），第三方组件致谢见 [NOTICE](NOTICE)。
