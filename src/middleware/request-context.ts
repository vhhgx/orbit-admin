import { randomUUID } from "node:crypto";
import type { Middleware } from "koa";
import { observeFault } from "../modules/delivery/diagnostics.js";
import { trace } from "@opentelemetry/api";

export const requestContext: Middleware = async (ctx, next) => {
  const requestId = randomUUID();
  ctx.state.requestId = requestId;
  const traceId = trace.getActiveSpan()?.spanContext().traceId;
  if (traceId) {
    ctx.state.traceId = traceId;
    ctx.set("x-trace-id", traceId);
  }
  ctx.set("x-request-id", requestId);
  const start = performance.now();
  try {
    await next();
  } finally {
    const code = (ctx.body as { code?: unknown } | undefined)?.code;
    const elapsed = performance.now() - start;
    await observeFault(ctx, typeof code === "number" ? code : ctx.status, elapsed);
    ctx.deps.logger.info({
      requestId,
      traceId,
      method: ctx.method,
      path: ctx.path,
      status: ctx.status,
      durationMs: Math.round(elapsed * 100) / 100
    }, "request completed");
  }
};
