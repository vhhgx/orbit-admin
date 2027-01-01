import type { Knex } from "knex";
import { AppError } from "../../shared/errors.js";
import { toCamel } from "../../shared/case.js";
import type { DataScopeResult } from "../auth/data-scope.js";
import type { CreateCustomerInput, UpdateCustomerInput } from "./customer.schema.js";
import type { Customer, CustomerPage, CustomerQuery } from "./customer.types.js";

const TABLE = "biz_customer";
const orderColumns: Record<string, string> = {
  customerId: "customer_id", customerName: "customer_name", contactName: "contact_name", status: "status", createTime: "create_time"
};

export class CustomerRepository {
  constructor(private readonly db: Knex) {}

  private withNames(builder: Knex.QueryBuilder) {
    return builder.select("biz_customer.*",
      this.db("sys_dept").select("dept_name").whereRaw("dept_id = biz_customer.dept_id").limit(1).as("dept_name"),
      this.db("sys_user").select("nick_name").whereRaw("user_id = COALESCE(biz_customer.owner_user_id, biz_customer.create_by_user_id)").limit(1).as("owner_name")
    );
  }

  async list(query: CustomerQuery, scope: DataScopeResult, actorId: number, extraScopes: DataScopeResult[] = [], deleted = false): Promise<CustomerPage> {
    const builder = this.db(TABLE).where({ del_flag: deleted ? "2" : "0" });
    for (const extra of extraScopes) applyScope(builder, extra, actorId);
    applyScope(builder, scope, actorId);
    applyFilters(builder, query);
    const count = await builder.clone().clearSelect().clearOrder().count<{ total: number | string }>("customer_id as total").first();
    const direction = query.isAsc === "asc" || query.isAsc === "ascending" ? "asc" : "desc";
    builder.orderBy(orderColumns[query.orderByColumn ?? ""] ?? "customer_id", direction);
    if (query.pageNum && query.pageSize) builder.limit(query.pageSize).offset((query.pageNum - 1) * query.pageSize);
    const rows = await this.withNames(builder);
    return { rows: rows.map((row: Record<string, unknown>) => toCamel<Customer>(row)), total: Number(count?.total ?? 0) };
  }

  async detail(id: number, scope: DataScopeResult, actorId: number, deleted = false): Promise<Customer> {
    const builder = this.db(TABLE).where({ customer_id: id, del_flag: deleted ? "2" : "0" });
    applyScope(builder, scope, actorId);
    const row = await this.withNames(builder).first();
    if (!row) throw new AppError("客户不存在或无权访问");
    return toCamel<Customer>(row);
  }

  async create(input: CreateCustomerInput & { deptId: number }, actor: string, actorId: number): Promise<number> {
    const ids = await this.db(TABLE).insert({
      dept_id: input.deptId, owner_user_id: actorId, create_by_user_id: actorId, customer_name: input.customerName, contact_name: input.contactName ?? null,
      phone: input.phone ?? null, email: input.email || null, status: input.status, remark: input.remark ?? null,
      del_flag: "0", create_by: actor, create_time: new Date(), update_by: "", update_time: null
    }).catch((error: unknown) => customerWriteError(error, input.customerName));
    return Number(ids[0]);
  }

  async update(input: UpdateCustomerInput, actor: string, scope: DataScopeResult, actorId: number): Promise<number> {
    const current = await this.detail(input.customerId, scope, actorId);
    const revision = input.revision ?? current.revision;
    if (revision !== current.revision) throw new AppError("客户已被其他人修改，请比较后再保存", 409);
    const count = await this.db(TABLE).where({ customer_id: current.customerId, del_flag: "0", revision }).update(compact({
      revision: revision + 1,
      dept_id: input.deptId, customer_name: input.customerName, contact_name: input.contactName,
      phone: input.phone, email: input.email, status: input.status, remark: input.remark,
      update_by: actor, update_time: new Date()
    })).catch((error: unknown) => customerWriteError(error, input.customerName));
    if (!count) throw new AppError("客户已变更，请比较后再保存", 409);
    return Number(count);
  }

  async remove(ids: number[], actor: string, scope: DataScopeResult, actorId: number): Promise<number> {
    if (!ids.length) return 0;
    const builder = this.db(TABLE).whereIn("customer_id", ids).where({ del_flag: "0" });
    applyScope(builder, scope, actorId);
    return Number(await builder.update({ del_flag: "2", revision: this.db.raw("revision + 1"), update_by: actor, update_time: new Date() }));
  }

}

export function customerWriteError(error: unknown, name?: string): never {
  const code = (error as { code?: string })?.code;
  if (error instanceof Error && (
    (code === "SQLITE_CONSTRAINT_UNIQUE" && error.message.includes("biz_customer.customer_name")) ||
    (code === "ER_DUP_ENTRY" && error.message.includes("uk_biz_customer_active_name"))
  )) throw new AppError("客户名称'" + name + "'已存在");
  throw error;
}

export function applyScope(builder: Knex.QueryBuilder, scope: DataScopeResult, actorId: number): void {
  if (scope.all) return;
  builder.where((nested) => {
    if (scope.departmentIds.length) nested.whereIn("dept_id", scope.departmentIds);
    if (scope.self) {
      nested.orWhereRaw("COALESCE(owner_user_id, create_by_user_id) = ?", [actorId]);
    }
    if (!scope.departmentIds.length && !scope.self) nested.whereRaw("1 = 0");
  });
}

function applyFilters(builder: Knex.QueryBuilder, query: CustomerQuery): void {
  if (query.ids) builder.whereIn("customer_id", query.ids);
  if (query.customerName) builder.where("customer_name", "like", `%${query.customerName}%`);
  if (query.contactName) builder.where("contact_name", "like", `%${query.contactName}%`);
  if (query.phone) builder.where("phone", "like", `%${query.phone}%`);
  if (query.status) builder.where("status", query.status);
  if (query.beginTime) builder.where("create_time", ">=", query.beginTime);
  if (query.endTime) builder.where("create_time", "<=", query.endTime);
}

function compact(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
}
