import type { Knex } from "knex";
import type { Middleware } from "koa";
import type { AppDependencies, LoginUser } from "../../types.js";
import { extensions } from "../../extensions/index.js";
import { AppError, ForbiddenError, ValidationError } from "../../shared/errors.js";
import { menuPath } from "../../shared/page-catalog.js";
import { customerModule } from "../business/customer.module.js";
import type { BusinessModule } from "./module-types.js";
import { recordChange } from "./shared.js";

export const modules = [customerModule, ...extensions];
for (const field of ["id", "path", "component", "prefix", "endpoint", "table"] as const) {
  if (new Set(modules.map((item) => item[field])).size !== modules.length) throw new Error(`业务模块注册冲突，检查 ${field}`);
}

export function findModule(id: string) {
  const item = modules.find((entry) => entry.id === id);
  if (!item) throw new ValidationError("业务模块尚未注册，请先安装对应代码并重新构建");
  return item;
}

export async function activeModules(deps: AppDependencies) {
  const keys = new Set(await deps.db("rh_module").where({ enabled: true }).pluck("module_key"));
  return modules.filter((item) => keys.has(item.id) && entitled(deps, item.id));
}

function entitled(deps: AppDependencies, id: string) {
  return !deps.enterprise || deps.enterprise.modules.some(key => key === id);
}

export async function assertModule(deps: AppDependencies, id: string) {
  if (!entitled(deps, id)) throw new ForbiddenError("企业尚未开通此应用");
  const item = await deps.db("rh_module").where({ module_key: id, enabled: true }).first();
  if (!item) throw new ForbiddenError("应用未安装或已停用，请联系管理员");
}

export function moduleGuard(id: string): Middleware {
  return async (ctx, next) => {
    await assertModule(ctx.deps, id);
    await next();
  };
}

export async function modulePreview(deps: AppDependencies, item: BusinessModule) {
  const db = deps.db;
  const { id, title, version, endpoint, path, component, table, description, ownership, prefix, actions, dependencies } = item;
  const installed = await db("rh_module").where({ module_key: id }).first();
  const enabled = !!installed?.enabled;
  const opened = entitled(deps, id);
  const conflicts: string[] = [];
  if (!opened) conflicts.push("当前套餐没有开通此模块");
  const active = await activeModules(deps);
  for (const dep of dependencies) if (!active.some((mod) => mod.id === dep)) conflicts.push("请先启用依赖模块 " + dep);
  const menus = await db("sys_menu").whereIn("menu_type", ["M", "C"]).select(
    "menu_id as menuId", "parent_id as parentId", "menu_name as name", "component", "path"
  );
  const occupied = menus.find((row) => menuPath(row, menus).toLowerCase() === path.toLowerCase() && row.component !== component);
  if (occupied) conflicts.push(`路径已被“${occupied.name}”占用，请先修改菜单地址`);
  if (item.inspect) conflicts.push(...await item.inspect(db));
  const inFlight = enabled && item.inFlight ? await item.inFlight(db) : 0;
  const dependents = active.filter((mod) => mod.dependencies.includes(id)).map((mod) => mod.title);
  return {
    id, title, version, endpoint, path, component, table, description, ownership, dependencies, prefix, actions, enabled,
    entitled: opened, installedVersion: installed?.version ?? null, conflicts, inFlight, dependents,
    updatedAt: installed?.updated_at ?? null, updatedBy: installed?.updated_by ?? null
  };
}

async function installMenus(db: Knex, item: BusinessModule, actor: LoginUser) {
  const stamp = { create_by: actor.user.user_name, create_time: new Date(), status: "0", visible: "0" };
  let page = await db("sys_menu").where({ component: item.component, menu_type: "C" }).first();
  if (!page) {
    let root = await db("sys_menu").where({ parent_id: 0, menu_type: "M" }).whereIn("path", ["/business", "business"]).first();
    if (!root) {
      const [menuId] = await db("sys_menu").insert({
        ...stamp, menu_name: "业务应用", parent_id: 0, order_num: 5, path: "/business", menu_type: "M", icon: "compass",
        publish_target: "atelier"
      });
      root = { menu_id: menuId };
    }
    const [pageId] = await db("sys_menu").insert({
      ...stamp, menu_name: item.title, parent_id: root.menu_id, order_num: 1, path: item.path.replace(/^\/business\//, ""),
      menu_type: "C", component: item.component, perms: item.prefix + ":list", icon: "boxes", publish_target: "atelier"
    });
    page = { menu_id: pageId };
  }
  for (const [index, [action, label]] of Object.entries(item.actions).entries()) {
    const perms = item.prefix + ":" + action;
    if (await db("sys_menu").where({ perms }).first()) continue;
    await db("sys_menu").insert({
      ...stamp, menu_name: (item.title + label).slice(0, 50), parent_id: page.menu_id,
      order_num: index + 1, path: "#", menu_type: "F", perms, icon: "#", publish_target: "atelier"
    });
  }
}

export async function setModule(deps: AppDependencies, id: string, enabled: boolean, actor: LoginUser) {
  const item = findModule(id);
  const before = await modulePreview(deps, item);
  if (enabled && before.conflicts.length) throw new AppError(before.conflicts.join("，"));
  if (!enabled && !before.installedVersion) throw new AppError("该模块尚未安装");
  // DDL is deliberately outside the data transaction. A failed migration never publishes a menu.
  if (enabled && item.install) await item.install(deps.db);
  await deps.db.transaction(async (trx) => {
    if (trx.client.config.client === "mysql2") await trx("rh_module").forUpdate().select("module_key");
    const check = await modulePreview({ ...deps, db: trx }, item);
    if (!enabled && check.inFlight) throw new AppError(`还有 ${check.inFlight} 项在途业务，请先处理`);
    if (!enabled && check.dependents.length) throw new AppError("请先停用 " + check.dependents.join("、"));
    if (enabled && check.conflicts.length) throw new AppError(check.conflicts.join("，"));
    if (enabled) await installMenus(trx, item, actor);
    const data = { module_key: id, version: item.version, enabled, updated_by: actor.user.user_name, updated_at: new Date() };
    await trx("rh_module").insert(data).onConflict("module_key").merge();
    await recordChange(trx, actor, "module", id, enabled ? "启用" : "停用", item.version);
  });
  return modulePreview(deps, item);
}
