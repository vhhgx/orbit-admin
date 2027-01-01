import type { Knex } from "knex";
import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError, ValidationError } from "../../shared/errors.js";
import { UserConstants } from "../../shared/constants.js";
import { applyOrder, applyPage, type PageQuery } from "../../shared/pagination.js";
import { resolveDataScope } from "../auth/data-scope.js";
import { requiredInteger, requiredText } from "../../shared/validation.js";
import { serializeRole, serializeUser } from "../../shared/domain-serializers.js";

const roleSchema = z.object({
  roleId: z.coerce.number().int().optional(),
  roleName: requiredText("角色名称不能为空", 30, "角色名称长度不能超过30个字符"),
  roleKey: requiredText("权限字符不能为空", 100, "权限字符长度不能超过100个字符"),
  roleSort: requiredInteger("显示顺序不能为空"),
  dataScope: z.string().optional().default("1"),
  menuCheckStrictly: z.boolean().optional().default(true),
  deptCheckStrictly: z.boolean().optional().default(true),
  status: z.string().optional().default("0"),
  remark: z.string().max(500).nullable().optional(),
  menuIds: z.array(z.coerce.number().int()).optional().default([]),
  deptIds: z.array(z.coerce.number().int()).optional().default([])
});

export interface RoleListQuery extends PageQuery {
  pageNum: number;
  pageSize: number;
  roleName?: string | undefined;
  roleKey?: string | undefined;
  status?: string | undefined;
  beginTime?: string | undefined;
  endTime?: string | undefined;
}

export class RoleService {
  constructor(private readonly deps: AppDependencies) {}

