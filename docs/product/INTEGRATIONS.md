# 揽星 0.6.x 接入说明

以下能力独立开关。没有身份源、消息通道、账单回调或离线公钥时，可以继续使用本地账号、站内消息、手工对账和基础支持。按环境配置，密钥放在受控配置中。服务重启后生效。单端口部署的接口在下列路径前加 `/dev-api`，原后端路径也保留。

## 企业身份与组织

在企业身份提供方注册机密 Web 客户端，回调地址与下例对应。揽星使用 [openid-client](https://github.com/panva/openid-client) 实现 [OpenID Connect 授权码流程](https://openid.net/specs/openid-connect-core-1_0.html#CodeFlowAuth)，本版采用 PKCE、RS256 和 client_secret_basic。应用配置固定一个签发方，生产使用 HTTPS。

```dotenv
OIDC_ISSUER=https://login.example.org/realms/operations
OIDC_CLIENT_ID=orbit-admin-console
OIDC_CLIENT_SECRET=
OIDC_REDIRECT_URI=https://console.example.org/sso/callback
```

将示例域名换成实际地址并配置客户端密钥。签发方不能携带查询参数。回调路径须为 `/sso/callback`，无查询和片段。单独部署前端时需将该路径回退到入口页，并代理 `/dev-api`。托管企业试点不启用外部身份源。

1. 主管理员进入 **组织与身份**。先创建常用的非管理员角色，如 `sales_reader` 和 `equipment_dispatch`，分别授予所需应用的权限与数据范围。准备真实根部门名称和成员的外部 `sub`。不同业务系统的同名账号不能凭名称自动关联。
2. 从页面下载样例或按下列 JSON 准备，最多 500 行。`department` 从唯一的已启用根部门开始，最多 6 级。缺少的子部门会列入预览。`roles` 填角色标识，按完整清单替换该成员的现有角色。新成员需要 `subject`，要把现有本地账号首次绑定到外部身份，核对后显式设 `bind` 为 true。
3. 先预览新增、绑定、更新、跳过和异常。确认时重新核对摘要，预览变化需重做。有效行可执行，错误行进入异常队列。身份不一致、重复账号、角色不存在、超额或停用等按原因修正。复职需核准 `reactivate`。文件中未列出的人员不会被批量停用。
4. 用新浏览器从登录页进入企业登录。授权状态为一次性，5 分钟内有效。登录成功后切换客户与设备，核对两套授权。离职时使用交接预览指定在职承接人，解决在途任务的职责冲突后执行。交接覆盖客户归属、待办和账号停用，旧会话在下次请求时受阻。

```json
{
  "format": "orbit-admin-directory/1",
  "issuer": "https://login.example.org/realms/operations",
  "members": [
    {
      "account": "zhangyi",
      "name": "张一",
      "subject": "idp-user-1008",
      "department": ["总部", "服务组"],
      "roles": ["sales_reader", "equipment_dispatch"]
    }
  ]
}
```

主管理员接口包括 `POST /atelier/identity/preview`，提交上面的对象。`POST /atelier/identity/sync` 提交 `{source, fingerprint}`。离职预览 `POST /atelier/identity/exit/preview` 使用 `{account, successor}`。同步适用于手动导入组织快照。联调前用 `npm run test:identity` 验证本地身份源、授权、应用切换、交接和旧会话。

## 业务事件与消息订阅

独立部署中配置 `WORK_WEBHOOK_URL` 为接收方的 HTTPS 地址，`WORK_WEBHOOK_SECRET` 为不少于 32 个字符的独立共享密钥。不要在地址中使用用户名、密码或片段。接收服务须直接返回响应，发送方不跟随重定向。托管企业只开放站内消息。确认 `DATA_TASK_WORKERS_ENABLED=true`，默认每分钟扫描到期工作。

| 主题 | 含义 |
| --- | --- |
| `work.updated` | 新任务、指派、退回等状态更新 |
| `work.overdue` | 当前处理阶段超时 |
| `customer.transferred` | 接收人已确认，责任人已变更 |
| `equipment.completed` | 报修验收完成 |

成员在 **业务消息** 逐项订阅。默认发送站内消息，Webhook 需配置后主动选择。投递前再次检查订阅、成员、模块和记录权限。请求是 JSON POST，请保留接收到的原始请求体字节。

```json
{
  "id": "4c51dc35-90ac-4701-a95b-2921d170b009",
  "eventId": "cf1a9edf-5964-48b0-8614-8cbc41d1e101.3.customer.transferred",
  "topic": "customer.transferred",
  "workId": "cf1a9edf-5964-48b0-8614-8cbc41d1e101",
  "version": 3,
  "memberId": 26,
  "time": 1798711200000,
  "path": "/workspace/todo?work=cf1a9edf-5964-48b0-8614-8cbc41d1e101"
}
```

- `x-rh-timestamp` 为发送时的毫秒时间戳。`x-rh-signature` 为 HMAC-SHA256 小写十六进制值，输入为时间戳字符串、一个英文句点和原始请求体，密钥使用 `WORK_WEBHOOK_SECRET`。接收方检查时间窗口并用恒定时间比较。
- `idempotency-key` 与 `id` 相同。同一投递重试使用相同 ID。把成功处理的 ID 与业务写入一起持久化。按成员通知时按 `id` 去重，多个成员共享的业务动作还应按 `eventId` 去重。重复请求返回成功，避免再次执行业务。
- 接收方需在 5 秒内返回 2xx。失败后在业务消息查看原因，手动重试，累计最多 10 次。取消订阅停止排队与失败待重试项。已离开系统的请求无法追回。消息不含客户手机号或工单正文，深链仍需登录和授权。

## 订阅收款与核销

[托管运营台](TENANCY.md) 以有效席位为单价单位，按 UTC 自然月出账。签约信息与真实资金由外部系统管理。本服务负责记录已确认收款、手工调整和核销。未实现自动扣款，回调不会自行开通或续期。

可选回调 `POST /platform/billing/callback` 使用独立的 `BILLING_WEBHOOK_SECRET`，至少 32 个字符。服务端按下表重建签名输入，允许时钟偏差 5 分钟。CNY 金额以分为单位。成功以响应中的 `code=200` 为准。

| JSON 字段 | 内容 |
| --- | --- |
| `invoiceId` | 账单 UUID |
| `reference` | 唯一收款流水号，3 至 100 位，英文字母、数字、下划线、点、斜线或减号 |
| `cents` | 实收正整数分 |
| `time` | 请求发出时的 Unix 毫秒数 |

以下示例在接入方内存中生成请求参数。用测试密钥和试算账单先做本地验证。

```js
import { createHmac } from "node:crypto";

function receipt(invoiceId, reference, cents, secret) {
  const time = Date.now();
  const input = JSON.stringify([time, invoiceId, reference, cents]);
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-rh-signature": createHmac("sha256", secret).update(input).digest("hex")
    },
    body: JSON.stringify({ invoiceId, reference, cents, time })
  };
}
```

相同凭据和金额重复到达时按幂等处理。凭据冲突、账单已关闭或签名不符会拒绝。运营人员核对应收、调整及实收，差额为零才能核销。选择续期会检查开票时的套餐版本并增加一个月。变更过套餐时先核对，必要时仅核销，再单独处理套餐。

## 离线服务授权和回执

仅独立部署启用可选的服务分析组件。签发方保管私钥，用户端只安装可信公钥、组件和签名文件。基础工单与诊断可单独使用。以下命令在签发方的源码工具环境运行，示例目录需自行替换为受控路径。

```bash
npm run issuer -- init /srv/issuer/keys
```

将 `public.pem` 放在使用方只读位置。解压 `orbit-admin-pro-1.0.0.tar.gz`，将 `SUPPORT_COMPONENT_PATH` 设为包含 `support-analysis.mjs` 的绝对目录，`SUPPORT_PUBLIC_KEY_FILE` 设为公钥文件。重启后由主管理员在「现场支持 → 离线授权」生成部署编号。每个独立部署单独签发。

签发方根据约定准备 `terms.json`。以下名称、编号、时间和时效为格式示例，时间均为 Unix 毫秒，响应时限按自然小时计算。签发时核对实际日期、购买主体、更新及支持期限。

```json
{
  "deployment": "7d96d401-7604-4f29-8a10-9e35ad130f09",
  "holder": "示例单位",
  "contract": "DEMO-001",
  "issuedAt": 1798675200000,
  "supportUntil": 1830211200000,
  "updatesUntil": 1830211200000,
  "responseHours": { "P1": 2, "P2": 8, "P3": 24 }
}
```

```bash
npm run issuer -- license /srv/issuer/keys/private.pem terms.json signed-license.json /srv/approved/support-analysis.mjs
```

命令按实际组件文件计算受支持的摘要，可追加多个已核准版本的文件。导入授权后核对主体、订单、组件版本和更新说明。升级授权需保留原有版本与已购期限。维护到期后，兼容主程序仍可运行已购组件。离线场景不联网计数，部署份数需由双方据实管理。

工单选择「离线传递工单编号」导出标识。签发方核对部署编号、工单编号、当前进度版本与时间，准备下列 `receipt.json`。`status` 可为 `responded` 或 `resolved`。首次响应到解决按顺序处理，最终验收由使用方完成。

```json
{
  "deployment": "7d96d401-7604-4f29-8a10-9e35ad130f09",
  "ticket": "28f2e490-decb-44a8-848e-726c75bf0be2",
  "revision": 1,
  "status": "responded",
  "message": "已登记并开始复核",
  "issuedAt": 1798711200000
}
```

```bash
npm run issuer -- receipt /srv/issuer/keys/private.pem receipt.json signed-receipt.json
```

使用方进入对应工单导入签名回执，检查进度和来源。重复回执、其他部署、早于上一条事件的时间或不匹配的进度版本均会拒绝。验收报告另需当前版本的可验证备份。服务端仅记录固定类别、请求编号、版本、耗时及状态，诊断查询保留窗口为 30 天。未登录请求只存在进程内近期缓冲中。发给他人之前先在页面预览内容，妥善保存自己的问题正文和完整备份。
