import type { Knex } from "knex";
import type { LoginUser, UserRecord } from "../../types.js";
import { UnauthorizedError } from "../../shared/errors.js";

export function permissionList(values: string[]) {
  return [...new Set(values.flatMap((value) => value.split(",").map((text) => text.trim()).filter(Boolean)))];
}

// New role assignments take effect at next sign-in. Revocations and disabled
// accounts are checked on each request, including long-lived worker operations.
export async function currentActor(db: Knex, id: number, roleLimit?: number[]): Promise<LoginUser> {
  const user = await db<UserRecord>("sys_user as u").leftJoin("sys_dept as d", "d.dept_id", "u.dept_id")
    .leftJoin("rh_identity as external", "external.user_id", "u.user_id")
    .where(q => q.whereNull("external.user_id").orWhere("external.disabled", false))
    .where({ "u.user_id": id, "u.status": "0", "u.del_flag": "0" }).select("u.*", "d.dept_name", "d.leader as dept_leader").first() as UserRecord;
  if (!user) throw new UnauthorizedError("成员已停用或不存在");
  const query = db("sys_role as r").join("sys_user_role as ur", "ur.role_id", "r.role_id")
    .where({ "ur.user_id": id, "r.status": "0", "r.del_flag": "0" });
  if (roleLimit) query.whereIn("r.role_id", roleLimit);
  const roles = id === 1 ? [{ role_id: 1, role_key: "admin" }] : await query.select("r.role_id", "r.role_key");
  const roleIds = roles.map((row) => Number(row.role_id));
  const values = id === 1 ? ["*:*:*"] : await db("sys_menu as m")
    .join("sys_role_menu as rm", "rm.menu_id", "m.menu_id")
    .whereIn("rm.role_id", roleIds).where("m.status", "0").whereNotNull("m.perms").pluck("m.perms");
  return {
    userId: id, deptId: user.dept_id === null ? null : Number(user.dept_id), user, roleIds,
    roles: roles.map((row) => String(row.role_key)), permissions: permissionList(values),
    token: "", loginTime: 0, expireTime: 0, ipaddr: "", loginLocation: "", browser: "", os: ""
  };
}
