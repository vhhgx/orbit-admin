import { assertSeat } from "../hosting/policy.js";
import bcrypt from "bcryptjs";
import type { Knex } from "knex";
import { z } from "zod";
import type { AppDependencies, LoginUser, UserRecord } from "../../types.js";
import { AppError, ValidationError } from "../../shared/errors.js";
import { UserConstants } from "../../shared/constants.js";
import { applyOrder, applyPage, type PageQuery } from "../../shared/pagination.js";
import { resolveDataScope } from "../auth/data-scope.js";
import { RoleService } from "./role.service.js";
import { optionalEmail, optionalText, requiredText } from "../../shared/validation.js";
import { serializePost, serializeUser } from "../../shared/domain-serializers.js";

const userSchema = z.object({
  userId: z.coerce.number().int().optional(),
  deptId: z.coerce.number().int().nullable().optional(),
  userName: requiredText("用户账号不能为空", 30, "用户账号长度不能超过30个字符"),
  nickName: optionalText(30, "用户昵称长度不能超过30个字符").default(""),
  password: z.string().optional(),
  email: optionalEmail(50, "邮箱长度不能超过50个字符").default(""),
  phonenumber: optionalText(11, "手机号码长度不能超过11个字符").default(""),
  sex: z.string().optional().default("0"),
  status: z.string().optional().default("0"),
  remark: z.string().max(500).nullable().optional(),
  roleIds: z.array(z.coerce.number().int()).optional().default([]),
  postIds: z.array(z.coerce.number().int()).optional().default([])
});

type UserInput = z.infer<typeof userSchema>;

export interface UserListQuery extends PageQuery {
  pageNum: number;
  pageSize: number;
  userName?: string | undefined;
  phonenumber?: string | undefined;
  status?: string | undefined;
  deptId?: number | undefined;
  deptIds?: number[] | undefined;
  beginTime?: string | undefined;
  endTime?: string | undefined;
}

export class UserService {
  constructor(private readonly deps: AppDependencies) {}

  async list(query: UserListQuery, actor: LoginUser, permission = "system:user:list"): Promise<{ rows: unknown[]; total: number }> {
    const filters = { ...query };
    if (query.deptId) {
      const departments = await this.deps.db("sys_dept").where({ del_flag: "0" }).select("dept_id", "ancestors");
      filters.deptIds = departments
        .filter((dept) => Number(dept.dept_id) === query.deptId || String(dept.ancestors).split(",").map(Number).includes(query.deptId!))
        .map((dept) => Number(dept.dept_id));
    }
    const base = this.deps.db<UserRecord>("sys_user as u")
      .leftJoin("sys_dept as d", "d.dept_id", "u.dept_id")
      .where("u.del_flag", UserConstants.NOT_DELETED);
    applyUserFilters(base, filters);
    await this.applyDataScope(base, actor, permission);

    const countRow = await base.clone().clearSelect().clearOrder().countDistinct<{ total: number | string }>("u.user_id as total").first();
    const total = Number(countRow?.total ?? 0);
    const rows = await applyPage(base
      .select(...USER_LIST_COLUMNS)
      .modify((builder) => applyOrder(builder, query, { userId: "u.user_id", userName: "u.user_name", nickName: "u.nick_name", deptName: "d.dept_name", createTime: "u.create_time" }, "u.user_id")), query, total);
    return { rows: rows.map((row: Record<string, unknown>) => serializeUser(row, { dept: deptFromUserRow(row) })), total };
  }

  async detail(userId: number | undefined, actor: LoginUser): Promise<Record<string, unknown>> {
    const [roles, posts] = await Promise.all([
      new RoleService(this.deps).options(actor, "system:user:query"),
      this.deps.db("sys_post").orderBy("post_sort").select()
    ]);
    const result: Record<string, unknown> = {
      roles: userId === UserConstants.ADMIN_ID ? roles : withoutAdminRole(roles),
      posts: posts.map((post) => serializePost(post))
    };
    if (userId === undefined) return result;
    await this.assertUserDataScope(userId, actor, "system:user:query");
    const user = await this.findById(userId);
    if (!user) {
      throw new AppError('Cannot invoke "com.ruoyi.common.core.domain.entity.SysUser.getRoles()" because "sysUser" is null');
    }
    const [roleIds, postIds, userRoles] = await Promise.all([
      this.deps.db("sys_user_role").where({ user_id: userId }).pluck("role_id"),
      this.deps.db("sys_user_post").where({ user_id: userId }).pluck("post_id"),
      this.userRoles(userId)
    ]);
    result.data = serializeUser(user, { dept: deptFromUserRow(user), roles: userRoles });
    result.roleIds = roleIds.map(Number);
    result.postIds = postIds.map(Number);
    return result;
  }

