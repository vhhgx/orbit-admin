import { randomUUID } from "node:crypto";
import Router from "@koa/router";
import type { Context } from "koa";
import { CacheKeys } from "../../shared/constants.js";
import { success, successWith } from "../../shared/response.js";
import { requireAuth } from "../../middleware/auth.js";
import { createCaptcha } from "./captcha.js";
import { AuthService } from "./auth.service.js";
import type { ClientInfo } from "./auth.service.js";
import { configured, startLogin, completeLogin } from "../identity/oidc.js";
import Bowser from "bowser";

export function createAuthRouter(authService: AuthService): Router {
  const router = new Router();
  const authenticated = requireAuth(authService);

  const index = (ctx: Context) => {
    ctx.type = "text/plain";
    ctx.body = "欢迎使用RuoYi后台管理框架，当前版本：v3.9.2，请通过前端地址访问。";
  };
  router.get("/", index);
  router.all("/", authenticated, index);

  router.get("/captchaImage", async (ctx) => {
    const registerEnabled = await authService.registerEnabled();
    if (!(await authService.captchaEnabled())) {
      ctx.body = successWith({ captchaEnabled: false, registerEnabled });
      return;
    }
    const uuid = randomUUID().replaceAll("-", "");
    const captcha = createCaptcha(ctx.deps.config.CAPTCHA_TYPE);
    await ctx.deps.cache.set(CacheKeys.captcha(uuid), captcha.answer, 120);
    ctx.body = successWith({ captchaEnabled: true, registerEnabled, uuid, img: captcha.imageBase64 });
  });

  router.get("/auth/sso", ctx => { ctx.body = success({ enabled: configured(ctx.deps) }); });
  router.post("/auth/sso/start", async ctx => {
    ctx.set("Cache-Control", "no-store");
    ctx.body = success(await startLogin(ctx.deps));
  });
  router.post("/auth/sso/complete", async ctx => {
    ctx.set("Cache-Control", "no-store");
    ctx.body = successWith({ token: await completeLogin(ctx.deps, authService, clientInfo(ctx), ctx.request.body) });
  });

  router.post("/login", async (ctx) => {
    const token = await authService.login(ctx.request.body, clientInfo(ctx));
    ctx.body = successWith({ token });
  });

  router.post("/register", async (ctx) => {
    await authService.register(ctx.request.body, clientInfo(ctx));
    ctx.body = success();
  });

  router.post("/logout", authenticated, async (ctx) => {
    await authService.logout(ctx.state.loginUser!);
    ctx.body = success();
  });

  router.get("/getInfo", authenticated, async (ctx) => {
    ctx.body = successWith(await authService.getInfo(ctx.state.loginUser!));
  });

  router.get("/getRouters", authenticated, async (ctx) => {
    ctx.body = success(await authService.getRouters(ctx.state.loginUser!.userId, ctx.query.client === "atelier" ? "atelier" : "official", ctx.state.loginUser!.roleIds));
  });

  router.post("/unlockscreen", authenticated, async (ctx) => {
    const password = ctx.request.body && typeof ctx.request.body === "object" ? String((ctx.request.body as Record<string, unknown>).password ?? "") : "";
    await authService.unlock(password, ctx.state.loginUser!);
    ctx.body = success(undefined, "解锁成功");
  });

  return router;
}

function clientInfo(ctx: Context): ClientInfo {
  const userAgent = ctx.get("user-agent") || "Unknown";
  const parsed = Bowser.parse(userAgent.slice(0, 1024));
  return {
    ip: ctx.ip,
    userAgent,
    browser: [parsed.browser.name, parsed.browser.version].filter(Boolean).join(" ").slice(0, 50) || "Unknown",
    os: [parsed.os.name, parsed.os.version].filter(Boolean).join(" ").slice(0, 50) || "Unknown"
  };
}
