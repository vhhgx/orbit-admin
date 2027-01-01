import type { Middleware } from "koa";
import xss from "xss";

export const xssFilter: Middleware = async (ctx, next) => {
  const filteredMethod = ctx.method !== "GET" && ctx.method !== "DELETE";
  const filteredPath = /^\/(system|monitor|tool)\//.test(ctx.path) && ctx.path !== "/system/notice";
  if (filteredMethod && filteredPath) {
    const json = ctx.is("application/json") === "application/json";
    if (ctx.request.body) ctx.request.body = cleanXss(ctx.request.body, !json);
    const query = ctx.query as Record<string, unknown>;
    for (const [key, value] of Object.entries(query)) query[key] = cleanXss(value, true);
  }
  await next();
};

const options = {
  whiteList: { a: ["href", "target"], img: ["src", "width", "height", "alt"], b: [], strong: [], i: [], em: [] },
  stripIgnoreTag: true
};

export function cleanXss(value: unknown, trim = false): unknown {
  if (typeof value === "string") {
    const cleaned = xss(value, options);
    return trim ? cleaned.trim() : cleaned;
  }
  if (Array.isArray(value)) return value.map((item) => cleanXss(item, trim));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [String(cleanXss(key, trim)), cleanXss(item, trim)]));
}