  async create(input: unknown, actor: LoginUser, permission = "system:user:add"): Promise<number> {
    const data = userSchema.parse(input);
    if (!data.password) throw new ValidationError("用户密码不能为空");
    await this.assertDepartmentDataScope(data.deptId, actor, permission);
    await new RoleService(this.deps).assertRoleIdsDataScope(data.roleIds, actor, permission);
    await this.assertUnique(data, undefined, "新增");
    return this.deps.db.transaction(async (trx) => {
      await assertSeat(trx, this.deps.enterprise, data.status);
      const inserted = await trx("sys_user").insert({
        dept_id: data.deptId ?? null,
        user_name: data.userName,
        nick_name: data.nickName,
        email: data.email,
        phonenumber: data.phonenumber,
        sex: data.sex,
        avatar: "",
        password: await bcrypt.hash(data.password!, 10),
        status: data.status,
        del_flag: "0",
        create_by: actor.user.user_name,
        create_time: new Date(),
        remark: data.remark ?? null
      });
      const userId = Number(inserted[0]);
      await replaceAssignments(trx, userId, data.roleIds, data.postIds);
      return userId;
    });
  }

  async update(input: unknown, actor: LoginUser): Promise<number> {
    const data = userSchema.parse(input);
    if (data.userId === undefined) throw new ValidationError("用户ID不能为空");
    this.assertMutableUser(data.userId, actor);
    await this.assertUserDataScope(data.userId, actor, "system:user:edit");
    await this.assertDepartmentDataScope(data.deptId, actor, "system:user:edit");
    await new RoleService(this.deps).assertRoleIdsDataScope(data.roleIds, actor, "system:user:edit");
    await this.assertUnique(data, data.userId, "修改");
    return this.deps.db.transaction(async (trx) => {
      await assertSeat(trx, this.deps.enterprise, data.status, data.userId);
      const updated = await trx("sys_user").where({ user_id: data.userId }).update({
        dept_id: data.deptId ?? null,
        nick_name: data.nickName,
        email: data.email,
        phonenumber: data.phonenumber,
        sex: data.sex,
        status: data.status,
        update_by: actor.user.user_name,
        update_time: new Date(),
        remark: data.remark ?? null
      });
      await replaceAssignments(trx, data.userId!, data.roleIds, data.postIds);
      return Number(updated);
    });
  }

  async remove(userIds: number[], actor: LoginUser): Promise<number> {
    if (userIds.includes(actor.userId)) throw new AppError("当前用户不能删除");
    if (userIds.includes(UserConstants.ADMIN_ID)) throw new AppError("不允许删除超级管理员用户");
    for (const userId of userIds) await this.assertUserDataScope(userId, actor, "system:user:remove");
    return this.deps.db.transaction(async (trx) => {
      await trx("sys_user_role").whereIn("user_id", userIds).delete();
      await trx("sys_user_post").whereIn("user_id", userIds).delete();
      return Number(await trx("sys_user").whereIn("user_id", userIds).update({ del_flag: UserConstants.DELETED }));
    });
  }

  async resetPassword(userId: number, password: string, actor: LoginUser): Promise<number> {
    this.assertMutableUser(userId, actor);
    await this.assertUserDataScope(userId, actor, "system:user:resetPwd");
    return Number(await this.deps.db("sys_user").where({ user_id: userId }).update({
      password: await bcrypt.hash(password, 10),
      pwd_update_date: new Date(),
      update_by: actor.user.user_name,
      update_time: new Date()
    }));
  }

  async changeStatus(userId: number, status: string, actor: LoginUser): Promise<number> {
    this.assertMutableUser(userId, actor);
    await this.assertUserDataScope(userId, actor, "system:user:edit");
    return this.deps.db.transaction(async trx => {
      await assertSeat(trx, this.deps.enterprise, status, userId);
      return Number(await trx("sys_user").where({ user_id: userId }).update({
        status, update_by: actor.user.user_name, update_time: new Date()
      }));
    });
  }

  async authRoles(userId: number, actor: LoginUser): Promise<Record<string, unknown>> {
    const user = await this.findById(userId);
    const [roles, selected] = await Promise.all([
      new RoleService(this.deps).options(actor, "system:user:query"),
      this.deps.db("sys_user_role").where({ user_id: userId }).pluck("role_id")
    ]);
    const selectedSet = new Set(selected.map(Number));
    return {
      user: user ? serializeUser(user, { dept: deptFromUserRow(user), roles: (roles as Array<Record<string, unknown>>).filter((role) => selectedSet.has(Number(role.roleId))) }) : null,
      roles: (userId === UserConstants.ADMIN_ID ? roles as Array<Record<string, unknown>> : withoutAdminRole(roles))
        .map((role) => ({ ...role, flag: selectedSet.has(Number(role.roleId)) }))
    };
  }

