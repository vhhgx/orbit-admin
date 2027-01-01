import Router from "@koa/router";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { getPage } from "../../shared/pagination.js";
import { success, table } from "../../shared/response.js";
import { OnlineService } from "./online.service.js";

export function createOnlineRouter(authService: AuthService, service: OnlineService): Router {
  const router = new Router({ prefix: "/monitor/online" });
  router.get("/list", requireAuth(authService), hasPermission("monitor:online:list"), async (ctx) => {
    const result = await service.list({ ...getPage(ctx), ipaddr: text(ctx.query.ipaddr), userName: text(ctx.query.userName) });
    ctx.body = table(result.rows, result.total);
  });
  router.delete("/:tokenId", requireAuth(authService), hasPermission("monitor:online:forceLogout"), async (ctx) => {
    await service.forceLogout(String(ctx.params.tokenId)); ctx.body = success();
  });
  return router;
}
function text(value: unknown): string | undefined { return typeof value === "string" && value ? value : undefined; }
