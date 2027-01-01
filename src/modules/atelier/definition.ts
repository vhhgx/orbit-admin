import { z } from "zod";
import { ValidationError } from "../../shared/errors.js";

const identifier = z.string().regex(/^[a-z][a-zA-Z0-9_]{0,62}$/).refine(
  (v) => !Object.hasOwn(Object.prototype, v) && !/^(?:prototype|then|default|revision|rh_|pageNum$|pageSize$|isAsc$|orderByColumn$)/i.test(v),
  "命名与系统保留标识冲突"
);
const label = z.string().trim().min(1).max(64).refine(v => [...v].every(c => c.charCodeAt(0) >= 32));
const schema = z.object({
  format: z.literal(1),
  id: z.string().regex(/^[a-z][a-z0-9]{1,31}$/).refine((v) => !/^(?:customer|constructor|prototype|then|dict|online|config|post|delivery|system)$/.test(v)),
  version: z.string().regex(/^\d+\.\d+\.\d+$/).max(24),
  title: label.max(45),
  table: identifier.refine((v) => !/^(?:(?:sys|gen|app|rh|qrtz|sqlite|knex|information_schema|mysql)_|biz_customer$)/i.test(v), "不能从系统表或客户表生成新应用"),
  pk: identifier,
  key: identifier,
  fields: z.array(z.object({
    column: identifier, key: identifier, label, kind: z.enum(["text", "integer", "number", "date", "datetime"]),
    length: z.number().int().min(1).max(12000), required: z.boolean(), insert: z.boolean(), edit: z.boolean(),
    list: z.boolean(), query: z.enum(["", "EQ", "LIKE", "NE", "GT", "GE", "LT", "LE"]),
    dict: z.string().regex(/^[a-zA-Z0-9_]{0,80}$/), multiline: z.boolean()
  }).strict()).min(1).max(100)
}).strict();
export type Definition = z.infer<typeof schema>;

export function parseDefinition(input: unknown): Definition {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError("模块定义无效 " + result.error.issues.map(i => i.path.join(".") + " " + i.message).join("，"));
  const def = result.data;
  for (const names of [[def.key, ...def.fields.map(f => f.key)], [def.pk, ...def.fields.map(f => f.column)]]) {
    if (new Set(names.map(v => v.toLowerCase())).size !== names.length || names.some(v => /^(?:dept_id|create_by_user_id)$/i.test(v))) {
      throw new ValidationError("存在重复字段或数据范围保留字段");
    }
  }
  if (!def.fields.some(f => f.list) || !def.fields.some(f => f.insert)) throw new ValidationError("至少选择一个列表字段和一个新增字段");
  if (def.fields.some(f => f.required && !f.insert)) throw new ValidationError("必填字段必须允许新增，请检查字段配置");
  return def;
}
