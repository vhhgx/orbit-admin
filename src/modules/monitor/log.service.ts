import type { AppDependencies } from "../../types.js";
import { CacheKeys } from "../../shared/constants.js";
import { applyOrder, applyPage, type PageQuery } from "../../shared/pagination.js";
import { truncateTable } from "../../shared/database.js";
import { serializeLoginInfo, serializeOperLog } from "../../shared/domain-serializers.js";

type LogFilters = PageQuery & Record<string, string | number | boolean | undefined>;

export class LogService {
  constructor(private readonly deps: AppDependencies) {}

  async operationList(filters: LogFilters): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db("sys_oper_log");
    contains(query, "oper_ip", filters.operIp);
    contains(query, "title", filters.title);
    contains(query, "oper_name", filters.operName);
    if (filters.businessType !== undefined && filters.businessType !== "") query.where("business_type", filters.businessType);
    if (filters.status !== undefined && filters.status !== "") query.where("status", filters.status);
    if (filters.beginTime) query.where("oper_time", ">=", filters.beginTime);
    if (filters.endTime) query.where("oper_time", "<=", filters.endTime);
    return paged(query, filters, "oper_id", { operId: "oper_id", title: "title", businessType: "business_type", operName: "oper_name", operTime: "oper_time", costTime: "cost_time" }, serializeOperLog);
  }

  async loginList(filters: LogFilters): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db("sys_logininfor");
    contains(query, "user_name", filters.userName);
    contains(query, "ipaddr", filters.ipaddr);
    if (filters.status !== undefined && filters.status !== "") query.where("status", filters.status);
    if (filters.beginTime) query.where("login_time", ">=", filters.beginTime);
    if (filters.endTime) query.where("login_time", "<=", filters.endTime);
    return paged(query, filters, "info_id", { infoId: "info_id", userName: "user_name", ipaddr: "ipaddr", status: "status", loginTime: "login_time" }, serializeLoginInfo);
  }

  async removeOperations(ids: number[]): Promise<number> { return Number(await this.deps.db("sys_oper_log").whereIn("oper_id", ids).delete()); }
  async cleanOperations(): Promise<void> { await truncateTable(this.deps.db, "sys_oper_log"); }
  async removeLogins(ids: number[]): Promise<number> { return Number(await this.deps.db("sys_logininfor").whereIn("info_id", ids).delete()); }
  async cleanLogins(): Promise<void> { await truncateTable(this.deps.db, "sys_logininfor"); }
  async unlock(username: string): Promise<void> { await this.deps.cache.delete(CacheKeys.passwordError(username)); }
}

function contains(query: import("knex").Knex.QueryBuilder, column: string, value: unknown): void {
  if (typeof value === "string" && value) query.where(column, "like", `%${value}%`);
}

async function paged(query: import("knex").Knex.QueryBuilder, page: PageQuery, idColumn: string, allowed: Record<string, string>, serialize: (item: object) => unknown): Promise<{ rows: unknown[]; total: number }> {
  const count = await query.clone().clearSelect().clearOrder().count<{ total: number | string }>(`${idColumn} as total`).first();
  applyOrder(query, page, allowed, idColumn, "desc");
  const total = Number(count?.total ?? 0);
  const rows = await applyPage(query, page, total);
  return { rows: rows.map((item: Record<string, unknown>) => serialize(item)), total };
}
