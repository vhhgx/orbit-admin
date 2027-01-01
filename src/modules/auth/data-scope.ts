import { matchesAny } from "../../middleware/permission.js";
import { permissionList } from "./authority.js";
import type { Knex } from "knex";
import type { LoginUser } from "../../types.js";
import { UserConstants } from "../../shared/constants.js";

export interface DataScopeRole {
  roleId: number;
  dataScope: string;
  customDeptIds: number[];
}

export interface DepartmentNode {
  deptId: number;
  ancestors: string;
}

export interface DataScopeResult {
  all: boolean;
  departmentIds: number[];
  self: boolean;
}

export function computeDataScope(roles: DataScopeRole[], departments: DepartmentNode[], actor: Pick<LoginUser, "userId" | "deptId">): DataScopeResult {
  if (actor.userId === UserConstants.ADMIN_ID || roles.some((role) => role.dataScope === "1")) return { all: true, departmentIds: [], self: false };
  const departmentIds = new Set<number>();
  let self = false;
  for (const role of roles) {
    if (role.dataScope === "2") role.customDeptIds.forEach((deptId) => departmentIds.add(deptId));
    if (role.dataScope === "3" && actor.deptId !== null) departmentIds.add(actor.deptId);
    if (role.dataScope === "4" && actor.deptId !== null) {
      departmentIds.add(actor.deptId);
      departments.filter((dept) => dept.ancestors.split(",").map(Number).includes(actor.deptId!)).forEach((dept) => departmentIds.add(dept.deptId));
    }
    if (role.dataScope === "5") self = true;
  }
  return { all: false, departmentIds: [...departmentIds], self };
}

// Resolve all permissions for a single actor in one request. Never retain grants across requests.
export async function resolveDataScopes(db: Knex, actor: LoginUser, keys: (string | undefined)[]): Promise<DataScopeResult[]> {
  if (actor.userId === UserConstants.ADMIN_ID) return keys.map(() => ({ all: true, departmentIds: [], self: false }));
  const roleQuery = db("sys_role as r").join("sys_user_role as ur", "ur.role_id", "r.role_id")
    .where({ "ur.user_id": actor.userId, "r.status": "0", "r.del_flag": "0" }).select("r.role_id", "r.data_scope");
  if (actor.roleIds) roleQuery.whereIn("r.role_id", actor.roleIds);
  const rows = await roleQuery;
  const ids = rows.map(row => Number(row.role_id));
  const custom = rows.filter(row => row.data_scope === "2").map(row => Number(row.role_id));
  const permissions = new Map<number, string[]>();
  const included = new Map<number, number[]>();
  if (ids.length && keys.some(Boolean)) {
    const values = await db("sys_menu as m").join("sys_role_menu as rm", "rm.menu_id", "m.menu_id")
      .whereIn("rm.role_id", ids).where("m.status", "0").whereNotNull("m.perms").select("rm.role_id", "m.perms");
    for (const item of values) {
      const id = Number(item.role_id);
      const list = permissions.get(id) ?? [];
      list.push(item.perms);
      permissions.set(id, list);
    }
    for (const [id, values] of permissions) permissions.set(id, permissionList(values));
  }
  if (custom.length) {
    const assignments = await db("sys_role_dept").whereIn("role_id", custom).select("role_id", "dept_id");
    for (const item of assignments) {
      const id = Number(item.role_id);
      const list = included.get(id) ?? [];
      list.push(Number(item.dept_id));
      included.set(id, list);
    }
  }
  const roles = rows.map(row => ({
    roleId: Number(row.role_id), dataScope: String(row.data_scope), customDeptIds: included.get(Number(row.role_id)) ?? []
  }));
  const departments = !roles.some(role => role.dataScope === "4") ? [] :
    (await db("sys_dept").where({ del_flag: "0" }).select("dept_id", "ancestors"))
      .map((dept) => ({ deptId: Number(dept.dept_id), ancestors: String(dept.ancestors) }));
  return keys.map(key => computeDataScope(roles.filter(role => !key || matchesAny(permissions.get(role.roleId) ?? [], key)), departments, actor));
}

export async function resolveDataScope(db: Knex, actor: LoginUser, permission?: string): Promise<DataScopeResult> {
  return (await resolveDataScopes(db, actor, [permission]))[0]!;
}
