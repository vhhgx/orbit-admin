import type { Middleware } from "koa";

export const dateSerialization: Middleware = async (ctx, next) => {
  await next();
  ctx.body = serializeDates(ctx.body);
};

export function serializeDates<T>(value: T): T {
  if (value instanceof Date) return formatDate(value) as T;
  if (Array.isArray(value)) return value.map((item) => serializeDates(item)) as T;
  if (!value || typeof value !== "object") return value;
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serializeDates(item)])) as T;
}

function formatDate(date: Date): string {
  const china = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return `${china.getUTCFullYear()}-${pad(china.getUTCMonth() + 1)}-${pad(china.getUTCDate())} ${pad(china.getUTCHours())}:${pad(china.getUTCMinutes())}:${pad(china.getUTCSeconds())}`;
}

function pad(value: number): string { return String(value).padStart(2, "0"); }