  async assignRoles(userId: number, roleIds: number[], actor: LoginUser): Promise<void> {
    this.assertMutableUser(userId, actor);
    await this.assertUserDataScope(userId, actor, "system:user:edit");
    await new RoleService(this.deps).assertRoleIdsDataScope(roleIds, actor, "system:user:edit");
    await this.deps.db.transaction(async (trx) => {
      await trx("sys_user_role").where({ user_id: userId }).delete();
      if (roleIds.length) await trx("sys_user_role").insert(roleIds.map((roleId) => ({ user_id: userId, role_id: roleId })));
    });
  }

  async importRows(rows: Array<Record<string, string>>, updateSupport: boolean, actor: LoginUser, initPassword: string): Promise<string> {
    let successCount = 0;
    const successes: string[] = [];
    const failures: string[] = [];
    for (const [index, source] of rows.entries()) {
      const userName = source["登录名称"] || source["用户账号"] || source.userName || "";
      const nickName = source["用户名称"] || source["用户昵称"] || source.nickName || userName;
      try {
        if (!userName) throw new ValidationError("用户账号不能为空");
        const existing = await this.deps.db("sys_user").where({ user_name: userName, del_flag: "0" }).first();
        const input = {
          userName, nickName,
          deptId: optionalNumber(source["部门编号"] || source["部门ID"] || source.deptId),
          email: source["用户邮箱"] || source["邮箱"] || source.email || "",
          phonenumber: source["手机号码"] || source.phonenumber || "",
          sex: normalizeSex(source["用户性别"] || source["性别"] || source.sex),
          status: normalizeStatus(source["账号状态"] || source["状态"] || source.status)
        };
        if (!existing) {
          await this.create({ ...input, password: initPassword, roleIds: [], postIds: [] }, actor, "system:user:import");
          successes.push(`${successCount + 1}、账号 ${userName} 导入成功`);
        } else if (updateSupport) {
          this.assertMutableUser(Number(existing.user_id), actor);
          await this.assertUserDataScope(Number(existing.user_id), actor, "system:user:import");
          await this.assertDepartmentDataScope(input.deptId, actor, "system:user:import");
          await this.deps.db.transaction(async trx => {
            await assertSeat(trx, this.deps.enterprise, input.status, Number(existing.user_id));
            await trx("sys_user").where({ user_id: existing.user_id }).update({
            dept_id: existing.dept_id, nick_name: input.nickName, email: input.email,
            phonenumber: input.phonenumber, sex: input.sex, status: input.status,
            update_by: actor.user.user_name, update_time: new Date()
          });
          });
          successes.push(`${successCount + 1}、账号 ${userName} 更新成功`);
        } else {
          throw new AppError(`账号 ${userName} 已存在`);
        }
        successCount += 1;
      } catch (error) {
        failures.push(`${failures.length + 1}、账号 ${userName || `第${index + 2}行`} 导入失败：${error instanceof Error ? error.message : "导入失败"}`);
      }
    }
    if (failures.length) throw new AppError(`很抱歉，导入失败！共 ${failures.length} 条数据格式不正确，错误如下：<br/>${failures.join("<br/>")}`);
    return `恭喜您，数据已全部导入成功！共 ${successCount} 条，数据如下：<br/>${successes.join("<br/>")}`;
  }

  private async assertUnique(data: UserInput, ignoreUserId: number | undefined, action: "新增" | "修改"): Promise<void> {
    const checks: Array<[string, string, string]> = [
      ["user_name", data.userName, `${action}用户'${data.userName}'失败，登录账号已存在`],
      ["phonenumber", data.phonenumber, `${action}用户'${data.userName}'失败，手机号码已存在`],
      ["email", data.email, `${action}用户'${data.userName}'失败，邮箱账号已存在`]
    ];
    for (const [field, value, message] of checks) {
      if (!value) continue;
      const query = this.deps.db("sys_user").where(field, value).where("del_flag", "0");
      if (ignoreUserId !== undefined) query.whereNot("user_id", ignoreUserId);
      if (await query.first()) throw new AppError(message);
    }
  }

  private assertMutableUser(userId: number, _actor: LoginUser): void {
    if (userId === UserConstants.ADMIN_ID) {
      throw new AppError("不允许操作超级管理员用户");
    }
  }

  private async findById(userId: number): Promise<UserRecord | undefined> {
    return this.deps.db<UserRecord>("sys_user as u")
      .leftJoin("sys_dept as d", "d.dept_id", "u.dept_id")
      .select(...USER_DETAIL_COLUMNS)
      .where({ "u.user_id": userId, "u.del_flag": "0" })
      .first();
  }

  private userRoles(userId: number): Promise<Array<Record<string, unknown>>> {
    return this.deps.db("sys_role as r").join("sys_user_role as ur", "ur.role_id", "r.role_id")
      .select("r.role_id", "r.role_name", "r.role_key", "r.role_sort", "r.data_scope", "r.status")
      .where("ur.user_id", userId).orderBy("r.role_sort");
  }

