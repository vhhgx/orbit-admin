import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError, ValidationError } from "../../shared/errors.js";
import { UserConstants } from "../../shared/constants.js";
import { buildTreeSelect } from "./role.service.js";
import { resolveDataScope } from "../auth/data-scope.js";
import { optionalEmail, requiredInteger, requiredText } from "../../shared/validation.js";
import { serializeDept } from "../../shared/domain-serializers.js";

const deptSchema = z.object({
  deptId: z.coerce.number().int().optional(),
  parentId: z.coerce.number().int().min(0).optional().default(0),
  deptName: requiredText("部门名称不能为空", 30, "部门名称长度不能超过30个字符"),
  orderNum: requiredInteger("显示顺序不能为空"),
  leader: z.string().max(20).nullable().optional(),
  phone: z.string().max(11, "联系电话长度不能超过11个字符").nullable().optional(),
  email: optionalEmail(50, "邮箱长度不能超过50个字符").nullable(),
  status: z.string().optional().default("0")
});

type DeptInput = z.infer<typeof deptSchema>;

export class DeptService {
  constructor(private readonly deps: AppDependencies) {}

  async list(actor: LoginUser, filters: { deptName?: string | undefined; status?: string | undefined }, permission = "system:dept:list"): Promise<unknown[]> {
    const query = this.deps.db("sys_dept as d").where({ "d.del_flag": "0" });
    if (filters.deptName) query.where("d.dept_name", "like", `%${filters.deptName}%`);
    if (filters.status) query.where("d.status", filters.status);
    await this.applyDataScope(query, actor, permission);
    return (await query.select(...DEPT_LIST_COLUMNS).orderBy([{ column: "d.parent_id" }, { column: "d.order_num" }])).map((row) => serializeDept(row));
  }

  async exclude(deptId: number, actor: LoginUser): Promise<unknown[]> {
    return (await this.list(actor, {}, "system:dept:list")).filter((item) => {
      const dept = item as Record<string, unknown>;
      return Number(dept.deptId) !== deptId && !String(dept.ancestors).split(",").map(Number).includes(deptId);
    });
  }

  async detail(deptId: number, actor: LoginUser): Promise<Record<string, unknown> | null> {
    await this.assertDataScope(deptId, actor, "system:dept:query");
    const row = await this.deps.db("sys_dept as d").leftJoin("sys_dept as p", "p.dept_id", "d.parent_id")
      .select("d.dept_id", "d.parent_id", "d.ancestors", "d.dept_name", "d.order_num", "d.leader", "d.phone", "d.email", "d.status", "p.dept_name as parent_name")
      .where({ "d.dept_id": deptId, "d.del_flag": "0" }).first();
    return row ? serializeDept(row) : null;
  }

  async tree(actor: LoginUser, filters: { deptName?: string | undefined; status?: string | undefined }, permission = "system:user:list"): Promise<unknown[]> {
    const query = this.deps.db("sys_dept as d").where({ "d.del_flag": "0" });
    if (filters.deptName) query.where("d.dept_name", "like", `%${filters.deptName}%`);
    if (filters.status) query.where("d.status", filters.status);
    await this.applyDataScope(query, actor, permission);
    const rows = await query.select("d.*").orderBy([{ column: "d.parent_id" }, { column: "d.order_num" }]);
    return buildTreeSelect(rows, "dept_id", "parent_id", "dept_name");
  }

  async create(input: unknown, actor: LoginUser): Promise<number> {
    const data = deptSchema.parse(input);
    await this.assertUnique(data.parentId, data.deptName, undefined, "新增");
    const parent = await this.getParent(data.parentId);
    if (parent && parent.status === "1") throw new AppError("部门停用，不允许新增");
    const ancestors = parent ? `${parent.ancestors},${data.parentId}` : "0";
    const ids = await this.deps.db("sys_dept").insert({ ...row(data), ancestors, del_flag: "0", create_by: actor.user.user_name, create_time: new Date() });
    return Number(ids[0]);
  }

