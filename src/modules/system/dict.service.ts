import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { CacheKeys } from "../../shared/constants.js";
import { AppError, ValidationError } from "../../shared/errors.js";
import { applyOrder, applyPage, type PageQuery } from "../../shared/pagination.js";
import { requiredText } from "../../shared/validation.js";
import { serializeDictData, serializeDictType } from "../../shared/domain-serializers.js";

const typeSchema = z.object({
  dictId: z.coerce.number().int().optional(),
  dictName: requiredText("字典名称不能为空", 100, "字典类型名称长度不能超过100个字符"),
  dictType: requiredText("字典类型不能为空", 100, "字典类型类型长度不能超过100个字符")
    .regex(/^[a-z][a-z0-9_]*$/, "字典类型必须以字母开头，且只能为（小写字母，数字，下滑线）"),
  status: z.string(),
  remark: z.string().max(500).nullable().optional()
});

const dataSchema = z.object({
  dictCode: z.coerce.number().int().optional(),
  dictSort: z.coerce.number().int(),
  dictLabel: requiredText("字典标签不能为空", 100, "字典标签长度不能超过100个字符"),
  dictValue: requiredText("字典键值不能为空", 100, "字典键值长度不能超过100个字符"),
  dictType: requiredText("字典类型不能为空", 100, "字典类型长度不能超过100个字符"),
  cssClass: z.string().max(100, "样式属性长度不能超过100个字符").nullable().optional(),
  listClass: z.string().max(100).nullable().optional(),
  isDefault: z.string(),
  status: z.string(),
  remark: z.string().max(500).nullable().optional()
});

export class DictService {
  constructor(private readonly deps: AppDependencies) {}

