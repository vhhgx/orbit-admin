import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";
import { rateLimit, repeatSubmit } from "../src/middleware/rate-limit.js";
import type { Context } from "koa";

describe("framework security middleware", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let token: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });
  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    http = request(createApp(deps).callback());
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
  });
  afterEach(async () => closeTestDependencies(deps));

  it("limits calls by user with the framework service-error message", async () => {
    const middleware = rateLimit({ count: 2, seconds: 10, scope: "user" });
    const context = middlewareContext(deps, { action: "list" });
    await middleware(context, async () => undefined);
    await middleware(context, async () => undefined);
    await expect(middleware(context, async () => undefined)).rejects.toThrow("访问过于频繁，请稍候再试");
  });

  it("blocks duplicate submissions and strips script content", async () => {
    const middleware = repeatSubmit(1000);
    const context = middlewareContext(deps, { username: "Alice" });
    await middleware(context, async () => undefined);
    await expect(middleware(context, async () => undefined)).rejects.toThrow("不允许重复提交，请稍候再试");
    await http.post("/system/post").set(auth()).send({ postCode: "secure", postName: "安全<script>alert(1)</script>", postSort: 10, status: "0" });
    expect((await deps.db("sys_post").where({ post_code: "secure" }).first()).post_name).toBe("安全alert(1)");

    await http.post("/system/post").set(auth()).type("form").send({ postCode: "form-xss", postName: "  岗位<script>x</script>  ", postSort: "11", status: "0" });
    expect((await deps.db("sys_post").where({ post_code: "form-xss" }).first()).post_name).toBe("岗位x");
  });

  it("enforces configured referer domains and standard security headers", async () => {
    deps.config.REFERER_ENABLED = true;
    deps.config.REFERER_ALLOWED_DOMAINS = "trusted.example";
    const blocked = await http.get("/health").set("Referer", "https://evil.example/page");
    expect(blocked.body).toMatchObject({ code: 403, msg: "请求来源不在允许域名范围内" });
    const allowed = await http.get("/health").set("Referer", "https://app.trusted.example/page");
    expect(allowed.body.code).toBe(200);
    expect(allowed.headers["x-content-type-options"]).toBe("nosniff");
  });
});

function middlewareContext(deps: AppDependencies, body: unknown): Context {
  return {
    deps,
    state: { loginUser: { userId: 1 } },
    ip: "127.0.0.1",
    method: "POST",
    path: "/framework-test",
    request: { body }
  } as unknown as Context;
}
