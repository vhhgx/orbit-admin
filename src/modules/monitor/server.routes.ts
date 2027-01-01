import Router from "@koa/router";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { success } from "../../shared/response.js";
import { serverInfo } from "./server.service.js";

export function createServerRouter(authService: AuthService): Router {
  const router = new Router({ prefix: "/monitor/server" });
  router.get("/", requireAuth(authService), hasPermission("monitor:server:list"), async (ctx) => { ctx.body = success(await serverInfo()); });
  return router;
}
