import Router from "@koa/router";
import { z } from "zod";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { exportPage, getPage } from "../../shared/pagination.js";
import { ForbiddenError } from "../../shared/errors.js";
import { success, table, toAjax } from "../../shared/response.js";
import { writeExcel } from "../../shared/excel.js";
import { JobService } from "./job.service.js";
import { pathLong, pathLongArray, requestText } from "../../shared/request-parameters.js";

export function createJobRouters(authService: AuthService, service: JobService): Router[] {
  const auth = requireAuth(authService);
  const jobs = new Router({ prefix: "/monitor/job" });
  jobs.use(auth, async (ctx, next) => {
    if (ctx.deps.config.REHEARSAL_MODE && !["GET", "HEAD"].includes(ctx.method) && ctx.path !== "/monitor/job/export") {
      throw new ForbiddenError("演练环境已禁用定时任务执行和调度变更");
    }
    await next();
  });
  jobs.get("/list", hasPermission("monitor:job:list"), async (ctx) => { const result = await service.list({ ...getPage(ctx), jobName: text(ctx.query.jobName), jobGroup: text(ctx.query.jobGroup), status: text(ctx.query.status) }); ctx.body = table(result.rows, result.total); });
  jobs.post("/export", hasPermission("monitor:job:export"), async (ctx) => { const result = await service.list({ ...exportPage, jobName: requestText(ctx, "jobName"), jobGroup: requestText(ctx, "jobGroup"), status: requestText(ctx, "status") }); await writeExcel(ctx, "定时任务", "定时任务", jobColumns, result.rows as Array<Record<string, unknown>>); });
  jobs.put("/changeStatus", hasPermission("monitor:job:changeStatus"), async (ctx) => { const body = z.object({ jobId: z.coerce.number().int(), status: z.string() }).parse(ctx.request.body); ctx.body = toAjax(await service.changeStatus(body.jobId, body.status, ctx.state.loginUser!)); });
  jobs.put("/run", hasPermission("monitor:job:changeStatus"), async (ctx) => { const body = z.object({ jobId: z.coerce.number().int(), jobGroup: z.string() }).parse(ctx.request.body); await service.run(body.jobId, body.jobGroup); ctx.body = success(); });
  jobs.get("/:jobId", hasPermission("monitor:job:query"), async (ctx) => { ctx.body = success(await service.detail(pathLong(ctx.params.jobId, "jobId"))); });
  jobs.post("/", hasPermission("monitor:job:add"), async (ctx) => { ctx.body = toAjax(await service.create(ctx.request.body, ctx.state.loginUser!)); });
  jobs.put("/", hasPermission("monitor:job:edit"), async (ctx) => { ctx.body = toAjax(await service.update(ctx.request.body, ctx.state.loginUser!)); });
  jobs.delete("/:jobIds", hasPermission("monitor:job:remove"), async (ctx) => { await service.remove(pathLongArray(ctx.params.jobIds, "jobIds")); ctx.body = success(); });

  const logs = new Router({ prefix: "/monitor/jobLog" });
  logs.use(auth);
  logs.get("/list", hasPermission("monitor:job:list"), async (ctx) => { const result = await service.logs({ ...getPage(ctx), jobName: text(ctx.query.jobName), jobGroup: text(ctx.query.jobGroup), status: text(ctx.query.status), beginTime: text(ctx.query["params[beginTime]"]), endTime: text(ctx.query["params[endTime]"]) }); ctx.body = table(result.rows, result.total); });
  logs.post("/export", hasPermission("monitor:job:export"), async (ctx) => { const result = await service.logs({ ...exportPage, jobName: requestText(ctx, "jobName"), jobGroup: requestText(ctx, "jobGroup"), status: requestText(ctx, "status"), beginTime: requestText(ctx, "params[beginTime]"), endTime: requestText(ctx, "params[endTime]") }); await writeExcel(ctx, "调度日志", "调度日志", logColumns, result.rows as Array<Record<string, unknown>>); });
  logs.delete("/clean", hasPermission("monitor:job:remove"), async (ctx) => { await service.cleanLogs(); ctx.body = success(); });
  logs.get("/:jobLogId", hasPermission("monitor:job:query"), async (ctx) => { ctx.body = success(await service.logDetail(pathLong(ctx.params.jobLogId, "jobLogId"))); });
  logs.delete("/:jobLogIds", hasPermission("monitor:job:remove"), async (ctx) => { ctx.body = toAjax(await service.removeLogs(pathLongArray(ctx.params.jobLogIds, "jobLogIds"))); });
  return [jobs, logs];
}
const jobColumns = [
  { header: "任务序号", key: "jobId", type: "numeric" as const }, { header: "任务名称", key: "jobName" }, { header: "任务组名", key: "jobGroup" },
  { header: "调用目标字符串", key: "invokeTarget" }, { header: "执行表达式 ", key: "cronExpression" },
  { header: "计划策略 ", key: "misfirePolicy", converter: { "0": "默认", "1": "立即触发执行", "2": "触发一次执行", "3": "不触发立即执行" } },
  { header: "并发执行", key: "concurrent", converter: { "0": "允许", "1": "禁止" } }, { header: "任务状态", key: "status", converter: { "0": "正常", "1": "暂停" } }
];
const logColumns = [
  { header: "日志序号", key: "jobLogId" }, { header: "任务名称", key: "jobName" }, { header: "任务组名", key: "jobGroup" },
  { header: "调用目标字符串", key: "invokeTarget" }, { header: "日志信息", key: "jobMessage" },
  { header: "执行状态", key: "status", converter: { "0": "正常", "1": "失败" } }, { header: "异常信息", key: "exceptionInfo" }
];
function text(value: unknown): string | undefined { return typeof value === "string" && value ? value : undefined; }
