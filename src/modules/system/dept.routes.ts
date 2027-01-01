import Router from "@koa/router";
import { z } from "zod";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { ValidationError } from "../../shared/errors.js";
import { success, toAjax } from "../../shared/response.js";
import { DeptService } from "./dept.service.js";
import { pathLong } from "../../shared/request-parameters.js";

export function createDeptRouter(authService: AuthService, service: DeptService): Router {
  const router = new Router({ prefix: "/system/dept" });
  router.use(requireAuth(authService));
  router.get("/list", hasPermission("system:dept:list"), async (ctx) => {
    ctx.body = success(await service.list(ctx.state.loginUser!, { deptName: text(ctx.query.deptName), status: text(ctx.query.status) }));
  });
  router.get("/list/exclude/:deptId", hasPermission("system:dept:list"), async (ctx) => {
    ctx.body = success(await service.exclude(pathLong(ctx.params.deptId, "deptId"), ctx.state.loginUser!));
  });
  router.put("/updateSort", hasPermission("system:dept:edit"), async (ctx) => {
    const body = z.object({ deptIds: z.string(), orderNums: z.string() }).parse(ctx.request.body);
    await service.updateSort(body.deptIds.split(",").map(id), body.orderNums.split(",").map(number));
    ctx.body = success();
  });
  router.get("/:deptId", hasPermission("system:dept:query"), async (ctx) => {
    ctx.body = success(await service.detail(pathLong(ctx.params.deptId, "deptId"), ctx.state.loginUser!));
  });
  router.post("/", hasPermission("system:dept:add"), async (ctx) => {
    ctx.body = toAjax(await service.create(ctx.request.body, ctx.state.loginUser!));
  });
  router.put("/", hasPermission("system:dept:edit"), async (ctx) => {
    ctx.body = toAjax(await service.update(ctx.request.body, ctx.state.loginUser!));
  });
  router.delete("/:deptId", hasPermission("system:dept:remove"), async (ctx) => {
    ctx.body = toAjax(await service.remove(pathLong(ctx.params.deptId, "deptId"), ctx.state.loginUser!));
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