  async listTypes(filters: PageQuery & { dictName?: string | undefined; dictType?: string | undefined; status?: string | undefined; beginTime?: string | undefined; endTime?: string | undefined }): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db("sys_dict_type");
    filter(query, filters, { name: "dict_name", type: "dict_type" });
    const count = await query.clone().clearSelect().clearOrder().count<{ total: number | string }>("dict_id as total").first();
    applyOrder(query, filters, { dictId: "dict_id", dictName: "dict_name", dictType: "dict_type", createTime: "create_time" }, "dict_id");
    const total = Number(count?.total ?? 0);
    const rows = await applyPage(query.select(...DICT_TYPE_COLUMNS), filters, total);
    return { rows: rows.map((item: Record<string, unknown>) => serializeDictType(item)), total };
  }

  async typeDetail(dictId: number): Promise<Record<string, unknown> | null> {
    const row = await this.deps.db("sys_dict_type").select(...DICT_TYPE_COLUMNS).where({ dict_id: dictId }).first();
    return row ? serializeDictType(row) : null;
  }

  async typeOptions(): Promise<unknown[]> {
    return (await this.deps.db("sys_dict_type").select(...DICT_TYPE_COLUMNS)).map((item) => serializeDictType(item));
  }

  async createType(input: unknown, actor: LoginUser): Promise<number> {
    const data = typeSchema.parse(input);
    await this.assertTypeUnique(data.dictType, data.dictName, undefined, "新增");
    const ids = await this.deps.db("sys_dict_type").insert({ ...typeRow(data), create_by: actor.user.user_name, create_time: new Date() });
    await this.refreshType(data.dictType);
    return Number(ids[0]);
  }

  async updateType(input: unknown, actor: LoginUser): Promise<number> {
    const data = typeSchema.parse(input);
    if (data.dictId === undefined) throw new ValidationError("字典ID不能为空");
    const old = await this.deps.db("sys_dict_type").where({ dict_id: data.dictId }).first();
    if (!old) throw new AppError("字典类型不存在");
    await this.assertTypeUnique(data.dictType, data.dictName, data.dictId, "修改");
    const updated = await this.deps.db.transaction(async (trx) => {
      const count = await trx("sys_dict_type").where({ dict_id: data.dictId }).update({ ...typeRow(data), update_by: actor.user.user_name, update_time: new Date() });
      if (old.dict_type !== data.dictType) await trx("sys_dict_data").where({ dict_type: old.dict_type }).update({ dict_type: data.dictType });
      return count;
    });
    await this.refreshType(data.dictType);
    return Number(updated);
  }

  async removeTypes(dictIds: number[]): Promise<void> {
    for (const dictId of dictIds) {
      const type = await this.deps.db("sys_dict_type").where({ dict_id: dictId }).first();
      if (!type) throw new AppError("字典类型不存在");
      if (await this.deps.db("sys_dict_data").where({ dict_type: type.dict_type }).first()) {
        throw new AppError(`${type.dict_name}已分配,不能删除`);
      }
      await this.deps.db("sys_dict_type").where({ dict_id: dictId }).delete();
      await this.deps.cache.delete(CacheKeys.dict(String(type.dict_type)));
    }
  }

  async listData(filters: PageQuery & { dictLabel?: string | undefined; dictType?: string | undefined; status?: string | undefined }): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db("sys_dict_data");
    if (filters.dictLabel) query.where("dict_label", "like", `%${filters.dictLabel}%`);
    if (filters.dictType) query.where("dict_type", filters.dictType);
    if (filters.status) query.where("status", filters.status);
    const count = await query.clone().clearSelect().clearOrder().count<{ total: number | string }>("dict_code as total").first();
    applyOrder(query, filters, { dictCode: "dict_code", dictSort: "dict_sort", dictLabel: "dict_label", dictValue: "dict_value", dictType: "dict_type" }, "dict_sort");
    const total = Number(count?.total ?? 0);
    const rows = await applyPage(query.select(...DICT_DATA_COLUMNS), filters, total);
    return { rows: rows.map((item: Record<string, unknown>) => serializeDictData(item)), total };
  }

  async dataDetail(dictCode: number): Promise<Record<string, unknown> | null> {
    const row = await this.deps.db("sys_dict_data").select(...DICT_DATA_COLUMNS).where({ dict_code: dictCode }).first();
    return row ? serializeDictData(row) : null;
  }

  async getByType(dictType: string): Promise<unknown[]> {
    const key = CacheKeys.dict(dictType);
    const cached = await this.deps.cache.get(key);
    const rows = cached ? JSON.parse(cached) as Array<Record<string, unknown>> : await this.refreshType(dictType) as Array<Record<string, unknown>>;
    return rows.map((row) => ({ ...row, params: { "@type": "java.util.HashMap" } }));
  }

  async createData(input: unknown, actor: LoginUser): Promise<number> {
    const data = dataSchema.parse(input);
    const ids = await this.deps.db("sys_dict_data").insert({ ...dataRow(data), create_by: actor.user.user_name, create_time: new Date() });
    await this.refreshType(data.dictType);
    return Number(ids[0]);
  }

  async updateData(input: unknown, actor: LoginUser): Promise<number> {
    const data = dataSchema.parse(input);
    if (data.dictCode === undefined) throw new ValidationError("字典编码不能为空");
    const old = await this.deps.db("sys_dict_data").where({ dict_code: data.dictCode }).first();
    const updated = await this.deps.db("sys_dict_data").where({ dict_code: data.dictCode }).update({ ...dataRow(data), update_by: actor.user.user_name, update_time: new Date() });
    if (old && updated) await this.refreshType(data.dictType);
    return Number(updated);
  }

  async removeData(dictCodes: number[]): Promise<void> {
    const rows = await this.deps.db("sys_dict_data").whereIn("dict_code", dictCodes).select("dict_type");
    await this.deps.db("sys_dict_data").whereIn("dict_code", dictCodes).delete();
    for (const dictType of new Set(rows.map((row) => String(row.dict_type)))) await this.refreshType(dictType);
  }

  async resetCache(): Promise<void> {
    const keys = await this.deps.cache.keys("sys_dict:*");
    if (keys.length) await this.deps.cache.delete(...keys);
    const types = await this.deps.db("sys_dict_data").where({ status: "0" }).distinct("dict_type").pluck("dict_type");
    for (const type of types) await this.refreshType(String(type));
  }

  private async refreshType(dictType: string): Promise<unknown[]> {
    const rows = (await this.deps.db("sys_dict_data").select(...DICT_DATA_COLUMNS).where({ dict_type: dictType, status: "0" }).orderBy([{ column: "dict_sort" }, { column: "dict_code" }])).map((item) => serializeDictData(item));
    await this.deps.cache.set(CacheKeys.dict(dictType), JSON.stringify(rows));
    return rows;
  }

  private async assertTypeUnique(dictType: string, dictName: string, ignoreId: number | undefined, action: "新增" | "修改"): Promise<void> {
    const query = this.deps.db("sys_dict_type").where({ dict_type: dictType });
    if (ignoreId) query.whereNot("dict_id", ignoreId);
    if (await query.first()) throw new AppError(`${action}字典'${dictName}'失败，字典类型已存在`);
  }

}

const DICT_DATA_COLUMNS = [
  "dict_code", "dict_sort", "dict_label", "dict_value", "dict_type", "css_class", "list_class",
  "is_default", "status", "create_by", "create_time", "remark"
];

const DICT_TYPE_COLUMNS = ["dict_id", "dict_name", "dict_type", "status", "create_by", "create_time", "remark"];

function typeRow(data: z.infer<typeof typeSchema>): Record<string, unknown> {
  return { dict_name: data.dictName, dict_type: data.dictType, status: data.status, remark: data.remark ?? null };
}
function dataRow(data: z.infer<typeof dataSchema>): Record<string, unknown> {
  return { dict_sort: data.dictSort, dict_label: data.dictLabel, dict_value: data.dictValue, dict_type: data.dictType, css_class: data.cssClass ?? null, list_class: data.listClass ?? null, is_default: data.isDefault, status: data.status, remark: data.remark ?? null };
}
function filter(
  query: import("knex").Knex.QueryBuilder,
  filters: { dictName?: string | undefined; dictType?: string | undefined; status?: string | undefined; beginTime?: string | undefined; endTime?: string | undefined },
  columns: { name: string; type: string }
): void {
  if (filters.dictName) query.where(columns.name, "like", `%${filters.dictName}%`);
  if (filters.dictType) query.where(columns.type, "like", `%${filters.dictType}%`);
  if (filters.status) query.where("status", filters.status);
  if (filters.beginTime) query.where("create_time", ">=", filters.beginTime);
  if (filters.endTime) query.where("create_time", "<=", filters.endTime);
}
