import { z } from "zod";
import type { AppDependencies } from "../../types.js";
import { matchesAny } from "../../middleware/permission.js";
import { currentActor, permissionList } from "../auth/authority.js";
import { resolveDataScope } from "../auth/data-scope.js";
import { AppError } from "../../shared/errors.js";
import { activeModules, modules } from "./modules.js";

export async function explain(deps: AppDependencies, input: unknown) {
  const query = z.object({
    account: z.string().trim().min(1).max(30),
    permission: z.string().trim().regex(/^[\w-]+(?::[\w-]+){2,5}$/)
  }).parse(input);
  const db = deps.db;
  const row = await db("sys_user").where({ user_name: query.account, del_flag: "0" }).first();
  if (!row) throw new AppError("未找到该登录账号");
  const id = Number(row.user_id);
  const perm = query.permission;
  const active = await activeModules(deps);
  const mod = modules.find((item) => perm.startsWith(item.prefix + ":"));
  const action = perm.slice(perm.lastIndexOf(":") + 1);
  const prefix = perm.slice(0, -action.length);
  const menuLabel = (name: string) => {
    // Older demo installs used the raw action key. Leave customized labels and stored menus intact.
    if (mod?.id === "customer" && name === "客户" + action && Object.hasOwn(mod.actions, action)) return "客户" + mod.actions[action];
    return name;
  };
  const roles = await db("sys_role as r").join("sys_user_role as ur", "ur.role_id", "r.role_id")
    .where({ "ur.user_id": id, "r.del_flag": "0" }).select("r.*");
  const menus = await db("sys_menu as m").join("sys_role_menu as rm", "rm.menu_id", "m.menu_id")
    .whereIn("rm.role_id", roles.map((role) => role.role_id)).select("m.*", "rm.role_id");
  const sources = roles.map(role => {
    const granted = menus.filter(m => m.role_id === role.role_id && matchesAny(permissionList([String(m.perms ?? "")]), perm));
    return {
      id: Number(role.role_id), label: role.role_name, active: role.status === "0",
      grants: id === 1 || (role.status === "0" && granted.some(m => m.status === "0")),
      paths: [...new Set(granted.map(m => menuLabel(m.menu_name) + (m.status === "0" ? "" : "（停用）")))],
      scope: String(role.data_scope)
    };
  });
  const actor = row.status === "0" ? await currentActor(db, id) : null;
  const allowed = !!actor && (!mod || active.includes(mod)) && matchesAny(actor.permissions, perm);
  const scope = allowed && actor ? await resolveDataScope(db, actor, perm) : null;
  const departments = scope?.departmentIds.length ? await db("sys_dept").whereIn("dept_id", scope.departmentIds).where("del_flag", "0").pluck("dept_name") : [];
  const parentMenus = new Set(menus.filter(m => m.menu_type === "F" && m.status === "0" &&
    actor?.roleIds.includes(Number(m.role_id)) && matchesAny(permissionList([String(m.perms ?? "")]), perm)).map(m => Number(m.parent_id)));
  const reason = !actor ? "账户已停用" : mod && !active.includes(mod) ? "企业未开通或已停用此模块"
    : !allowed ? "没有启用的角色授予该操作" : id === 1 ? "主管理员拥有全部已启用应用的操作权限" : "已通过角色获得该操作权限";
  return {
    id, name: row.nick_name, account: row.user_name, permission: perm, sources, allowed, reason,
    module: mod?.title || "系统", departments, all: !!scope?.all, self: !!scope?.self,
    applies: "按下次登录计算。已有角色的权限修改与撤销在下一次请求生效，新分配角色需重新登录。",
    pages: [...new Set(menus.filter(m => m.status === "0" && m.menu_type === "C" &&
      actor?.roleIds.includes(Number(m.role_id)) && (mod ? m.component === mod.component :
        parentMenus.has(Number(m.menu_id)) || permissionList([String(m.perms ?? "")]).some(key => key.startsWith(prefix)))).map(m => String(m.menu_name)))]
  };
}

export async function previewRole(deps: AppDependencies, input: unknown) {
  const target = z.object({
    roleId: z.coerce.number().int().positive().optional(),
    menuIds: z.array(z.coerce.number().int().positive()).max(10000),
    status: z.enum(["0", "1"])
  }).parse(input);
  const db = deps.db;
  const before = target.roleId ? await db("sys_role").where({ role_id: target.roleId, del_flag: "0" }).first() : null;
  if (target.roleId && !before) throw new AppError("角色不存在");
  const original = before ? await db("sys_role_menu").where("role_id", before.role_id).pluck("menu_id") : [];
  const selected = new Set(target.menuIds);
  const menuRows = await db("sys_menu").whereIn("menu_id", [...original, ...selected]).select("menu_id", "menu_name", "perms", "status");
  const grants = (ids: Set<number>, active: boolean) => new Set(active ? permissionList(menuRows
    .filter(m => ids.has(Number(m.menu_id)) && m.status === "0").map(m => String(m.perms ?? ""))) : []);
  const prior = grants(new Set(original.map(Number)), before?.status === "0");
  const next = grants(selected, target.status === "0");
  const added = [...next].filter(key => !prior.has(key));
  const removed = [...prior].filter(key => !next.has(key));
  const members = before ? await db("sys_user_role as ur").join("sys_user as u", "u.user_id", "ur.user_id")
    .where({ "ur.role_id": before.role_id, "u.del_flag": "0", "u.status": "0" }).whereNot("u.user_id", 1).pluck("u.user_id") : [];
  const otherRoles = await db("sys_user_role as ur").join("sys_role as r", "r.role_id", "ur.role_id")
    .join("sys_role_menu as rm", "rm.role_id", "r.role_id").join("sys_menu as m", "m.menu_id", "rm.menu_id")
    .whereIn("ur.user_id", members).where({ "r.status": "0", "r.del_flag": "0", "m.status": "0" })
    .whereNot("r.role_id", target.roleId ?? 0).whereNotNull("m.perms").select("ur.user_id", "m.perms");
  const other = new Map<number, string[]>();
  for (const row of otherRoles) {
    if (!other.has(row.user_id)) other.set(row.user_id, []);
    other.get(row.user_id)!.push(row.perms);
  }
  const affected = members.filter(id => {
    const granted = permissionList(other.get(id) ?? []);
    return [...added, ...removed].some(key => !matchesAny(granted, key));
  }).length;
  return { added, removed, members: members.length, affected };
}