  private async assertUserDataScope(userId: number, actor: LoginUser, permission: string): Promise<void> {
    if (actor.userId === UserConstants.ADMIN_ID) return;
    const scoped = this.deps.db("sys_user as u").leftJoin("sys_dept as d", "d.dept_id", "u.dept_id").where("u.user_id", userId);
    await this.applyDataScope(scoped, actor, permission);
    if (!(await scoped.first("u.user_id"))) throw new AppError("没有权限访问用户数据！");
  }

  private async applyDataScope(query: Knex.QueryBuilder, actor: LoginUser, permission: string): Promise<void> {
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

  private async assertDepartmentDataScope(deptId: number | null | undefined, actor: LoginUser, permission: string): Promise<void> {
    if (deptId === null || deptId === undefined || actor.userId === UserConstants.ADMIN_ID) return;
    const scope = await resolveDataScope(this.deps.db, actor, permission);
    if (scope.all || scope.departmentIds.includes(deptId)) return;
    throw new AppError("没有权限访问部门数据！");
  }

  private async invalidateUserSessions(userId: number): Promise<void> {
    const keys = await this.deps.cache.keys("login_tokens:*");
    const matched: string[] = [];
    for (const key of keys) {
      const raw = await this.deps.cache.get(key);
      if (raw && (JSON.parse(raw) as LoginUser).userId === userId) matched.push(key);
    }
    if (matched.length) await this.deps.cache.delete(...matched);
  }
}

function optionalNumber(value: string | undefined): number | undefined {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}
function normalizeSex(value: string | undefined): "0" | "1" | "2" {
  if (value === "女" || value === "1") return "1";
  if (value === "未知" || value === "2") return "2";
  return "0";
}
function normalizeStatus(value: string | undefined): "0" | "1" { return value === "停用" || value === "1" ? "1" : "0"; }

function applyUserFilters(query: Knex.QueryBuilder, filters: UserListQuery): void {
  if (filters.userName) query.where("u.user_name", "like", `%${filters.userName}%`);
  if (filters.phonenumber) query.where("u.phonenumber", "like", `%${filters.phonenumber}%`);
  if (filters.status) query.where("u.status", filters.status);
  if (filters.deptIds) query.whereIn("u.dept_id", filters.deptIds);
  if (filters.beginTime) query.where("u.create_time", ">=", filters.beginTime);
  if (filters.endTime) query.where("u.create_time", "<=", filters.endTime);
}

const USER_LIST_COLUMNS = [
  "u.user_id", "u.dept_id", "u.nick_name", "u.user_name", "u.email", "u.avatar", "u.phonenumber",
  "u.sex", "u.status", "u.del_flag", "u.login_ip", "u.login_date", "u.create_by", "u.create_time",
  "u.remark", "d.dept_name", "d.leader as dept_leader"
];

const USER_DETAIL_COLUMNS = [
  "u.user_id", "u.dept_id", "u.user_name", "u.nick_name", "u.email", "u.avatar", "u.phonenumber",
  "u.sex", "u.status", "u.del_flag", "u.login_ip", "u.login_date", "u.pwd_update_date", "u.create_by",
  "u.create_time", "u.update_by", "u.update_time", "u.remark", "d.parent_id as dept_parent_id",
  "d.ancestors as dept_ancestors", "d.dept_name", "d.order_num as dept_order_num", "d.leader as dept_leader",
  "d.status as dept_status"
];

function deptFromUserRow(value: object): Record<string, unknown> | null {
  const user = value as Record<string, unknown>;
  if (user.dept_id === null || user.dept_id === undefined) return null;
  return {
    dept_id: user.dept_id,
    parent_id: user.dept_parent_id,
    ancestors: user.dept_ancestors,
    dept_name: user.dept_name,
    order_num: user.dept_order_num,
    leader: user.dept_leader,
    status: user.dept_status
  };
}

function withoutAdminRole(roles: unknown[]): Array<Record<string, unknown>> {
  return (roles as Array<Record<string, unknown>>).filter((role) => Number(role.roleId) !== UserConstants.ADMIN_ROLE_ID);
}

async function replaceAssignments(
  trx: Knex.Transaction,
  userId: number,
  roleIds: number[],
  postIds: number[]
): Promise<void> {
  await Promise.all([
    trx("sys_user_role").where({ user_id: userId }).delete(),
    trx("sys_user_post").where({ user_id: userId }).delete()
  ]);
  if (roleIds.length) await trx("sys_user_role").insert(roleIds.map((roleId) => ({ user_id: userId, role_id: roleId })));
  if (postIds.length) await trx("sys_user_post").insert(postIds.map((postId) => ({ user_id: userId, post_id: postId })));
}