  async list(filters: RoleListQuery, actor: LoginUser, permission = "system:role:list"): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db("sys_role as r")
      .leftJoin("sys_user_role as ur", "ur.role_id", "r.role_id")
      .leftJoin("sys_user as u", "u.user_id", "ur.user_id")
      .leftJoin("sys_dept as d", "d.dept_id", "u.dept_id")
      .where({ "r.del_flag": "0" });
    if (filters.roleName) query.where("r.role_name", "like", `%${filters.roleName}%`);
    if (filters.roleKey) query.where("r.role_key", "like", `%${filters.roleKey}%`);
    if (filters.status) query.where("r.status", filters.status);
    if (filters.beginTime) query.where("r.create_time", ">=", filters.beginTime);
    if (filters.endTime) query.where("r.create_time", "<=", filters.endTime);
    await this.applyListDataScope(query, actor, permission);
    const count = await query.clone().clearSelect().clearOrder().countDistinct<{ total: number | string }>("r.role_id as total").first();
    applyOrder(query, filters, { roleId: "r.role_id", roleName: "r.role_name", roleKey: "r.role_key", roleSort: "r.role_sort", createTime: "r.create_time" }, "r.role_sort");
    const total = Number(count?.total ?? 0);
    const rows = await applyPage(query.distinct(...ROLE_COLUMNS), filters, total);
    return { rows: rows.map(serializeRole), total };
  }

  async detail(roleId: number, actor: LoginUser): Promise<Record<string, unknown> | null> {
    await this.assertRoleDataScope(roleId, actor, "system:role:query");
    const role = await this.find(roleId);
    return role ? serializeRole(role) : null;
  }

  async create(input: unknown, actor: LoginUser): Promise<number> {
    const role = roleSchema.parse(input);
    await this.assertUnique(role.roleName, role.roleKey, undefined, "新增");
    const removed = await this.deps.db.transaction(async (trx) => {
      const ids = await trx("sys_role").insert({
        role_name: role.roleName,
        role_key: role.roleKey,
        role_sort: role.roleSort,
        data_scope: role.dataScope,
        menu_check_strictly: role.menuCheckStrictly,
        dept_check_strictly: role.deptCheckStrictly,
        status: role.status,
        del_flag: "0",
        create_by: actor.user.user_name,
        create_time: new Date(),
        remark: role.remark ?? null
      });
      const roleId = Number(ids[0]);
      await replaceRoleMenus(trx, roleId, role.menuIds);
      return roleId;
    });
    return Number(removed ?? 0);
  }

  async update(input: unknown, actor: LoginUser): Promise<number> {
    const role = roleSchema.parse(input);
    if (role.roleId === undefined) throw new ValidationError("角色ID不能为空");
    this.assertMutable(role.roleId);
    await this.assertRoleDataScope(role.roleId, actor, "system:role:edit");
    await this.assertUnique(role.roleName, role.roleKey, role.roleId, "修改");
    await this.deps.db.transaction(async (trx) => {
      await trx("sys_role").where({ role_id: role.roleId }).update({
        role_name: role.roleName,
        role_key: role.roleKey,
        role_sort: role.roleSort,
        menu_check_strictly: role.menuCheckStrictly,
        dept_check_strictly: role.deptCheckStrictly,
        status: role.status,
        update_by: actor.user.user_name,
        update_time: new Date(),
        remark: role.remark ?? null
      });
      await replaceRoleMenus(trx, role.roleId!, role.menuIds);
    });
    return role.menuIds.length || 1;
  }

  async updateDataScope(input: unknown, actor: LoginUser): Promise<number> {
    const body = z.object({
      roleId: z.coerce.number().int().positive(),
      dataScope: z.string(),
      deptIds: z.array(z.coerce.number().int()).optional().default([])
    }).parse(input);
    this.assertMutable(body.roleId);
    await this.assertRoleDataScope(body.roleId, actor, "system:role:edit");
    await this.deps.db.transaction(async (trx) => {
      await trx("sys_role").where({ role_id: body.roleId }).update({
        data_scope: body.dataScope,
        update_by: actor.user.user_name,
        update_time: new Date()
      });
      await trx("sys_role_dept").where({ role_id: body.roleId }).delete();
      if (body.dataScope === "2" && body.deptIds.length) {
        await trx("sys_role_dept").insert(body.deptIds.map((deptId) => ({ role_id: body.roleId, dept_id: deptId })));
      }
    });
    return body.dataScope === "2" ? body.deptIds.length || 1 : 1;
  }

  async changeStatus(roleId: number, status: string, actor: LoginUser): Promise<number> {
    this.assertMutable(roleId);
    await this.assertRoleDataScope(roleId, actor, "system:role:edit");
    return Number(await this.deps.db("sys_role").where({ role_id: roleId }).update({
      status,
      update_by: actor.user.user_name,
      update_time: new Date()
    }));
  }

  async remove(roleIds: number[], actor: LoginUser): Promise<number> {
    for (const roleId of roleIds) {
      this.assertMutable(roleId);
      await this.assertRoleDataScope(roleId, actor, "system:role:remove");
      const role = await this.find(roleId);
      if (!role) continue;
      const count = await this.deps.db("sys_user_role").where({ role_id: roleId }).count<{ count: number | string }>("user_id as count").first();
      if (Number(count?.count ?? 0) > 0) throw new AppError(`${role.role_name}已分配,不能删除`);
    }
    const removed = await this.deps.db.transaction(async (trx) => {
      await Promise.all([
        trx("sys_role_menu").whereIn("role_id", roleIds).delete(),
        trx("sys_role_dept").whereIn("role_id", roleIds).delete()
      ]);
      return trx("sys_role").whereIn("role_id", roleIds).update({ del_flag: "2", update_by: actor.user.user_name, update_time: new Date() });
    });
    return Number(removed ?? 0);
  }

  async options(actor: LoginUser, permission = "system:role:query"): Promise<unknown[]> {
    const query = this.roleScopeQuery().where({ "r.del_flag": "0" }).orderBy("r.role_sort");
    await this.applyListDataScope(query, actor, permission);
    return (await query.distinct(...ROLE_COLUMNS)).map((role) => serializeRole(role));
  }

  async allocated(roleId: number, allocated: boolean, filters: PageQuery & { userName?: string | undefined; phonenumber?: string | undefined }, actor: LoginUser): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db("sys_user as u").leftJoin("sys_dept as d", "d.dept_id", "u.dept_id").where({ "u.del_flag": "0" });
    if (allocated) {
      query.join("sys_user_role as ur", "ur.user_id", "u.user_id").where("ur.role_id", roleId);
    } else {
      query.whereNotExists(this.deps.db("sys_user_role as ur").select(1).whereRaw("ur.user_id = u.user_id").where("ur.role_id", roleId));
    }
    if (filters.userName) query.where("u.user_name", "like", `%${filters.userName}%`);
    if (filters.phonenumber) query.where("u.phonenumber", "like", `%${filters.phonenumber}%`);
    await this.applyUserDataScope(query, actor, "system:role:list");
    const count = await query.clone().clearSelect().clearOrder().countDistinct<{ total: number | string }>("u.user_id as total").first();
    applyOrder(query, filters, { userId: "u.user_id", userName: "u.user_name", nickName: "u.nick_name", deptName: "d.dept_name", createTime: "u.create_time" }, "u.user_id");
    const total = Number(count?.total ?? 0);
    const rows = await applyPage(query.select("u.user_id", "u.dept_id", "u.user_name", "u.nick_name", "u.email", "u.phonenumber", "u.status", "u.create_time"), filters, total);
    return { rows: rows.map((row: Record<string, unknown>) => serializeUser(row, { dept: { dept_id: row.dept_id } })), total };
  }

  async cancelUser(roleId: number, userId: number, actor: LoginUser): Promise<number> {
    void actor;
    return Number(await this.deps.db("sys_user_role").where({ role_id: roleId, user_id: userId }).delete());
  }

  async cancelUsers(roleId: number, userIds: number[], actor: LoginUser): Promise<number> {
    void actor;
    return Number(await this.deps.db("sys_user_role").where({ role_id: roleId }).whereIn("user_id", userIds).delete());
  }

  async selectUsers(roleId: number, userIds: number[], actor: LoginUser): Promise<number> {
    await this.assertRoleDataScope(roleId, actor, "system:role:edit");
    const existing = await this.deps.db("sys_user_role").where({ role_id: roleId }).whereIn("user_id", userIds).pluck("user_id");
    const existingSet = new Set(existing.map(Number));
    const pending = userIds.filter((userId) => !existingSet.has(userId));
    if (pending.length) await this.deps.db("sys_user_role").insert(pending.map((userId) => ({ role_id: roleId, user_id: userId })));
    return pending.length;
  }

  async deptTree(roleId: number, actor: LoginUser): Promise<Record<string, unknown>> {
    const departmentQuery = this.deps.db("sys_dept as d").where({ "d.del_flag": "0" });
    const scope = await resolveDataScope(this.deps.db, actor, "system:role:query");
    if (!scope.all) {
      if (scope.departmentIds.length) departmentQuery.whereIn("d.dept_id", scope.departmentIds);
      else departmentQuery.whereRaw("1 = 0");
    }
    const [departments, checked, role] = await Promise.all([
      departmentQuery.select("d.*").orderBy([{ column: "d.parent_id" }, { column: "d.order_num" }]),
      this.deps.db("sys_role_dept").where({ role_id: roleId }).pluck("dept_id"),
      this.deps.db("sys_role").where({ role_id: roleId }).first("dept_check_strictly")
    ]);
    let checkedKeys = checked.map(Number);
    if (role?.dept_check_strictly) {
      const assigned = new Set(checkedKeys);
      const parentIds = await this.deps.db("sys_dept").whereIn("dept_id", checkedKeys).pluck("parent_id");
      const assignedParents = new Set(parentIds.map(Number).filter((parentId) => assigned.has(parentId)));
      checkedKeys = checkedKeys.filter((deptId) => !assignedParents.has(deptId));
    }
    return { checkedKeys, depts: buildTreeSelect(departments, "dept_id", "parent_id", "dept_name") };
  }

  private async assertUnique(roleName: string, roleKey: string, ignoreId: number | undefined, action: "新增" | "修改"): Promise<void> {
    const nameQuery = this.deps.db("sys_role").where({ role_name: roleName, del_flag: "0" });
    const keyQuery = this.deps.db("sys_role").where({ role_key: roleKey, del_flag: "0" });
    if (ignoreId) { nameQuery.whereNot("role_id", ignoreId); keyQuery.whereNot("role_id", ignoreId); }
    if (await nameQuery.first()) throw new AppError(`${action}角色'${roleName}'失败，角色名称已存在`);
    if (await keyQuery.first()) throw new AppError(`${action}角色'${roleName}'失败，角色权限已存在`);
  }

  private assertMutable(roleId: number): void {
    if (roleId === UserConstants.ADMIN_ROLE_ID) throw new AppError("不允许操作超级管理员角色");
  }

  async assertRoleIdsDataScope(roleIds: number[], actor: LoginUser, permission: string): Promise<void> {
    for (const roleId of roleIds) await this.assertRoleDataScope(roleId, actor, permission);
  }

  private async assertRoleDataScope(roleId: number, actor: LoginUser, permission: string): Promise<void> {
    if (actor.userId === UserConstants.ADMIN_ID) return;
    const query = this.roleScopeQuery().where("r.role_id", roleId);
    await this.applyListDataScope(query, actor, permission);
    if (!(await query.first("r.role_id"))) throw new AppError("没有权限访问角色数据！");
  }

  private async applyListDataScope(query: Knex.QueryBuilder, actor: LoginUser, permission: string): Promise<void> {
    const scope = await resolveDataScope(this.deps.db, actor, permission);
    if (scope.all) return;
    if (scope.departmentIds.length) query.whereIn("d.dept_id", scope.departmentIds);
    else query.whereRaw("1 = 0");
  }

  private async applyUserDataScope(query: Knex.QueryBuilder, actor: LoginUser, permission: string): Promise<void> {
    const scope = await resolveDataScope(this.deps.db, actor, permission);
    if (scope.all) return;
    query.where((builder) => {
      if (scope.departmentIds.length) builder.whereIn("u.dept_id", scope.departmentIds);
      if (scope.self) {
        if (scope.departmentIds.length) builder.orWhere("u.user_id", actor.userId);
        else builder.where("u.user_id", actor.userId);
      }
      if (!scope.departmentIds.length && !scope.self) builder.whereRaw("1 = 0");
    });
  }

  private roleScopeQuery(): Knex.QueryBuilder {
    return this.deps.db("sys_role as r")
      .leftJoin("sys_user_role as ur", "ur.role_id", "r.role_id")
      .leftJoin("sys_user as u", "u.user_id", "ur.user_id")
      .leftJoin("sys_dept as d", "d.dept_id", "u.dept_id");
  }

  private find(roleId: number): Promise<Record<string, unknown> | undefined> {
    return this.deps.db("sys_role as r").select(...ROLE_COLUMNS).where({ "r.role_id": roleId, "r.del_flag": "0" }).first();
  }

}

