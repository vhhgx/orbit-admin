import { ValidationError } from "./errors.js";
import type { Context } from "koa";

export function requestText(ctx: Context, name: string): string | undefined {
  const body = ctx.request.body;
  const bodyValue = body && typeof body === "object" ? (body as Record<string, unknown>)[name] : undefined;
  const value = bodyValue ?? ctx.query[name];
  return typeof value === "string" && value !== "" ? value : undefined;
}

export function pathLong(value: unknown, name: string): number {
  const parsed = typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(parsed)) throw typeMismatch(name, "java.lang.Long", value);
  return parsed;
}

export function pathLongArray(value: unknown, name: string): number[] {
  if (typeof value !== "string" || value === "") throw typeMismatch(name, "[Ljava.lang.Long;", value);
  const values = value.split(",");
  const parsed = values.map(Number);
  if (parsed.some((item) => !Number.isSafeInteger(item))) throw typeMismatch(name, "[Ljava.lang.Long;", value);
  return parsed;
}

function typeMismatch(name: string, requiredType: string, value: unknown): ValidationError {
  return new ValidationError(`请求参数类型不匹配，参数[${name}]要求类型为：'${requiredType}'，但输入值为：'${String(value ?? "")}'`);
}