  async update(input: unknown, actor: LoginUser): Promise<number> {
    const data = deptSchema.parse(input);
    if (data.deptId === undefined) throw new ValidationError("部门ID不能为空");
    await this.assertDataScope(data.deptId, actor, "system:dept:edit");
    if (data.parentId === data.deptId) throw new AppError(`修改部门'${data.deptName}'失败，上级部门不能是自己`);
    const current = await this.deps.db("sys_dept").where({ dept_id: data.deptId, del_flag: "0" }).first();
    const descendants = await this.descendants(data.deptId);
    await this.assertUnique(data.parentId, data.deptName, data.deptId, "修改");
    if (data.status === "1" && descendants.some((dept) => dept.status === "0" && dept.del_flag === "0")) {
      throw new AppError("该部门包含未停用的子部门！");
    }
    const parent = await this.getParent(data.parentId);
    const newAncestors = parent ? `${parent.ancestors},${data.parentId}` : "0";
    return this.deps.db.transaction(async (trx) => {
      const updated = await trx("sys_dept").where({ dept_id: data.deptId }).update({ ...row(data), ancestors: newAncestors, update_by: actor.user.user_name, update_time: new Date() });
      if (current && String(current.ancestors) !== newAncestors) {
        for (const child of descendants) {
          const childAncestors = String(child.ancestors).replace(`${current.ancestors},${data.deptId}`, `${newAncestors},${data.deptId}`);
          await trx("sys_dept").where({ dept_id: child.dept_id }).update({ ancestors: childAncestors });
        }
      }
      if (data.status === "0" && newAncestors !== "0") {
        const ancestorIds = newAncestors.split(",").map(Number).filter((deptId) => deptId > 0);
        if (ancestorIds.length) await trx("sys_dept").whereIn("dept_id", ancestorIds).update({ status: "0" });
      }
      return Number(updated);
    });
  }

  async updateSort(deptIds: number[], orderNums: number[]): Promise<void> {
    if (deptIds.length !== orderNums.length) throw new ValidationError("部门与排序参数数量不一致");
    await this.deps.db.transaction(async (trx) => {
      for (let index = 0; index < deptIds.length; index += 1) {
        await trx("sys_dept").where({ dept_id: deptIds[index] }).update({ order_num: orderNums[index] });
      }
    });
  }

  async remove(deptId: number, actor: LoginUser): Promise<number> {
    if (await this.deps.db("sys_dept").where({ parent_id: deptId, del_flag: "0" }).first()) throw new AppError("存在下级部门,不允许删除");
    if (await this.deps.db("sys_user").where({ dept_id: deptId, del_flag: "0" }).first()) throw new AppError("部门存在用户,不允许删除");
    await this.assertDataScope(deptId, actor, "system:dept:remove");
    return Number(await this.deps.db("sys_dept").where({ dept_id: deptId }).update({ del_flag: "2" }));
  }

  private async assertUnique(parentId: number, deptName: string, ignoreId: number | undefined, action: "新增" | "修改"): Promise<void> {
    const query = this.deps.db("sys_dept").where({ parent_id: parentId, dept_name: deptName, del_flag: "0" });
    if (ignoreId) query.whereNot("dept_id", ignoreId);
    if (await query.first()) throw new AppError(`${action}部门'${deptName}'失败，部门名称已存在`);
  }

  private async getParent(parentId: number): Promise<Record<string, unknown> | undefined> {
    if (parentId === 0) return undefined;
    const parent = await this.deps.db("sys_dept").where({ dept_id: parentId, del_flag: "0" }).first();
    if (!parent) throw new AppError("上级部门不存在");
    return parent;
  }

  private async descendants(deptId: number): Promise<Array<Record<string, unknown>>> {
    const all = await this.deps.db("sys_dept").select();
    return all.filter((dept) => String(dept.ancestors).split(",").map(Number).includes(deptId));
  }

  private async assertDataScope(deptId: number, actor: LoginUser, permission: string): Promise<void> {
    if (actor.userId === UserConstants.ADMIN_ID) return;
    const query = this.deps.db("sys_dept as d").where("d.dept_id", deptId);
    await this.applyDataScope(query, actor, permission);
    if (!(await query.first())) throw new AppError("没有权限访问部门数据！");
  }

  private async applyDataScope(query: import("knex").Knex.QueryBuilder, actor: LoginUser, permission: string): Promise<void> {
    const scope = await resolveDataScope(this.deps.db, actor, permission);
    if (scope.all) return;
    if (scope.departmentIds.length) query.whereIn("d.dept_id", scope.departmentIds);
    else query.whereRaw("1 = 0");
  }
}

const DEPT_LIST_COLUMNS = [
  "d.dept_id", "d.parent_id", "d.ancestors", "d.dept_name", "d.order_num", "d.leader",
  "d.phone", "d.email", "d.status", "d.del_flag", "d.create_by", "d.create_time"
];

function row(data: DeptInput): Record<string, unknown> {
  return { parent_id: data.parentId, dept_name: data.deptName, order_num: data.orderNum, leader: data.leader ?? null, phone: data.phone ?? null, email: data.email ?? null, status: data.status };
}
