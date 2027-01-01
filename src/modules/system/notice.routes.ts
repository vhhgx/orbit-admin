import Router from "@koa/router";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { getPage } from "../../shared/pagination.js";
import { ValidationError } from "../../shared/errors.js";
import { success, successWith, table, toAjax } from "../../shared/response.js";
import { NoticeService } from "./notice.service.js";
import { pathLong, pathLongArray } from "../../shared/request-parameters.js";

export function createNoticeRouter(authService: AuthService, service: NoticeService): Router {
  const router = new Router({ prefix: "/system/notice" });
  router.use(requireAuth(authService));
  router.get("/list", hasPermission("system:notice:list"), async (ctx) => {
    const result = await service.list({ ...getPage(ctx), noticeTitle: text(ctx.query.noticeTitle), noticeType: text(ctx.query.noticeType), createBy: text(ctx.query.createBy) });
    ctx.body = table(result.rows, result.total);
  });
  router.get("/inbox", async (ctx) => {
    const result = await service.inbox(ctx.state.loginUser!.userId, getPage(ctx), ctx.query.unread === "true");
    ctx.body = successWith(result);
  });
  router.get("/listTop", async (ctx) => {
    const result = await service.top(ctx.state.loginUser!.userId);
    ctx.body = successWith({ data: result.data, unreadCount: result.unreadCount });
  });
  router.post("/markRead", async (ctx) => {
    const noticeId = form(ctx.request.body, "noticeId");
    await service.markRead(ctx.state.loginUser!.userId, [pathLong(noticeId, "noticeId")]);
    ctx.body = success();
  });
  router.post("/markReadAll", async (ctx) => {
    const value = form(ctx.request.body, "ids");
    await service.markRead(ctx.state.loginUser!.userId, value ? ids(value) : []);
    ctx.body = success();
  });
  router.get("/readUsers/list", hasPermission("system:notice:list"), async (ctx) => {
    const page = getPage(ctx);
    const result = await service.readUsers(pathLong(ctx.query.noticeId, "noticeId"), text(ctx.query.searchValue), page.pageNum, page.pageSize);
    ctx.body = table(result.rows, result.total);
  });
  router.get("/:noticeId", async (ctx) => { ctx.body = success(await service.detail(pathLong(ctx.params.noticeId, "noticeId"), ctx.state.loginUser!)); });
  router.post("/", hasPermission("system:notice:add"), async (ctx) => { ctx.body = toAjax(await service.create(ctx.request.body, ctx.state.loginUser!)); });
  router.put("/", hasPermission("system:notice:edit"), async (ctx) => { ctx.body = toAjax(await service.update(ctx.request.body, ctx.state.loginUser!)); });
  router.delete("/:noticeIds", hasPermission("system:notice:remove"), async (ctx) => { ctx.body = toAjax(await service.remove(pathLongArray(ctx.params.noticeIds, "noticeIds"))); });
  return router;
}

function text(value: unknown): string | undefined { return typeof value === "string" && value ? value : undefined; }
function ids(value: unknown): number[] { if (typeof value !== "string") throw new ValidationError("ID参数错误"); return value.split(",").filter(Boolean).map((item) => pathLong(item, "ids")); }
function form(body: unknown, key: string): string | undefined { if (!body || typeof body !== "object") return undefined; const value = (body as Record<string, unknown>)[key]; return value === undefined || value === null ? undefined : String(value); }
