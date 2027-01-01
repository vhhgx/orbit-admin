import Router from "@koa/router";
import type { Context } from "koa";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission, hasRole } from "../../middleware/permission.js";
import { getPage } from "../../shared/pagination.js";
import { ValidationError } from "../../shared/errors.js";
import { success, table } from "../../shared/response.js";
import { GeneratorService } from "./generator.service.js";
import { pathLong, pathLongArray } from "../../shared/request-parameters.js";

export function createGeneratorRouter(authService: AuthService, service: GeneratorService): Router {
  const router = new Router({ prefix: "/tool/gen" });
  router.use(requireAuth(authService));
  router.get("/list", hasPermission("tool:gen:list"), async (ctx) => { const result = await service.list({ ...getPage(ctx), tableName: text(ctx.query.tableName), tableComment: text(ctx.query.tableComment), beginTime: text(ctx.query["params[beginTime]"]), endTime: text(ctx.query["params[endTime]"]) }); ctx.body = table(result.rows, result.total); });
  router.get("/db/list", hasPermission("tool:gen:list"), async (ctx) => { const result = await service.databaseList({ ...getPage(ctx), tableName: text(ctx.query.tableName), tableComment: text(ctx.query.tableComment) }); ctx.body = table(result.rows, result.total); });
  router.get("/column/:tableId", hasPermission("tool:gen:list"), async (ctx) => {
    const rows = await service.columns(pathLong(ctx.params.tableId, "tableId"));
    ctx.body = { total: rows.length, code: 0, msg: null, rows };
  });
  router.post("/importTable", hasPermission("tool:gen:import"), async (ctx) => {
    await service.importTables(list(ctx.query.tables), requiredText(ctx.query.tplWebType), ctx.state.loginUser!);
    ctx.body = success();
  });
  router.post("/createTable", hasRole("admin"), async (ctx) => {
    const body = typeof ctx.request.body === "object" && ctx.request.body ? ctx.request.body as Record<string, unknown> : {};
    const sql = requiredText(ctx.query.sql ?? body.sql);
    const tplWebType = requiredText(ctx.query.tplWebType ?? body.tplWebType);
    try {
      await service.createTable(sql, tplWebType, ctx.state.loginUser!);
      ctx.body = success();
    } catch {
      ctx.body = { code: 500, msg: "创建表结构异常" };
    }
  });
  router.get("/preview/:tableId", hasPermission("tool:gen:preview"), async (ctx) => { ctx.body = success(await service.preview(pathLong(ctx.params.tableId, "tableId"))); });
  router.get("/download/:tableName", hasPermission("tool:gen:code"), async (ctx) => { await sendZip(ctx, await service.zip([String(ctx.params.tableName)]), "ruoyi"); });
  router.get("/genCode/:tableName", hasPermission("tool:gen:code"), async (ctx) => { await service.generateToPath(String(ctx.params.tableName)); ctx.body = success(); });
  router.get("/synchDb/:tableName", hasPermission("tool:gen:edit"), async (ctx) => { await service.sync(String(ctx.params.tableName), ctx.state.loginUser!); ctx.body = success(); });
  router.get("/batchGenCode", hasPermission("tool:gen:code"), async (ctx) => { await sendZip(ctx, await service.zip(list(ctx.query.tables)), "ruoyi"); });
  router.get("/:tableId", hasPermission("tool:gen:query"), async (ctx) => { ctx.body = success(await service.detail(pathLong(ctx.params.tableId, "tableId"), ctx.query.client === "atelier")); });
  router.put("/", hasPermission("tool:gen:edit"), async (ctx) => { await service.update(ctx.request.body, ctx.state.loginUser!); ctx.body = success(); });
  router.delete("/:tableIds", hasPermission("tool:gen:remove"), async (ctx) => { await service.remove(pathLongArray(ctx.params.tableIds, "tableIds")); ctx.body = success(); });
  return router;
}
function text(value: unknown): string | undefined { return typeof value === "string" && value ? value : undefined; }
function requiredText(value: unknown): string { const result = text(value); if (!result) throw new ValidationError("参数不能为空"); return result; }
function list(value: unknown): string[] { if (Array.isArray(value)) return value.map(String); if (typeof value !== "string" || !value) throw new ValidationError("参数不能为空"); return [...new Set(value.split(",").filter(Boolean))]; }
async function sendZip(ctx: Context, buffer: Buffer, name: string): Promise<void> {
  ctx.type = "application/octet-stream; charset=UTF-8";
  ctx.set("Access-Control-Allow-Origin", "*");
  ctx.set("Access-Control-Expose-Headers", "Content-Disposition");
  ctx.set("Content-Disposition", `attachment; filename="${name}.zip"`);
  ctx.length = buffer.length;
  ctx.body = buffer;
}
