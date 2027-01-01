import { createHash } from "node:crypto";
import type { Middleware } from "koa";
import { AppError } from "../shared/errors.js";

export function rateLimit(options: { count?: number; seconds?: number; scope?: "ip" | "user" } = {}): Middleware {
  const limit = options.count ?? 100;
  const seconds = options.seconds ?? 60;
  const scope = options.scope ?? "ip";
  return async (ctx, next) => {
    const subject = scope === "user" ? String(ctx.state.loginUser?.userId ?? ctx.ip) : ctx.ip;
    const digest = createHash("sha256").update(`${ctx.method}:${ctx.path}:${subject}`).digest("hex");
    const key = `rate_limit:${digest}`;
    const current = await ctx.deps.cache.increment(key);
    if (current === 1) await ctx.deps.cache.expire(key, seconds);
    if (current > limit) throw new AppError("访问过于频繁，请稍候再试");
    await next();
  };
}

export function repeatSubmit(intervalMs = 5000): Middleware {
  return async (ctx, next) => {
    const subject = String(ctx.state.loginUser?.userId ?? ctx.ip);
    const content = JSON.stringify({ method: ctx.method, path: ctx.path, body: ctx.request.body ?? null });
    const digest = createHash("sha256").update(`${subject}:${content}`).digest("hex");
    const key = `repeat_submit:${digest}`;
    if (await ctx.deps.cache.exists(key)) throw new AppError("不允许重复提交，请稍候再试");
    await ctx.deps.cache.set(key, "1", Math.max(1, Math.ceil(intervalMs / 1000)));
    try {
      await next();
    } catch (error) {
      await ctx.deps.cache.delete(key);
      throw error;
    }
  };
}
