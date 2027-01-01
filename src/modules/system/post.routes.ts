import Router from "@koa/router";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { exportPage, getPage } from "../../shared/pagination.js";
import { success, table, toAjax } from "../../shared/response.js";
import { PostService } from "./post.service.js";
import { writeExcel } from "../../shared/excel.js";
import { pathLong, pathLongArray, requestText } from "../../shared/request-parameters.js";

export function createPostRouter(authService: AuthService, service: PostService): Router {
  const router = new Router({ prefix: "/system/post" });
  router.use(requireAuth(authService));
  router.get("/list", hasPermission("system:post:list"), async (ctx) => {
    const result = await service.list({ ...getPage(ctx), postCode: text(ctx.query.postCode), postName: text(ctx.query.postName), status: text(ctx.query.status) });
    ctx.body = table(result.rows, result.total);
  });
  router.post("/export", hasPermission("system:post:export"), async (ctx) => {
    const result = await service.list({ ...exportPage, postCode: requestText(ctx, "postCode"), postName: requestText(ctx, "postName"), status: requestText(ctx, "status") });
    await writeExcel(ctx, "岗位数据", "岗位数据", [
      { header: "岗位序号", key: "postId", type: "numeric" }, { header: "岗位编码", key: "postCode" }, { header: "岗位名称", key: "postName" },
      { header: "岗位排序", key: "postSort" }, { header: "状态", key: "status", converter: { "0": "正常", "1": "停用" } }
    ], result.rows as Array<Record<string, unknown>>);
  });
  router.get("/optionselect", async (ctx) => { ctx.body = success(await service.options()); });
  router.get("/:postId", hasPermission("system:post:query"), async (ctx) => { ctx.body = success(await service.detail(pathLong(ctx.params.postId, "postId"))); });
  router.post("/", hasPermission("system:post:add"), async (ctx) => { ctx.body = toAjax(await service.create(ctx.request.body, ctx.state.loginUser!)); });
  router.put("/", hasPermission("system:post:edit"), async (ctx) => { ctx.body = toAjax(await service.update(ctx.request.body, ctx.state.loginUser!)); });
  router.delete("/:postIds", hasPermission("system:post:remove"), async (ctx) => { ctx.body = toAjax(await service.remove(pathLongArray(ctx.params.postIds, "postIds"))); });
  return router;
}

function text(value: unknown): string | undefined { return typeof value === "string" && value ? value : undefined; }
