import Router from "@koa/router";
import { z } from "zod";
import { requireAuth } from "../../middleware/auth.js";
import { AppError, ForbiddenError } from "../../shared/errors.js";
import { success } from "../../shared/response.js";
import type { AppDependencies } from "../../types.js";
import type { AuthService } from "../auth/auth.service.js";
import { ownerOnly, recordChange, readSetting, writeSetting } from "../atelier/shared.js";
import { UserService } from "../system/user.service.js";
import { currentActor } from "../auth/authority.js";
import { hashInvite, newInvite } from "./hub.js";
import { listBills, issueBill, quote, receivePayment, reconcile } from "./billing.js";
import { readonlyMode, usage } from "./policy.js";

const invitation = z.object({
  userName: z.string().trim().min(3).max(30), nickName: z.string().trim().min(1).max(30),
  deptId: z.number().int().positive(), roleId: z.number().int().min(2)
});

async function checkTeam(deps: AppDependencies, dept: number, role: number) {
  if (!await deps.db("sys_dept").where({ dept_id: dept, del_flag: "0", status: "0" }).first()
    || !await deps.db("sys_role").where({ role_id: role, del_flag: "0", status: "0" }).whereNot("role_key", "admin").first()) {
    throw new AppError("部门或角色不可用，请联系管理员重新邀请");
  }
}

