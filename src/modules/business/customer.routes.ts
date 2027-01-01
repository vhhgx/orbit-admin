import Router from "@koa/router";
import type { Context } from "koa";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { success, table, toAjax } from "../../shared/response.js";
import { createCustomerSchema, customerIdSchema, customerQuerySchema, updateCustomerSchema } from "./customer.schema.js";
import { firstFile } from "../common/common.routes.js";
import { attach, downloadAttachment, follow, overview } from "./customer.history.js";
import { commitBatch, previewBatch } from "./customer.batch.js";
import { previewImport, template } from "./customer.import.js";
import { CustomerService } from "./customer.service.js";

export function createCustomerRouter(authService: AuthService, service: CustomerService): Router {
  const router = new Router({ prefix: "/business/customer" });
  router.use(requireAuth(authService));
  router.get("/list", hasPermission("business:customer:list"), async (ctx) => {
    const result = await service.list(customerQuerySchema.parse(ctx.query), ctx.state.loginUser!);
    ctx.body = table(result.rows, result.total);
  });
  router.get("/import/template", hasPermission("business:customer:import"), async ctx => {
    ctx.type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    ctx.set("Content-Disposition", "attachment; filename=customer-v1.xlsx");
    ctx.body = await template();
  });
  router.post("/import/preview", hasPermission("business:customer:import"), async ctx => {
    ctx.body = success(await previewImport(ctx.deps, firstFile(ctx.request.files, "file"), ctx.state.loginUser!, ctx.request.body));
  });
  router.post("/import/confirm", hasPermission("business:customer:import"), async ctx => {
    ctx.body = success(await ctx.deps.dataTaskService!.createCustomerImport(requestBody(ctx).id, ctx.state.loginUser!));
  });
  router.post("/export/task", hasPermission("business:customer:export"), async ctx => {
    ctx.body = success(await ctx.deps.dataTaskService!.createCustomerExport(requestBody(ctx), ctx.get("idempotency-key"), ctx.state.loginUser!));
  });
  router.post("/export", hasPermission("business:customer:export"), async (ctx) => {
    const download = await service.export(customerQuerySchema.parse({ ...ctx.query, ...requestBody(ctx) }), ctx.state.loginUser!);
    ctx.type = download.contentType;
    ctx.set("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(download.fileName)}`);
    ctx.body = download.data;
  });
  router.get("/recycle", hasPermission("business:customer:restore"), async ctx => {
    const page = await service.list(customerQuerySchema.parse(ctx.query), ctx.state.loginUser!, "restore", true);
    ctx.body = table(page.rows, page.total);
  });
  router.post("/batch/preview", async ctx => {
    ctx.body = success(await previewBatch(ctx.deps, ctx.state.loginUser!, ctx.request.body));
  });
  router.post("/batch/commit", async ctx => {
    ctx.body = success(await commitBatch(ctx.deps, ctx.state.loginUser!, ctx.request.body));
  });
  router.get("/:id/overview", hasPermission("business:customer:query"), async ctx => {
    ctx.body = success(await overview(ctx.deps, customerIdSchema.parse(ctx.params.id), ctx.state.loginUser!,
      ctx.query.before ? customerIdSchema.parse(ctx.query.before) : undefined));
  });
  router.post("/:id/follow", hasPermission("business:customer:follow"), async ctx => {
    await follow(ctx.deps.db, customerIdSchema.parse(ctx.params.id), ctx.state.loginUser!, ctx.request.body);
    ctx.body = success();
  });
  router.post("/:id/files", hasPermission("business:customer:attach"), async ctx => {
    ctx.body = success(await attach(ctx.deps.db, ctx.deps.files!, customerIdSchema.parse(ctx.params.id),
      ctx.state.loginUser!, firstFile(ctx.request.files, "file")));
  });
  router.get("/:id/files/:key", hasPermission("business:customer:query"), async ctx => {
    const file = await downloadAttachment(ctx.deps.db, ctx.deps.files!, customerIdSchema.parse(ctx.params.id), ctx.state.loginUser!, String(ctx.params.key));
    ctx.type = "application/octet-stream";
    ctx.set("Cache-Control", "private, no-store");
    ctx.set("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(file.name));
    ctx.length = file.size;
    ctx.body = file.stream;
  });
  router.get("/:id", hasPermission("business:customer:query"), async (ctx) => {
    ctx.body = success(await service.detail(customerIdSchema.parse(ctx.params.id), ctx.state.loginUser!));
  });
  router.post("/", hasPermission("business:customer:add"), async (ctx) => {
    ctx.body = success({ customerId: await service.create(createCustomerSchema.parse(requestBody(ctx)), ctx.state.loginUser!) });
  });
  router.put("/", hasPermission("business:customer:edit"), async (ctx) => {
    ctx.body = toAjax(await service.update(updateCustomerSchema.parse(requestBody(ctx)), ctx.state.loginUser!));
  });
  router.delete("/:ids", hasPermission("business:customer:remove"), async (ctx) => {
    const ids = String(ctx.params.ids ?? "").split(",").filter(Boolean).map((id) => customerIdSchema.parse(id));
    ctx.body = toAjax(await service.remove(ids, ctx.state.loginUser!));
  });
  return router;
}

function requestBody(ctx: Context): Record<string, unknown> {
  const value = ctx.request.body;
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
