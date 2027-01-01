import type { Middleware } from "koa";
import { ForbiddenError } from "../shared/errors.js";

export const refererFilter: Middleware = async (ctx, next) => {
  if (!ctx.deps.config.REFERER_ENABLED) {
    await next();
    return;
  }
  const referer = ctx.get("referer");
  if (referer) {
    let hostname = "";
    try { hostname = new URL(referer).hostname; } catch { throw new ForbiddenError("请求来源不在允许域名范围内"); }
    const allowed = ctx.deps.config.REFERER_ALLOWED_DOMAINS.split(",").map((item) => item.trim()).filter(Boolean);
    if (!allowed.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))) throw new ForbiddenError("请求来源不在允许域名范围内");
  }
  await next();
};