const ROLE_COLUMNS = [
  "r.role_id", "r.role_name", "r.role_key", "r.role_sort", "r.data_scope",
  "r.menu_check_strictly", "r.dept_check_strictly", "r.status", "r.del_flag",
  "r.create_time", "r.remark"
];

async function replaceRoleMenus(trx: Knex.Transaction, roleId: number, menuIds: number[]): Promise<void> {
  await trx("sys_role_menu").where({ role_id: roleId }).delete();
  if (menuIds.length) await trx("sys_role_menu").insert(menuIds.map((menuId) => ({ role_id: roleId, menu_id: menuId })));
}

export function buildTreeSelect(
  rows: Array<Record<string, unknown>>,
  idKey: string,
  parentKey: string,
  labelKey: string
): Array<Record<string, unknown>> {
  const byParent = new Map<number, Array<Record<string, unknown>>>();
  const ids = new Set(rows.map((row) => Number(row[idKey])));
  for (const row of rows) {
    const parent = Number(row[parentKey]);
    const values = byParent.get(parent) ?? [];
    values.push(row);
    byParent.set(parent, values);
  }
  const build = (row: Record<string, unknown>): Record<string, unknown> => {
    const children = (byParent.get(Number(row[idKey])) ?? []).map(build);
    return { id: Number(row[idKey]), label: String(row[labelKey]), disabled: idKey === "dept_id" ? row.status === "1" : false, ...(children.length ? { children } : {}) };
  };
  return rows
    .filter((row) => Number(row[parentKey]) === 0 || !ids.has(Number(row[parentKey])))
    .map(build);
}
