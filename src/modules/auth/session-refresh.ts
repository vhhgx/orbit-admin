import type { AppDependencies, LoginUser, UserRecord } from "../../types.js";
import { UserConstants } from "../../shared/constants.js";

export async function refreshUserSessions(deps: AppDependencies, userIds?: number[]): Promise<void> {
  const target = userIds ? new Set(userIds) : null;
  const keys = await deps.cache.keys("login_tokens:*");
  for (const key of keys) {
    const raw = await deps.cache.get(key);
    if (!raw) continue;
    const session = JSON.parse(raw) as LoginUser;
    if (target && !target.has(session.userId)) continue;
    const user = await deps.db<UserRecord>("sys_user").where({ user_id: session.userId, del_flag: "0", status: "0" }).first();
    if (!user) {
      await deps.cache.delete(key);
      continue;
    }
    session.user = user;
    session.deptId = user.dept_id === null ? null : Number(user.dept_id);
    if (session.userId === UserConstants.ADMIN_ID) {
      session.roles = ["admin"];
      session.permissions = ["*:*:*"];
    } else {
      const roles = await deps.db("sys_role as r").join("sys_user_role as ur", "ur.role_id", "r.role_id")
        .where({ "ur.user_id": session.userId, "r.status": "0", "r.del_flag": "0" }).distinct("r.role_key");
      const permissions = await deps.db("sys_menu as m")
        .join("sys_role_menu as rm", "rm.menu_id", "m.menu_id")
        .join("sys_user_role as ur", "ur.role_id", "rm.role_id")
        .join("sys_role as r", "r.role_id", "ur.role_id")
        .where({ "ur.user_id": session.userId, "m.status": "0", "r.status": "0", "r.del_flag": "0" })
        .whereNotNull("m.perms").whereNot("m.perms", "").distinct("m.perms");
      session.roles = roles.map((role) => String(role.role_key));
      session.permissions = permissions.map((menu) => String(menu.perms));
    }
    const ttl = await deps.cache.ttl(key);
    if (ttl > 0) await deps.cache.set(key, JSON.stringify(session), ttl);
  }
}

export async function invalidateUserSessions(deps: AppDependencies, userIds: number[]): Promise<void> {
  if (!userIds.length) return;
  const target = new Set(userIds);
  const keys = await deps.cache.keys("login_tokens:*");
  const matched: string[] = [];
  for (const key of keys) {
    const raw = await deps.cache.get(key);
    if (raw && target.has(Number((JSON.parse(raw) as LoginUser).userId))) matched.push(key);
  }
  if (matched.length) await deps.cache.delete(...matched);
}
