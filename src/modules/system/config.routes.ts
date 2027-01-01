import Router from "@koa/router";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { exportPage, getPage } from "../../shared/pagination.js";
import { success, table, toAjax } from "../../shared/response.js";
import { ConfigService } from "./config.service.js";
import { writeExcel } from "../../shared/excel.js";
import { pathLong, pathLongArray, requestText } from "../../shared/request-parameters.js";

export function createConfigRouter(authService: AuthService, service: ConfigService): Router {
  const router = new Router({ prefix: "/system/config" });
  const auth = requireAuth(authService);
  router.get("/configKey/:configKey", auth, async (ctx) => { ctx.body = success(undefined, await service.value(String(ctx.params.configKey))); });
  router.get("/list", auth, hasPermission("system:config:list"), async (ctx) => {
    const result = await service.list({ ...getPage(ctx), configName: text(ctx.query.configName), configKey: text(ctx.query.configKey), configType: text(ctx.query.configType), beginTime: text(ctx.query["params[beginTime]"]), endTime: text(ctx.query["params[endTime]"]) });
    ctx.body = table(result.rows, result.total);
  });
  router.post("/export", auth, hasPermission("system:config:export"), async (ctx) => {
    const result = await service.list({ ...exportPage, configName: requestText(ctx, "configName"), configKey: requestText(ctx, "configKey"), configType: requestText(ctx, "configType"), beginTime: requestText(ctx, "params[beginTime]"), endTime: requestText(ctx, "params[endTime]") });
    await writeExcel(ctx, "参数数据", "参数数据", [
      { header: "参数主键", key: "configId", type: "numeric" }, { header: "参数名称", key: "configName" }, { header: "参数键名", key: "configKey" },
      { header: "参数键值", key: "configValue" }, { header: "系统内置", key: "configType", converter: { Y: "是", N: "否" } }
    ], result.rows as Array<Record<string, unknown>>);
  });
  router.delete("/refreshCache", auth, hasPermission("system:config:remove"), async (ctx) => { await service.resetCache(); ctx.body = success(); });
  router.get("/:configId", auth, hasPermission("system:config:query"), async (ctx) => { ctx.body = success(await service.detail(pathLong(ctx.params.configId, "configId"))); });
  router.post("/", auth, hasPermission("system:config:add"), async (ctx) => { ctx.body = toAjax(await service.create(ctx.request.body, ctx.state.loginUser!)); });
  router.put("/", auth, hasPermission("system:config:edit"), async (ctx) => { ctx.body = toAjax(await service.update(ctx.request.body, ctx.state.loginUser!)); });
  router.delete("/:configIds", auth, hasPermission("system:config:remove"), async (ctx) => { await service.remove(pathLongArray(ctx.params.configIds, "configIds")); ctx.body = success(); });
  return router;
}
function text(value: unknown): string | undefined { return typeof value === "string" && value ? value : undefined; }
