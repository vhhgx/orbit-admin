import Router from "@koa/router";
import { z } from "zod";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { exportPage, getPage } from "../../shared/pagination.js";
import { success, successWith, table, toAjax } from "../../shared/response.js";
import { ValidationError } from "../../shared/errors.js";
import { UserService } from "./user.service.js";
import type { DeptService } from "./dept.service.js";
import type { File as FormidableFile } from "formidable";
import { readFile } from "node:fs/promises";
import { readExcel, writeExcel } from "../../shared/excel.js";
import { pathLong, pathLongArray, requestText } from "../../shared/request-parameters.js";

const idBody = z.object({ userId: z.coerce.number().int() });

export function createUserRouter(authService: AuthService, service: UserService, deptService?: DeptService): Router {
  const router = new Router({ prefix: "/system/user" });
  const auth = requireAuth(authService);

  router.get("/list", auth, hasPermission("system:user:list"), async (ctx) => {
    const page = getPage(ctx);
    const result = await service.list({
      ...page,
      ...(stringQuery(ctx.query.userName) ? { userName: stringQuery(ctx.query.userName) } : {}),
      ...(stringQuery(ctx.query.phonenumber) ? { phonenumber: stringQuery(ctx.query.phonenumber) } : {}),
      ...(stringQuery(ctx.query.status) ? { status: stringQuery(ctx.query.status) } : {}),
      ...(numberQuery(ctx.query.deptId) ? { deptId: numberQuery(ctx.query.deptId) } : {}),
      ...(stringQuery(ctx.query["params[beginTime]"]) ? { beginTime: stringQuery(ctx.query["params[beginTime]"]) } : {}),
      ...(stringQuery(ctx.query["params[endTime]"]) ? { endTime: stringQuery(ctx.query["params[endTime]"]) } : {})
    }, ctx.state.loginUser!, "system:user:list");
    ctx.body = table(result.rows, result.total);
  });

  router.post("/export", auth, hasPermission("system:user:export"), async (ctx) => {
    const result = await service.list({
      ...exportPage,
      userName: requestText(ctx, "userName"), phonenumber: requestText(ctx, "phonenumber"), status: requestText(ctx, "status"),
      deptId: positiveNumber(requestText(ctx, "deptId")), beginTime: requestText(ctx, "params[beginTime]"), endTime: requestText(ctx, "params[endTime]")
    }, ctx.state.loginUser!, "system:user:export");
    const rows = result.rows as Array<Record<string, unknown>>;
    await writeExcel(ctx, "用户数据", "用户数据", userColumns, rows.map((user) => ({
      ...user,
      deptName: (user.dept as Record<string, unknown> | undefined)?.deptName ?? "",
      deptLeader: (user.dept as Record<string, unknown> | undefined)?.leader ?? ""
    })));
  });

  router.post("/importTemplate", auth, async (ctx) => {
    await writeExcel(ctx, "用户导入模板", "用户数据", userImportColumns, []);
  });

  router.post("/importData", auth, hasPermission("system:user:import"), async (ctx) => {
    const files = ctx.request.files as Record<string, FormidableFile | FormidableFile[]> | undefined;
    const value = files?.file;
    const file = Array.isArray(value) ? value[0] : value;
    if (!file) throw new ValidationError("导入文件不能为空");
    const rows = await readExcel(await readFile(file.filepath));
    const initial = await ctx.deps.db("sys_config").where({ config_key: "sys.user.initPassword" }).first("config_value");
    const message = await service.importRows(rows, String((ctx.request.body as Record<string, unknown> | undefined)?.updateSupport) === "true", ctx.state.loginUser!, String(initial?.config_value ?? "123456"));
    ctx.body = success(undefined, message);
  });

  router.get("/deptTree", auth, hasPermission("system:user:list"), async (ctx) => {
    if (!deptService) throw new ValidationError("部门服务未配置");
    ctx.body = success(await deptService.tree(ctx.state.loginUser!, { deptName: stringQuery(ctx.query.deptName), status: stringQuery(ctx.query.status) }));
  });

  router.get("/authRole/:userId", auth, hasPermission("system:user:query"), async (ctx) => {
    ctx.body = successWith(await service.authRoles(pathLong(ctx.params.userId, "userId"), ctx.state.loginUser!));
  });

  router.put("/authRole", auth, hasPermission("system:user:edit"), async (ctx) => {
    const userId = numberQuery(ctx.query.userId) ?? numberForm(ctx.request.body, "userId");
    const roleIds = listQuery(ctx.query.roleIds) ?? listForm(ctx.request.body, "roleIds");
    if (!userId) throw new ValidationError("用户ID不能为空");
    await service.assignRoles(userId, roleIds, ctx.state.loginUser!);
    ctx.body = success();
  });

  router.put("/resetPwd", auth, hasPermission("system:user:resetPwd"), async (ctx) => {
    const body = z.object({ userId: z.coerce.number().int(), password: z.string() }).parse(ctx.request.body);
    ctx.body = toAjax(await service.resetPassword(body.userId, body.password, ctx.state.loginUser!));
  });

  router.put("/changeStatus", auth, hasPermission("system:user:edit"), async (ctx) => {
    const body = idBody.extend({ status: z.string() }).parse(ctx.request.body);
    ctx.body = toAjax(await service.changeStatus(body.userId, body.status, ctx.state.loginUser!));
  });

  router.get("/", auth, hasPermission("system:user:query"), async (ctx) => {
    ctx.body = successWith(await service.detail(undefined, ctx.state.loginUser!));
  });

  router.get("/:userId", auth, hasPermission("system:user:query"), async (ctx) => {
    ctx.body = successWith(await service.detail(pathLong(ctx.params.userId, "userId"), ctx.state.loginUser!));
  });

  router.post("/", auth, hasPermission("system:user:add"), async (ctx) => {
    ctx.body = toAjax(await service.create(ctx.request.body, ctx.state.loginUser!));
  });

  router.put("/", auth, hasPermission("system:user:edit"), async (ctx) => {
    ctx.body = toAjax(await service.update(ctx.request.body, ctx.state.loginUser!));
  });

  router.delete("/:userIds", auth, hasPermission("system:user:remove"), async (ctx) => {
    ctx.body = toAjax(await service.remove(pathLongArray(ctx.params.userIds, "userIds"), ctx.state.loginUser!));
  });

  return router;
}

