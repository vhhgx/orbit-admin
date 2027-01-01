import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError, ForbiddenError } from "../../shared/errors.js";
import type { DataScopeResult } from "../auth/data-scope.js";
import type { CreateCustomerInput, UpdateCustomerInput } from "./customer.schema.js";
import type { CustomerDownload, CustomerPage, CustomerQuery } from "./customer.types.js";
import { CustomerRepository } from "./customer.repository.js";
import { canCustomer, customerScope, phonePolicy } from "./customer.policy.js";
import { blockPending } from "../work/model.js";
import { changes, customerEvent } from "./customer.history.js";

export function exportGuard(page: CustomerPage) {
  return createHash("sha256").update(JSON.stringify(page.rows)).digest("hex");
}

export class CustomerService {
  constructor(private readonly deps: AppDependencies, private readonly repository = new CustomerRepository(deps.db)) {}

  async list(query: CustomerQuery, actor: LoginUser, action = "list", deleted = false): Promise<CustomerPage> {
    const exporting = action === "export";
    const scope = await customerScope(this.deps.db, actor, action);
    const phones = await phonePolicy(this.deps.db, actor);
    const extra: DataScopeResult[] = [];
    if (query.phone) {
      if (!phones.read || exporting && !phones.send) throw new ForbiddenError("无权使用手机号筛选");
      extra.push(phones.read);
      if (exporting && phones.send) extra.push(phones.send);
    }
    const result = await this.repository.list(query, scope, actor.userId, extra, deleted);
    return { ...result, rows: result.rows.map(row => phones.project(row, exporting)) };
  }

  async detail(id: number, actor: LoginUser) {
    const row = await this.repository.detail(id, await customerScope(this.deps.db, actor, "query"), actor.userId);
    return (await phonePolicy(this.deps.db, actor)).project(row);
  }

  async create(input: CreateCustomerInput, actor: LoginUser): Promise<number> {
    return this.deps.db.transaction(async db => {
      const scope = await customerScope(db, actor, "add");
      const deptId = input.deptId ?? actor.deptId;
      if (deptId === null) throw new ForbiddenError("当前用户没有所属部门");
      assertDepartment(scope, deptId, actor);
      const owner = { deptId, ownerUserId: actor.userId, createByUserId: actor.userId };
      if (input.phone && !(await phonePolicy(db, actor)).forRow(owner).editable) throw new ForbiddenError("无权录入客户手机号");
      const id = await new CustomerRepository(db).create({ ...input, deptId }, actor.user.user_name, actor.userId);
      await customerEvent(db, id, actor, "创建客户");
      return id;
    });
  }

  async update(input: UpdateCustomerInput, actor: LoginUser): Promise<number> {
    return this.deps.db.transaction(async db => {
      const scope = await customerScope(db, actor, "edit");
      const repo = new CustomerRepository(db);
      const current = await repo.detail(input.customerId, scope, actor.userId);
      if (input.deptId !== undefined && input.deptId !== current.deptId) assertDepartment(scope, input.deptId, actor);
      if (input.phone !== undefined && !(await phonePolicy(db, actor)).forRow(current).editable) throw new ForbiddenError("无权修改客户手机号");
      const result = await repo.update(input, actor.user.user_name, scope, actor.userId);
      const after = await repo.detail(input.customerId, scope, actor.userId);
      await customerEvent(db, input.customerId, actor, "编辑客户", { changes: changes(current, after) });
      return result;
    });
  }

  async remove(ids: number[], actor: LoginUser): Promise<number> {
    return this.deps.db.transaction(async db => {
      const scope = await customerScope(db, actor, "remove");
      const repo = new CustomerRepository(db);
      for (const id of ids) await repo.detail(id, scope, actor.userId);
      await blockPending(db, "customer", ids);
      const count = await repo.remove(ids, actor.user.user_name, scope, actor.userId);
      if (count !== ids.length) throw new AppError("数据已变更，本次操作已撤销", 409);
      for (const id of ids) await customerEvent(db, id, actor, "移至回收站");
      return count;
    });
  }

  async export(query: CustomerQuery, actor: LoginUser): Promise<CustomerDownload> {
    const result = await this.list({ ...query, pageNum: undefined, pageSize: undefined }, actor, "export");
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("客户数据");
    sheet.columns = [
      { header: "客户编号", key: "customerId", width: 12 }, { header: "客户名称", key: "customerName", width: 24 },
      { header: "联系人", key: "contactName", width: 18 },
      ...(canCustomer(actor, "phoneMask") || canCustomer(actor, "phoneRead") ? [{ header: "联系电话", key: "phone", width: 18 }] : []),
      { header: "邮箱", key: "email", width: 28 }, { header: "状态", key: "status", width: 10 },
      { header: "所属部门", key: "deptName", width: 18 }, { header: "负责人", key: "ownerName", width: 18 },
      { header: "创建时间", key: "createTime", width: 22 }
    ];
    sheet.addRows(result.rows);
    return { guard: exportGuard(result), total: result.total, data: Buffer.from(await workbook.xlsx.writeBuffer()), fileName: "客户数据.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  }
}

function assertDepartment(scope: DataScopeResult, deptId: number, actor: LoginUser): void {
  if (!scope.all && !scope.departmentIds.includes(deptId) && !(scope.self && deptId === actor.deptId)) throw new ForbiddenError("没有权限访问部门数据！");
}
