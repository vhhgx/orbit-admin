import Router from "@koa/router";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { ValidationError } from "../../shared/errors.js";

interface SampleUser {
  userId: number;
  username: string | null;
  password: string | null;
  mobile: string | null;
}

export function createTestRouter(authService: AuthService): Router {
  const router = new Router({ prefix: "/test/user" });
  const users = new Map<number, SampleUser>([
    [1, { userId: 1, username: "admin", password: "admin123", mobile: "15888888888" }],
    [2, { userId: 2, username: "ry", password: "admin123", mobile: "15666666666" }]
  ]);
  router.use(requireAuth(authService));
  router.get("/list", (ctx) => { ctx.body = result(200, "操作成功", [...users.values()]); });
  router.get("/:userId", (ctx) => {
    const user = users.get(integer(ctx.params.userId, "userId"));
    ctx.body = user ? result(200, "操作成功", user) : result(500, "用户不存在", null);
  });
  router.post("/save", (ctx) => {
    const user = sampleUser(ctx.request.body);
    if (user.userId === null) { ctx.body = result(500, "用户ID不能为空", null); return; }
    users.set(user.userId, { ...user, userId: user.userId });
    ctx.body = result(200, "操作成功", null);
  });
  router.put("/update", (ctx) => {
    const user = sampleUser(ctx.request.body);
    if (user.userId === null) { ctx.body = result(500, "用户ID不能为空", null); return; }
    if (!users.has(user.userId)) { ctx.body = result(500, "用户不存在", null); return; }
    users.delete(user.userId);
    users.set(user.userId, { ...user, userId: user.userId });
    ctx.body = result(200, "操作成功", null);
  });
  router.delete("/:userId", (ctx) => {
    const userId = integer(ctx.params.userId, "userId");
    if (!users.delete(userId)) { ctx.body = result(500, "用户不存在", null); return; }
    ctx.body = result(200, "操作成功", null);
  });
  return router;
}

function sampleUser(body: unknown): { userId: number | null; username: string | null; password: string | null; mobile: string | null } {
  const value = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const rawId = value.userId;
  const userId = rawId === undefined || rawId === null || rawId === "" ? null : integer(rawId, "userId");
  return {
    userId,
    username: nullableString(value.username),
    password: nullableString(value.password),
    mobile: nullableString(value.mobile)
  };
}

function nullableString(value: unknown): string | null { return value === undefined || value === null ? null : String(value); }

function integer(value: unknown, name: string): number {
  const parsed = typeof value === "string" && value !== "" ? Number(value) : typeof value === "number" ? value : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < -2147483648 || parsed > 2147483647) {
    throw new ValidationError(`请求参数类型不匹配，参数[${name}]要求类型为：'java.lang.Integer'，但输入值为：'${String(value ?? "")}'`);
  }
  return parsed;
}

function result(code: number, msg: string, data: unknown): { code: number; msg: string; data: unknown } { return { code, msg, data }; }
