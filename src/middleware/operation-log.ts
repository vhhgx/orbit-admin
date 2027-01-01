import type { Middleware } from "koa";
import { resolveIpLocation } from "../shared/ip-location.js";

const sensitive = new Set(["password", "oldPassword", "newPassword", "confirmPassword", "token", "authorization", "phone", "phonenumber", "activation", "secret", "credential", "apiKey"]);

export const operationLog: Middleware = async (ctx, next) => {
  const operation = resolveOperation(ctx.method, ctx.path);
  if (!operation) {
    await next();
    return;
  }
  const started = performance.now();
  let caught: unknown;
  try {
    await next();
  } catch (error) {
    caught = error;
    throw error;
  } finally {
    const loginUser = ctx.state.loginUser;
    const body = sanitize(ctx.request.body);
    const params = truncate(JSON.stringify({ query: sanitize(ctx.query), body }), 2000);
    const result = caught || operation.businessType === 5 ? "" : truncate(JSON.stringify(sanitize(ctx.body)), 2000);
    ctx.deps.taskQueue.enqueue("operation-audit", async () => {
      await ctx.deps.db("sys_oper_log").insert({
        title: operation.title,
        business_type: operation.businessType,
        method: `${ctx.method} ${ctx.path}`,
        request_method: ctx.method,
        operator_type: 1,
        oper_name: loginUser?.user.user_name ?? "",
        dept_name: loginUser?.user.dept_name ?? "",
        oper_url: ctx.path,
        oper_ip: ctx.ip,
        oper_location: await resolveIpLocation(ctx.deps.config, ctx.ip, ctx.deps.logger),
        oper_param: params,
        json_result: result,
        status: caught ? 1 : 0,
        error_msg: caught instanceof Error ? truncate(caught.message, 2000) : "",
        oper_time: new Date(),
        cost_time: Math.round(performance.now() - started)
      });
    });
  }
};

interface Operation { method: string; path: RegExp; title: string; businessType: number }

