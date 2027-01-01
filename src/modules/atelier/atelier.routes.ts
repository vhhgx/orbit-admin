import Router from "@koa/router";
import { z } from "zod";
import type { AuthService } from "../auth/auth.service.js";
import type { AppDependencies } from "../../types.js";
import { requireAuth } from "../../middleware/auth.js";
import { success } from "../../shared/response.js";
import { permissionList } from "../auth/authority.js";
import { matchesAny } from "../../middleware/permission.js";
import { activeModules, modules, modulePreview, setModule, findModule } from "./modules.js";
import { readonlyMode } from "../hosting/policy.js";
import { exportSettings, previewSettings, publishSettings, undoSettings } from "../delivery/publish.js";
import { search } from "./search.js";
import { getViews, saveViews } from "./views.js";
import { explain, previewRole } from "./access.js";
import { bootstrapTeam, brandSchema, defaultBrand } from "./setup.js";
import { ownerOnly, readSetting, recordChange, writeSetting } from "./shared.js";

export function createAtelierRouter(deps: AppDependencies, auth: AuthService) {
  const router = new Router({ prefix: "/atelier" });
  const login = requireAuth(auth);
  router.get("/settings", login, ownerOnly, async ctx => {
    ctx.body = success(await exportSettings(deps));
  });
  router.post("/settings/preview", login, ownerOnly, async ctx => {
    ctx.body = success(await previewSettings(deps, ctx.request.body));
  });
  router.post("/settings/apply", login, ownerOnly, async ctx => {
    ctx.body = success(await publishSettings(deps, ctx.state.loginUser!, ctx.request.body));
  });
  router.post("/settings/undo", login, ownerOnly, async ctx => {
    ctx.body = success(await undoSettings(deps, ctx.state.loginUser!, ctx.request.body));
  });
  router.get("/search", login, async ctx => {
    ctx.body = success(await search(deps, ctx.state.loginUser!, ctx.query.q));
  });
  router.get("/brand", async (ctx) => {
    ctx.body = success(await readSetting(deps.db, "brand", defaultBrand));
  });
  router.put("/brand", login, ownerOnly, async (ctx) => {
    const { value, revision } = z.object({ value: brandSchema, revision: z.number().int().nonnegative() }).parse(ctx.request.body);
    await deps.db.transaction(async (db) => {
      await writeSetting(db, "brand", value, revision);
      await recordChange(db, ctx.state.loginUser!, "delivery", "brand", "更新品牌", value.name);
    });
    ctx.body = success({ value, revision: revision + 1 });
  });
  router.get("/team", login, ownerOnly, async (ctx) => {
    ctx.body = success(await readSetting(deps.db, "onboarding.team", null));
  });
  router.post("/team", login, ownerOnly, async (ctx) => {
    ctx.body = success(await bootstrapTeam(deps, ctx.state.loginUser!, ctx.request.body));
  });
  router.get("/views/:resource", login, async (ctx) => {
    ctx.body = success(await getViews(deps, ctx.state.loginUser!, String(ctx.params.resource)));
  });
  router.put("/views/:resource", login, async (ctx) => {
    ctx.body = success(await saveViews(deps, ctx.state.loginUser!, String(ctx.params.resource), ctx.request.body));
  });
  router.get("/access", login, ownerOnly, async (ctx) => {
    ctx.body = success(await explain(deps, ctx.query));
  });
  router.post("/role-preview", login, ownerOnly, async (ctx) => {
    ctx.body = success(await previewRole(deps, ctx.request.body));
  });
  router.get("/context", login, async (ctx) => {
    const actor = ctx.state.loginUser!;
    const active = (await activeModules(deps)).filter((mod) => matchesAny(actor.permissions, mod.prefix + ":list"));
    const assigned = actor.userId === 1 ? [] : await deps.db("sys_role as r").join("sys_role_menu as rm", "r.role_id", "rm.role_id")
      .join("sys_menu as m", "m.menu_id", "rm.menu_id").whereIn("r.role_id", actor.roleIds)
      .where("m.status", "0").whereNotNull("m.perms").select("r.role_name", "m.perms");
    const rolesFor = (prefix: string) => actor.userId === 1 ? ["主管理员"] :
      [...new Set(assigned.filter(row => permissionList([row.perms]).some(v => v.startsWith(prefix + ":") ||
        matchesAny([v], prefix + ":list"))).map(row => String(row.role_name)))];
    ctx.body = success({
      platform: !!deps.platform, rehearsal: deps.config.REHEARSAL_MODE,
      enterprise: deps.enterprise ? { id: deps.enterprise.id, name: deps.enterprise.name, readonly: readonlyMode(deps.enterprise) } : null,
      modules: active.map(({ id, title, path, prefix, component }) => ({ id, title, path, prefix, component, roles: rolesFor(prefix) }))
    });
  });
  router.get("/modules", login, ownerOnly, async (ctx) => {
    ctx.body = success(await Promise.all(modules.map((mod) => modulePreview(deps, mod))));
  });
  router.get("/modules/:id", login, ownerOnly, async (ctx) => {
    ctx.body = success(await modulePreview(deps, findModule(String(ctx.params.id))));
  });
  router.put("/modules/:id", login, ownerOnly, async (ctx) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(ctx.request.body);
    ctx.body = success(await setModule(deps, String(ctx.params.id), enabled, ctx.state.loginUser!));
  });
  return router;
}