export const userColumns = [
  { header: "用户序号", key: "userId", type: "numeric" as const, prompt: "用户编号" },
  { header: "登录名称", key: "userName" }, { header: "用户名称", key: "nickName" }, { header: "用户邮箱", key: "email" },
  { header: "手机号码", key: "phonenumber", type: "text" as const },
  { header: "用户性别", key: "sex", converter: { "0": "男", "1": "女", "2": "未知" } },
  { header: "账号状态", key: "status", converter: { "0": "正常", "1": "停用" } },
  { header: "最后登录IP", key: "loginIp" }, { header: "最后登录时间", key: "loginDate", width: 30, dateFormat: "yyyy-MM-dd HH:mm:ss" },
  { header: "部门名称", key: "deptName" }, { header: "部门负责人", key: "deptLeader" }
];
export const userImportColumns = [
  { header: "部门编号", key: "部门编号", type: "numeric" as const }, { header: "登录名称", key: "登录名称" }, { header: "用户名称", key: "用户名称" },
  { header: "用户邮箱", key: "用户邮箱" }, { header: "手机号码", key: "手机号码", type: "text" as const },
  { header: "用户性别", key: "用户性别", combo: ["男", "女", "未知"] }, { header: "账号状态", key: "账号状态", combo: ["正常", "停用"] }
];

function stringQuery(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function numberQuery(value: unknown): number | undefined {
  const raw = stringQuery(value);
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function positiveNumber(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function listQuery(value: unknown): number[] | undefined {
  const raw = stringQuery(value);
  return raw === undefined ? undefined : parseIds(raw);
}

function numberForm(body: unknown, key: string): number | undefined {
  if (!body || typeof body !== "object") return undefined;
  const value = Number((body as Record<string, unknown>)[key]);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

function listForm(body: unknown, key: string): number[] {
  if (!body || typeof body !== "object") return [];
  const value = (body as Record<string, unknown>)[key];
  if (Array.isArray(value)) return value.map(Number).filter((item) => Number.isInteger(item) && item > 0);
  return typeof value === "string" ? parseIds(value) : [];
}

function parseIds(value: string | undefined): number[] {
  return pathLongArray(value, "roleIds");
}
