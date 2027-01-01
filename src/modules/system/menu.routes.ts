import Router from "@koa/router";
import { z } from "zod";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { ValidationError } from "../../shared/errors.js";
import { success, successWith, toAjax } from "../../shared/response.js";
import { MenuService } from "./menu.service.js";
import { pathLong } from "../../shared/request-parameters.js";

export function createMenuRouter(authService: AuthService, service: MenuService): Router {
  const router = new Router({ prefix: "/system/menu" });
  const auth = requireAuth(authService);
  router.use(auth);

  router.get("/list", hasPermission("system:menu:list"), async (ctx) => {
    ctx.body = success(await service.list(ctx.state.loginUser!, { menuName: text(ctx.query.menuName), status: text(ctx.query.status) }));
  });
  router.get("/treeselect", async (ctx) => {
    ctx.body = success(await service.tree(ctx.state.loginUser!, { menuName: text(ctx.query.menuName), status: text(ctx.query.status) }));
  });
  router.get("/roleMenuTreeselect/:roleId", async (ctx) => {
    ctx.body = successWith(await service.roleTree(pathLong(ctx.params.roleId, "roleId"), ctx.state.loginUser!));
  });
  router.put("/updateSort", hasPermission("system:menu:edit"), async (ctx) => {
    const body = z.object({ menuIds: z.string(), orderNums: z.string() }).parse(ctx.request.body);
    await service.updateSort(body.menuIds.split(",").map(id), body.orderNums.split(",").map(number));
    ctx.body = success();
  });
  router.get("/:menuId", hasPermission("system:menu:query"), async (ctx) => {
    ctx.body = success(await service.detail(pathLong(ctx.params.menuId, "menuId")));
  });
  router.post("/", hasPermission("system:menu:add"), async (ctx) => {
    ctx.body = toAjax(await service.create(ctx.request.body, ctx.state.loginUser!));
  });
  router.put("/", hasPermission("system:menu:edit"), async (ctx) => {
    ctx.body = toAjax(await service.update(ctx.request.body, ctx.state.loginUser!));
  });
  router.delete("/:menuId", hasPermission("system:menu:remove"), async (ctx) => {
    ctx.body = toAjax(await service.remove(pathLong(ctx.params.menuId, "menuId")));
  });
  return router;
}

function text(value: unknown): string | undefined { return typeof value === "string" && value ? value : undefined; }
function number(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) throw new ValidationError("数字参数错误");
  return parsed;
}
function id(value: unknown): number {
  const parsed = number(value);
  if (parsed <= 0) throw new ValidationError("ID参数错误");
  return parsed;
}
