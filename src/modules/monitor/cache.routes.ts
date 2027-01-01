import Router from "@koa/router";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { success } from "../../shared/response.js";
import { CacheMonitorService } from "./cache.service.js";

export function createCacheRouter(authService: AuthService, service: CacheMonitorService): Router {
  const router = new Router({ prefix: "/monitor/cache" });
  router.use(requireAuth(authService));
  const permitted = hasPermission("monitor:cache:list");
  router.get("/", permitted, async (ctx) => { ctx.body = success(await service.info()); });
  router.get("/getNames", permitted, (ctx) => { ctx.body = success(service.names()); });
  router.get("/getKeys/:cacheName", permitted, async (ctx) => { ctx.body = success(await service.keys(String(ctx.params.cacheName))); });
  router.get("/getValue/:cacheName/:cacheKey", permitted, async (ctx) => { ctx.body = success(await service.value(String(ctx.params.cacheName), String(ctx.params.cacheKey))); });
  router.delete("/clearCacheName/:cacheName", permitted, async (ctx) => { await service.clearName(String(ctx.params.cacheName)); ctx.body = success(); });
  router.delete("/clearCacheKey/:cacheKey", permitted, async (ctx) => { await service.clearKey(String(ctx.params.cacheKey)); ctx.body = success(); });
  router.delete("/clearCacheAll", permitted, async (ctx) => { await service.clearAll(); ctx.body = success(); });
  return router;
}
