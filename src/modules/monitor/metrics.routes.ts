import { timingSafeEqual } from "node:crypto";
import Router from "@koa/router";
import type { Middleware } from "koa";
import type { AppConfig } from "../../config/env.js";
import { matchesAny } from "../../middleware/permission.js";
import type { Observability } from "../../observability/metrics.js";
import { ForbiddenError } from "../../shared/errors.js";
import type { AuthService } from "../auth/auth.service.js";

export function createMetricsRouter(authService: AuthService, metrics: Observability, config: AppConfig): Router {
  const router = new Router();
  router.get("/monitor/metrics", metricsAccess(authService, config), async (ctx) => {
    ctx.type = metrics.contentType;
    ctx.body = await metrics.metrics();
  });
  return router;
}

function metricsAccess(authService: AuthService, config: AppConfig): Middleware {
  return async (ctx, next) => {
    const authorization = ctx.get("authorization");
    const bearer = authorization.replace(/^Bearer\s+/i, "");
    if (config.METRICS_BEARER_TOKEN && secureEqual(bearer, config.METRICS_BEARER_TOKEN)) {
      await next();
      return;
    }
    const user = await authService.resolveAuthorization(authorization);
    if (!matchesAny(user.permissions, "monitor:server:list")) throw new ForbiddenError();
    ctx.state.loginUser = user;
    await next();
  };
}

function secureEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}
