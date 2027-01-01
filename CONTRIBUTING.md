# 贡献指南

感谢关注揽星 Orbit Admin。

## 开发环境

1. 使用 Node.js 22.20+ 或 24.12+（推荐 `.nvmrc` 版本）
2. `npm ci && npm --prefix web ci`
3. `npm run db:migrate && npm run db:seed && npm run dev` 启动后端
4. `npm --prefix web run dev` 启动前端

## 提交前检查

```bash
npm run lint        # ESLint
npm run typecheck   # TypeScript
npm test            # vitest 单测
npm run build       # 后端构建
npm --prefix web run build   # 前端构建
```

涉及浏览器交互的改动请补充或更新 Playwright 用例（`e2e/`、`web/test/`）。

## 规范

- **API 契约**：与 RuoYi-Vue 3.9.2 兼容的路径、参数、字段不可破坏；新增接口请同步 `src/modules/tool/openapi.ts` 的 OpenAPI 描述
- **模块开发**：遵循[扩展开发与贡献指南](docs/extensions/DEVELOPMENT.md)
- **迁移**：仅前向迁移，编号递增；涉及存量数据的变更需提供核对 SQL
- **文案**：产品名使用"揽星"或 "Orbit Admin"，RuoYi 兼容层代码内的原始标识保持原样
- **提交信息**：`type(scope): 简述`，如 `feat(generator): 支持树表模板`

## Issue

提交缺陷请附：复现步骤、期望与实际行为、相关日志（脱敏后）、运行环境（Node 版本、数据库类型）。
