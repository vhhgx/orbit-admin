import Router from "@koa/router";
import type { File as FormidableFile } from "formidable";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { ValidationError } from "../../shared/errors.js";
import { error, success, successWith } from "../../shared/response.js";
import { ProfileService } from "./profile.service.js";

export function createProfileRouter(authService: AuthService, service: ProfileService): Router {
  const router = new Router({ prefix: "/system/user/profile" });
  router.use(requireAuth(authService));
  router.get("/", async (ctx) => { ctx.body = successWith(await service.get(ctx.state.loginUser!)); });
  router.put("/", async (ctx) => { ctx.body = await service.update(ctx.request.body, ctx.state.loginUser!) > 0 ? success() : error("修改个人信息异常，请联系管理员"); });
  router.put("/updatePwd", async (ctx) => { ctx.body = await service.updatePassword(ctx.request.body, ctx.state.loginUser!) > 0 ? success() : error("修改密码异常，请联系管理员"); });
  router.post("/avatar", async (ctx) => {
    const value = ctx.request.files && typeof ctx.request.files === "object" ? (ctx.request.files as Record<string, unknown>).avatarfile : undefined;
    const file = Array.isArray(value) ? value[0] : value;
    if (!file) throw new ValidationError("头像文件不能为空");
    if ((file as FormidableFile).size === 0) { ctx.body = error("上传图片异常，请联系管理员"); return; }
    const imgUrl = await service.avatar(file as FormidableFile, ctx.state.loginUser!);
    ctx.body = successWith({ imgUrl });
  });
  return router;
}
