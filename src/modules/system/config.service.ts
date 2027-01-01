import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { CacheKeys } from "../../shared/constants.js";
import { AppError, ValidationError } from "../../shared/errors.js";
import { toCamel } from "../../shared/case.js";
import { applyOrder, applyPage, type PageQuery } from "../../shared/pagination.js";
import { requiredText } from "../../shared/validation.js";

const schema = z.object({
  configId: z.coerce.number().int().optional(),
  configName: requiredText("参数名称不能为空", 100, "参数名称不能超过100个字符"),
  configKey: requiredText("参数键名长度不能为空", 100, "参数键名长度不能超过100个字符"),
  configValue: requiredText("参数键值不能为空", 500, "参数键值长度不能超过500个字符"),
  configType: z.string(),
  remark: z.string().max(500).nullable().optional()
});

export class ConfigService {
  constructor(private readonly deps: AppDependencies) {}
  async list(filters: PageQuery & { configName?: string | undefined; configKey?: string | undefined; configType?: string | undefined; beginTime?: string | undefined; endTime?: string | undefined }): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db("sys_config");
    if (filters.configName) query.where("config_name", "like", `%${filters.configName}%`);
    if (filters.configKey) query.where("config_key", "like", `%${filters.configKey}%`);
    if (filters.configType) query.where("config_type", filters.configType);
    if (filters.beginTime) query.where("create_time", ">=", filters.beginTime);
    if (filters.endTime) query.where("create_time", "<=", filters.endTime);
    const count = await query.clone().clearSelect().clearOrder().count<{ total: number | string }>("config_id as total").first();
    applyOrder(query, filters, { configId: "config_id", configName: "config_name", configKey: "config_key", configType: "config_type", createTime: "create_time" }, "config_id");
    const total = Number(count?.total ?? 0);
    const rows = await applyPage(query, filters, total);
    return { rows: rows.map((item: Record<string, unknown>) => toCamel(item)), total };
  }
  async detail(configId: number): Promise<Record<string, unknown> | null> {
    const value = await this.deps.db("sys_config").where({ config_id: configId }).first();
    return value ? toCamel(value) : null;
  }
  async value(configKey: string): Promise<string> {
    const key = CacheKeys.config(configKey);
    const cached = await this.deps.cache.get(key);
    if (cached !== null) return cached;
    const row = await this.deps.db("sys_config").where({ config_key: configKey }).first();
    if (!row) return "";
    const value = String(row.config_value);
    await this.deps.cache.set(key, value);
    return value;
  }
  async create(input: unknown, actor: LoginUser): Promise<number> {
    const data = schema.parse(input);
    await this.unique(data.configKey, data.configName, undefined, "新增");
    const ids = await this.deps.db("sys_config").insert({ ...row(data), create_by: actor.user.user_name, create_time: new Date() });
    await this.deps.cache.set(CacheKeys.config(data.configKey), data.configValue);
    return Number(ids[0]);
  }
  async update(input: unknown, actor: LoginUser): Promise<number> {
    const data = schema.parse(input);
    if (data.configId === undefined) throw new ValidationError("参数ID不能为空");
    const old = await this.deps.db("sys_config").where({ config_id: data.configId }).first();
    if (!old) throw new AppError("参数不存在");
    await this.unique(data.configKey, data.configName, data.configId, "修改");
    await this.deps.db("sys_config").where({ config_id: data.configId }).update({ ...row(data), update_by: actor.user.user_name, update_time: new Date() });
    await this.deps.cache.delete(CacheKeys.config(String(old.config_key)));
    await this.deps.cache.set(CacheKeys.config(data.configKey), data.configValue);
    return 1;
  }
  async remove(configIds: number[]): Promise<void> {
    for (const configId of configIds) {
      const config = await this.deps.db("sys_config").where({ config_id: configId }).first();
      if (!config) throw new AppError("参数不存在");
      if (config.config_type === "Y") throw new AppError(`内置参数【${config.config_key}】不能删除 `);
      await this.deps.db("sys_config").where({ config_id: configId }).delete();
      await this.deps.cache.delete(CacheKeys.config(String(config.config_key)));
    }
  }
  async resetCache(): Promise<void> {
    const keys = await this.deps.cache.keys("sys_config:*");
    if (keys.length) await this.deps.cache.delete(...keys);
    const rows = await this.deps.db("sys_config");
    for (const item of rows) await this.deps.cache.set(CacheKeys.config(String(item.config_key)), String(item.config_value));
  }
  private async unique(configKey: string, configName: string, ignoreId: number | undefined, action: "新增" | "修改"): Promise<void> {
    const query = this.deps.db("sys_config").where({ config_key: configKey });
    if (ignoreId) query.whereNot("config_id", ignoreId);
    if (await query.first()) throw new AppError(`${action}参数'${configName}'失败，参数键名已存在`);
  }
}
function row(data: z.infer<typeof schema>): Record<string, unknown> { return { config_name: data.configName, config_key: data.configKey, config_value: data.configValue, config_type: data.configType, remark: data.remark ?? null }; }