const operations: Operation[] = [
  op("PUT", /^\/system\/user\/profile(?:\/updatePwd)?$/, "个人信息", 2), op("POST", /^\/system\/user\/profile\/avatar$/, "用户头像", 2),
  op("POST", /^\/system\/user\/export$/, "用户管理", 5), op("POST", /^\/system\/user\/importData$/, "用户管理", 6),
  op("POST", /^\/system\/user\/?$/, "用户管理", 1), op("PUT", /^\/system\/user\/?$/, "用户管理", 2),
  op("PUT", /^\/system\/user\/(?:resetPwd|changeStatus)$/, "用户管理", 2), op("PUT", /^\/system\/user\/authRole$/, "用户管理", 4),
  op("DELETE", /^\/system\/user\/[\d,]+$/, "用户管理", 3),
  op("POST", /^\/system\/role\/export$/, "角色管理", 5), op("POST", /^\/system\/role\/?$/, "角色管理", 1),
  op("PUT", /^\/system\/role\/(?:dataScope|changeStatus)$/, "角色管理", 2), op("PUT", /^\/system\/role\/?$/, "角色管理", 2), op("DELETE", /^\/system\/role\/[\d,]+$/, "角色管理", 3),
  op("PUT", /^\/system\/role\/authUser\/(?:cancel|cancelAll|selectAll)$/, "角色管理", 4),
  op("POST", /^\/system\/menu\/?$/, "菜单管理", 1), op("PUT", /^\/system\/menu\/?$/, "菜单管理", 2),
  op("PUT", /^\/system\/menu\/updateSort$/, "保存菜单排序", 2), op("DELETE", /^\/system\/menu\/[\d,]+$/, "菜单管理", 3),
  op("POST", /^\/system\/dept\/?$/, "部门管理", 1), op("PUT", /^\/system\/dept\/?$/, "部门管理", 2),
  op("PUT", /^\/system\/dept\/updateSort$/, "保存部门排序", 2), op("DELETE", /^\/system\/dept\/[\d,]+$/, "部门管理", 3),
  ...crudOperations("post", "岗位管理"),
  ...crudOperations("dict/type", "字典类型"), ...crudOperations("dict/data", "字典数据"),
  op("DELETE", /^\/system\/dict\/type\/refreshCache$/, "字典类型", 9),
  ...crudOperations("config", "参数管理"), op("DELETE", /^\/system\/config\/refreshCache$/, "参数管理", 9),
  op("POST", /^\/system\/notice\/?$/, "通知公告", 1), op("PUT", /^\/system\/notice\/?$/, "通知公告", 2), op("DELETE", /^\/system\/notice\/[\d,]+$/, "通知公告", 3),
  op("POST", /^\/monitor\/operlog\/export$/, "操作日志", 5), op("DELETE", /^\/monitor\/operlog\/clean$/, "操作日志", 9), op("DELETE", /^\/monitor\/operlog\/[^/]+$/, "操作日志", 3),
  op("POST", /^\/monitor\/logininfor\/export$/, "登录日志", 5), op("DELETE", /^\/monitor\/logininfor\/clean$/, "登录日志", 9), op("DELETE", /^\/monitor\/logininfor\/[^/]+$/, "登录日志", 3), op("GET", /^\/monitor\/logininfor\/unlock\/[^/]+$/, "账户解锁", 0),
  op("DELETE", /^\/monitor\/online\/[^/]+$/, "在线用户", 7),
  op("POST", /^\/monitor\/job\/export$/, "定时任务", 5), op("POST", /^\/monitor\/job\/?$/, "定时任务", 1),
  op("PUT", /^\/monitor\/job\/(?:changeStatus|run)$/, "定时任务", 2), op("PUT", /^\/monitor\/job\/?$/, "定时任务", 2), op("DELETE", /^\/monitor\/job\/[\d,]+$/, "定时任务", 3),
  op("POST", /^\/monitor\/jobLog\/export$/, "任务调度日志", 5), op("DELETE", /^\/monitor\/jobLog\/clean$/, "调度日志", 9), op("DELETE", /^\/monitor\/jobLog\/[^/]+$/, "定时任务调度日志", 3),
  op("POST", /^\/tool\/gen\/importTable$/, "代码生成", 6), op("POST", /^\/tool\/gen\/createTable$/, "创建表", 0),
  op("PUT", /^\/tool\/gen\/?$/, "代码生成", 2), op("DELETE", /^\/tool\/gen\/[\d,]+$/, "代码生成", 3),
  op("GET", /^\/tool\/gen\/(?:download|genCode)\/[^/]+$/, "代码生成", 8), op("GET", /^\/tool\/gen\/batchGenCode$/, "代码生成", 8), op("GET", /^\/tool\/gen\/synchDb\/[^/]+$/, "代码生成", 2),
  op("POST", /^\/business\/customer\/export$/, "客户管理", 5), op("POST", /^\/business\/customer\/?$/, "客户管理", 1),
  op("PUT", /^\/business\/customer\/?$/, "客户管理", 2), op("DELETE", /^\/business\/customer\/[\d,]+$/, "客户管理", 3)
];

function resolveOperation(method: string, path: string): Operation | undefined {
  return operations.find((operation) => operation.method === method && operation.path.test(path));
}

function op(method: string, path: RegExp, title: string, businessType: number): Operation { return { method, path, title, businessType }; }
function crudOperations(path: string, title: string): Operation[] {
  return [
    op("POST", new RegExp(`^/system/${path}/export$`), title, 5), op("POST", new RegExp(`^/system/${path}/?$`), title, 1),
    op("PUT", new RegExp(`^/system/${path}/?$`), title, 2), op("DELETE", new RegExp(`^/system/${path}/[\\d,]+$`), title, 3)
  ];
}

function sanitize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sensitive.has(key) ? "******" : sanitize(item)]));
}

function truncate(value: string | undefined, limit: number): string {
  return (value ?? "").slice(0, limit);
}
