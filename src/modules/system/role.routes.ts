import Router from "@koa/router";
import { z } from "zod";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { exportPage, getPage } from "../../shared/pagination.js";
import { success, successWith, table, toAjax } from "../../shared/response.js";
import { RoleService } from "./role.service.js";
import { writeExcel } from "../../shared/excel.js";
import { pathLong, pathLongArray, requestText } from "../../shared/request-parameters.js";

export function createRoleRouter(authService: AuthService, service: RoleService): Router {
  const router = new Router({ prefix: "/system/role" });
  const auth = requireAuth(authService);

  router.get("/list", auth, hasPermission("system:role:list"), async (ctx) => {
    const page = getPage(ctx);
    const result = await service.list({
      ...page,
      roleName: text(ctx.query.roleName), roleKey: text(ctx.query.roleKey), status: text(ctx.query.status),
      beginTime: text(ctx.query["params[beginTime]"]), endTime: text(ctx.query["params[endTime]"])
    }, ctx.state.loginUser!, "system:role:list");
    ctx.body = table(result.rows, result.total);
  });

  router.post("/export", auth, hasPermission("system:role:export"), async (ctx) => {
    const result = await service.list({
      ...exportPage,
      roleName: requestText(ctx, "roleName"), roleKey: requestText(ctx, "roleKey"), status: requestText(ctx, "status"),
      beginTime: requestText(ctx, "params[beginTime]"), endTime: requestText(ctx, "params[endTime]")
    }, ctx.state.loginUser!, "system:role:export");
    await writeExcel(ctx, "角色数据", "角色数据", [
      { header: "角色序号", key: "roleId", type: "numeric" }, { header: "角色名称", key: "roleName" }, { header: "角色权限", key: "roleKey" },
      { header: "角色排序", key: "roleSort" },
      { header: "数据范围", key: "dataScope", converter: { "1": "所有数据权限", "2": "自定义数据权限", "3": "本部门数据权限", "4": "本部门及以下数据权限", "5": "仅本人数据权限" } },
      { header: "角色状态", key: "status", converter: { "0": "正常", "1": "停用" } }
    ], result.rows as Array<Record<string, unknown>>);
  });

  router.get("/optionselect", auth, hasPermission("system:role:query"), async (ctx) => {
    ctx.body = success(await service.options(ctx.state.loginUser!));
  });

  router.get("/authUser/allocatedList", auth, hasPermission("system:role:list"), async (ctx) => {
    const roleId = pathLong(ctx.query.roleId, "roleId");
    const result = await service.allocated(roleId, true, { ...getPage(ctx), userName: text(ctx.query.userName), phonenumber: text(ctx.query.phonenumber) }, ctx.state.loginUser!);
    ctx.body = table(result.rows, result.total);
  });

  router.get("/authUser/unallocatedList", auth, hasPermission("system:role:list"), async (ctx) => {
    const roleId = pathLong(ctx.query.roleId, "roleId");
    const result = await service.allocated(roleId, false, { ...getPage(ctx), userName: text(ctx.query.userName), phonenumber: text(ctx.query.phonenumber) }, ctx.state.loginUser!);
    ctx.body = table(result.rows, result.total);
  });

  router.put("/authUser/cancel", auth, hasPermission("system:role:edit"), async (ctx) => {
    const body = z.object({ roleId: z.coerce.number().int(), userId: z.coerce.number().int() }).parse(ctx.request.body);
    ctx.body = toAjax(await service.cancelUser(body.roleId, body.userId, ctx.state.loginUser!));
  });

  router.put("/authUser/cancelAll", auth, hasPermission("system:role:edit"), async (ctx) => {
    ctx.body = toAjax(await service.cancelUsers(pathLong(ctx.query.roleId, "roleId"), pathLongArray(ctx.query.userIds, "userIds"), ctx.state.loginUser!));
  });

  router.put("/authUser/selectAll", auth, hasPermission("system:role:edit"), async (ctx) => {
    ctx.body = toAjax(await service.selectUsers(pathLong(ctx.query.roleId, "roleId"), pathLongArray(ctx.query.userIds, "userIds"), ctx.state.loginUser!));
  });

  router.get("/deptTree/:roleId", auth, hasPermission("system:role:query"), async (ctx) => {
    ctx.body = successWith(await service.deptTree(pathLong(ctx.params.roleId, "roleId"), ctx.state.loginUser!));
  });

  router.put("/dataScope", auth, hasPermission("system:role:edit"), async (ctx) => {
    ctx.body = toAjax(await service.updateDataScope(ctx.request.body, ctx.state.loginUser!));
  });

  router.put("/changeStatus", auth, hasPermission("system:role:edit"), async (ctx) => {
    const body = z.object({ roleId: z.coerce.number().int(), status: z.string() }).parse(ctx.request.body);
    ctx.body = toAjax(await service.changeStatus(body.roleId, body.status, ctx.state.loginUser!));
  });

  router.get("/:roleId", auth, hasPermission("system:role:query"), async (ctx) => {
    ctx.body = success(await service.detail(pathLong(ctx.params.roleId, "roleId"), ctx.state.loginUser!));
  });

  router.post("/", auth, hasPermission("system:role:add"), async (ctx) => {
    ctx.body = toAjax(await service.create(ctx.request.body, ctx.state.loginUser!));
  });

  router.put("/", auth, hasPermission("system:role:edit"), async (ctx) => {
    ctx.body = toAjax(await service.update(ctx.request.body, ctx.state.loginUser!));
  });

  router.delete("/:roleIds", auth, hasPermission("system:role:remove"), async (ctx) => {
    ctx.body = toAjax(await service.remove(pathLongArray(ctx.params.roleIds, "roleIds"), ctx.state.loginUser!));
  });
  return router;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}