export function createHostingRouter(deps: AppDependencies, auth: AuthService) {
  const router = new Router();
  const login = requireAuth(auth);
  const hub = deps.platform;
  const e = deps.enterprise;
  router.get("/atelier/mode", ctx => { ctx.body = success({ enabled: !!hub || !!e, company: e?.id }); });
  if (hub) {
    router.get("/platform/tenants/:id/bills", login, ownerOnly, async ctx => {
      ctx.body = success(await listBills(deps.db, String(ctx.params.id)));
    });
    router.post("/platform/tenants/:id/quote", login, ownerOnly, async ctx => {
      ctx.body = success(await quote(deps, String(ctx.params.id), ctx.request.body));
    });
    router.post("/platform/tenants/:id/bills", login, ownerOnly, async ctx => {
      ctx.body = success(await issueBill(deps, ctx.state.loginUser!, String(ctx.params.id), ctx.request.body));
    });
    router.post("/platform/billing/callback", async ctx => {
      ctx.body = success(await receivePayment(deps, ctx.request.body, ctx.get("x-rh-signature")));
    });
    router.post("/platform/billing/:id/events", login, ownerOnly, async ctx => {
      ctx.body = success(await reconcile(deps, ctx.state.loginUser!, String(ctx.params.id), ctx.request.body));
    });
    router.get("/platform/tenants", login, ownerOnly, async ctx => { ctx.body = success(await hub.list()); });
    router.post("/platform/tenants", login, ownerOnly, async ctx => {
      ctx.body = success(await hub.create(ctx.request.body, ctx.state.loginUser!));
    });
    router.put("/platform/tenants/:id", login, ownerOnly, async ctx => {
      ctx.body = success(await hub.update(String(ctx.params.id), ctx.request.body, ctx.state.loginUser!));
    });
    router.post("/platform/tenants/:id/reissue", login, ownerOnly, async ctx => {
      ctx.body = success(await hub.reissue(String(ctx.params.id), ctx.state.loginUser!));
    });
    router.post("/platform/activate", async ctx => { ctx.body = success(await hub.activate(ctx.request.body)); });
    router.get("/platform/tenants/:id/diagnostics", login, ownerOnly, async ctx => {
      const tenant = hub.instance(String(ctx.params.id)).deps;
      const grant = await readSetting(tenant.db, "support.grant", { until: 0 });
      if (grant.value.until <= Date.now()) throw new ForbiddenError("尚未取得企业授权，或授权已到期");
      await recordChange(tenant.db, ctx.state.loginUser!, "support", "platform", "平台读取运行摘要");
      await recordChange(deps.db, ctx.state.loginUser!, "support", tenant.enterprise!.id, "读取授权摘要");
      ctx.body = success({
        until: grant.value.until, usage: await usage(tenant),
        schema: await tenant.db("app_migrations").orderBy("id").pluck("id"),
        modules: await tenant.db("rh_module").select("module_key", "enabled", "version"),
        failedTasks: Number((await tenant.db("sys_data_task").where({ status: "FAILED" }).count("* as n").first())?.n)
      });
    });
  }
  if (e) {
    router.get("/company/bills", login, ownerOnly, async ctx => { ctx.body = success(await deps.companyBills!()); });
    router.get("/company", login, ownerOnly, async ctx => {
      ctx.body = success({
        ...e, readonly: readonlyMode(e), usage: await usage(deps),
        support: await readSetting(deps.db, "support.grant", { until: 0 }),
        history: await deps.db("rh_change").where({ domain: "support" }).orderBy("id", "desc").limit(20),
        departments: await deps.db("sys_dept").where({ del_flag: "0", status: "0" }).select("dept_id as id", "dept_name as name"),
        roles: await deps.db("sys_role").where({ del_flag: "0", status: "0" }).whereNot("role_id", 1).whereNot("role_key", "admin")
          .select("role_id as id", "role_name as name")
      });
    });
    router.put("/company/support", login, ownerOnly, async ctx => {
      const { minutes, revision } = z.object({ minutes: z.number().int().min(0).max(60), revision: z.number().int().nonnegative() }).parse(ctx.request.body);
      const until = minutes ? Date.now() + minutes * 60000 : 0;
      await deps.db.transaction(async tx => {
        await writeSetting(tx, "support.grant", { until }, revision);
        await recordChange(tx, ctx.state.loginUser!, "support", "platform", minutes ? "授权平台读取运行摘要" : "撤销支持授权", minutes + " 分钟");
      });
      ctx.body = success({ until });
    });
    router.post("/company/invites", login, ownerOnly, async ctx => {
      const data = invitation.parse(ctx.request.body);
      await checkTeam(deps, data.deptId, data.roleId);
      if (await deps.db("sys_user").where({ user_name: data.userName, del_flag: "0" }).first()) throw new AppError("账号已被使用");
      const token = newInvite();
      const expiresAt = Date.now() + 86400000;
      await deps.db.transaction(async tx => {
        await tx("rh_invitation").where({ user_name: data.userName }).whereNull("used_at").delete();
        await tx("rh_invitation").insert({ token_hash: hashInvite(token), user_name: data.userName, nick_name: data.nickName,
          dept_id: data.deptId, role_id: data.roleId, expires_at: expiresAt });
        await recordChange(tx, ctx.state.loginUser!, "invitation", data.userName, "邀请加入企业");
      });
      ctx.body = success({ token, expiresAt, id: e.id });
    });
    router.post("/company/accept", async ctx => {
      const data = z.object({ token: z.string().length(32), password: z.string().min(12).max(20) }).parse(ctx.request.body);
      const result = await deps.db.transaction(async db => {
        const key = { token_hash: hashInvite(data.token) };
        const item = await db("rh_invitation").where(key).whereNull("used_at").where("expires_at", ">", Date.now()).first();
        if (!item) throw new ForbiddenError("邀请已失效或已使用");
        const scope = { ...deps, db };
        await checkTeam(scope, item.dept_id, item.role_id);
        const owner = await currentActor(db, 1);
        await new UserService(scope).create({
          userName: item.user_name, nickName: item.nick_name, password: data.password,
          deptId: item.dept_id, roleIds: [item.role_id]
        }, owner);
        await db("rh_invitation").where(key).update({ used_at: Date.now() });
        await recordChange(db, owner, "invitation", item.user_name, "成员已接受邀请");
        return { userName: item.user_name };
      });
      ctx.body = success(result);
    });
  }
  return router;
}
