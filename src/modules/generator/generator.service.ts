import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import JSZip from "jszip";
import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError, ValidationError } from "../../shared/errors.js";
import { toCamel } from "../../shared/case.js";
import { applyOrder, applyPage, type PageQuery } from "../../shared/pagination.js";
import { renderGeneratorArtifacts, type GeneratorArtifacts } from "./generator-renderer.js";
import { serializeGenColumn, serializeGenTable } from "./generator-serializer.js";
import { OFFICIAL_COLUMN_COMMENTS, OFFICIAL_TABLE_COMMENTS } from "./official-metadata.js";

interface TableMeta { tableName: string; tableComment: string; createTime?: unknown; updateTime?: unknown }
interface ColumnMeta {
  columnName: string; columnComment: string; columnType: string; dataType: string; isPk: boolean;
  isIncrement: boolean; isRequired: boolean; sort: number;
}

const generatorParamsSchema = z.object({
  genView: z.union([z.string(), z.boolean()]).optional(),
  treeCode: z.string().max(200).optional(),
  treeParentCode: z.string().max(200).optional(),
  treeName: z.string().max(200).optional(),
  parentMenuId: z.union([z.string(), z.number()]).optional(),
  parentMenuName: z.string().max(100).optional()
});

const updateSchema = z.object({
  revision: z.coerce.number().int().positive().optional(),
  tableId: z.coerce.number().int().positive(),
  tableName: z.string().min(1).max(200),
  tableComment: z.string().max(500),
  subTableName: z.string().max(64).nullable().optional(),
  subTableFkName: z.string().max(64).nullable().optional(),
  className: z.string().min(1).max(100),
  tplCategory: z.enum(["crud", "tree", "sub"]).default("crud"),
  tplWebType: z.string().max(30).default("element-ui"),
  packageName: z.string().max(100).default("com.ruoyi.system"),
  moduleName: z.string().max(30).default("system"),
  businessName: z.string().max(30),
  functionName: z.string().max(50),
  functionAuthor: z.string().max(50).default("ruoyi"),
  formColNum: z.coerce.number().int().min(1).max(3).default(1),
  genType: z.enum(["0", "1"]).default("0"),
  genPath: z.string().max(200).default("/"),
  options: z.string().max(1000).nullable().optional(),
  params: generatorParamsSchema.optional(),
  remark: z.string().max(500).nullable().optional(),
  columns: z.array(z.object({
    columnId: z.coerce.number().int().positive(), columnComment: z.string().max(500).nullable().optional(),
    javaType: z.string().max(500), javaField: z.string().max(200), isInsert: z.enum(["0", "1"]).nullable(),
    isRequired: z.enum(["0", "1"]).nullish(), isEdit: z.enum(["0", "1"]).nullable(), isList: z.enum(["0", "1"]).nullable(), isQuery: z.enum(["0", "1"]).nullable(),
    queryType: z.string().max(200), htmlType: z.string().max(200), dictType: z.string().max(200).default(""), sort: z.coerce.number().int()
  })).optional().default([])
});

export class GeneratorService {
  constructor(private readonly deps: AppDependencies) {}

  async list(filters: PageQuery & { tableName?: string | undefined; tableComment?: string | undefined; beginTime?: string | undefined; endTime?: string | undefined }): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db("gen_table");
    if (filters.tableName) query.where("table_name", "like", `%${filters.tableName}%`);
    if (filters.tableComment) query.where("table_comment", "like", `%${filters.tableComment}%`);
    if (filters.beginTime) query.where("create_time", ">=", filters.beginTime);
    if (filters.endTime) query.where("create_time", "<=", filters.endTime);
    return page(query, filters, "table_id", { tableId: "table_id", tableName: "table_name", tableComment: "table_comment", className: "class_name", createTime: "create_time", updateTime: "update_time" },
      (table) => serializeGenTable(table, [{ table_id: table.table_id, create_by: table.create_by, create_time: table.create_time, update_by: table.update_by, update_time: table.update_time }]));
  }

  async databaseList(filters: PageQuery & { tableName?: string | undefined; tableComment?: string | undefined }): Promise<{ rows: unknown[]; total: number }> {
    let tables = await this.databaseTables();
    const imported = new Set((await this.deps.db("gen_table").pluck("table_name")).map(String));
    tables = tables.filter((table) => !imported.has(table.tableName));
    if (filters.tableName) tables = tables.filter((table) => table.tableName.includes(filters.tableName!));
    if (filters.tableComment) tables = tables.filter((table) => table.tableComment.includes(filters.tableComment!));
    const field = filters.orderByColumn === "tableComment" ? "tableComment" : "tableName";
    const direction = filters.isAsc === "desc" ? -1 : 1;
    tables.sort((a, b) => a[field].localeCompare(b[field]) * direction);
    return { rows: tables.slice((filters.pageNum - 1) * filters.pageSize, filters.pageNum * filters.pageSize).map((table) => serializeGenTable(table)), total: tables.length };
  }

  async detail(tableId: number, versioned = false): Promise<Record<string, unknown>> {
    const table = await this.deps.db("gen_table").where({ table_id: tableId }).first();
    if (!table) {
      throw new AppError('Cannot invoke "com.ruoyi.generator.domain.GenTable.getOptions()" because "genTable" is null');
    }
    const [columns, tables, allColumns] = await Promise.all([
      this.deps.db("gen_table_column").where({ table_id: tableId }).orderBy("sort"),
      this.deps.db("gen_table").orderBy("table_name"),
      this.deps.db("gen_table_column").orderBy("sort")
    ]);
    const byTable = new Map<number, object[]>();
    for (const column of allColumns) {
      const values = byTable.get(Number(column.table_id)) ?? [];
      values.push(column);
      byTable.set(Number(column.table_id), values);
    }
    const info = serializeGenTable({ ...toCamel<Record<string, unknown>>(table), ...parseOptions(table.options), createBy: null, createTime: null, updateBy: null, updateTime: null }, columns);
    return {
      info: versioned ? { ...info, revision: table.revision } : info,
      rows: columns.map((item) => serializeGenColumn(item)),
      tables: tables.map((item) => serializeGenTable({ ...item, create_by: null, create_time: null, update_by: null, update_time: null, gen_type: null, gen_path: null }, byTable.get(Number(item.table_id)) ?? []))
    };
  }

  async columns(tableId: number): Promise<unknown[]> {
    return (await this.deps.db("gen_table_column").where({ table_id: tableId }).orderBy("sort")).map((item) => serializeGenColumn(item));
  }

  async importTables(names: string[], tplWebType: string, actor: LoginUser): Promise<void> {
    for (const name of names) {
      assertIdentifier(name);
      if (await this.deps.db("gen_table").where({ table_name: name }).first()) throw new AppError(`表'${name}'已经存在`);
      const meta = (await this.databaseTables()).find((table) => table.tableName === name);
      if (!meta) throw new AppError(`表'${name}'不存在`);
      const columns = await this.databaseColumns(name);
      await this.deps.db.transaction(async (trx) => {
        const ids = await trx("gen_table").insert({
          table_name: name, table_comment: meta.tableComment || name, class_name: className(name), tpl_category: "crud",
          tpl_web_type: tplWebType, package_name: "com.ruoyi.system", module_name: "system", business_name: businessName(name),
          function_name: (meta.tableComment || name).replaceAll(/(?:表|若依)/g, ""), function_author: "ruoyi", form_col_num: 1, gen_type: "0", gen_path: "/",
          create_by: actor.user.user_name, create_time: new Date()
        });
        const tableId = Number(ids[0]);
        if (columns.length) await trx("gen_table_column").insert(columns.map((column) => columnRow(tableId, column, actor.user.user_name)));
      });
    }
  }

  async update(input: unknown, actor: LoginUser): Promise<void> {
    const data = updateSchema.parse(input);
    assertIdentifier(data.tableName);
    const options = data.params ? JSON.stringify(data.params) : data.options ?? null;
    await this.validateConfiguration(data, parseOptions(options));
    await this.deps.db.transaction(async (trx) => {
      const changed = await trx("gen_table").where({ table_id: data.tableId, ...(data.revision ? { revision: data.revision } : {}) }).update({
        revision: trx.raw("revision + 1"),
        table_name: data.tableName, table_comment: data.tableComment, sub_table_name: data.subTableName ?? null,
        sub_table_fk_name: data.subTableFkName ?? null, class_name: data.className, tpl_category: data.tplCategory,
        tpl_web_type: data.tplWebType, package_name: data.packageName, module_name: data.moduleName, business_name: data.businessName,
        function_name: data.functionName, function_author: data.functionAuthor, form_col_num: data.formColNum, gen_type: data.genType,
        gen_path: data.genPath, options, remark: data.remark ?? null, update_by: actor.user.user_name, update_time: new Date()
      });
      if (!changed) throw new AppError("生成配置已被修改，请比较后再保存", 409);
      for (const column of data.columns) {
        await trx("gen_table_column").where({ column_id: column.columnId, table_id: data.tableId }).update({
          column_comment: column.columnComment ?? "", java_type: column.javaType, java_field: column.javaField,
          is_required: column.isRequired ?? undefined, is_insert: column.isInsert, is_edit: column.isEdit, is_list: column.isList, is_query: column.isQuery,
          query_type: column.queryType, html_type: column.htmlType, dict_type: column.dictType, sort: column.sort,
          update_by: actor.user.user_name, update_time: new Date()
        });
      }
    });
  }

  async remove(tableIds: number[]): Promise<void> {
    await this.deps.db.transaction(async (trx) => {
      await trx("gen_table_column").whereIn("table_id", tableIds).delete();
      await trx("gen_table").whereIn("table_id", tableIds).delete();
    });
  }

  async sync(tableName: string, actor: LoginUser): Promise<void> {
    assertIdentifier(tableName);
    const table = await this.deps.db("gen_table").where({ table_name: tableName }).first();
    if (!table) throw new AppError("生成表配置不存在");
    const actual = await this.databaseColumns(tableName);
    const configured = await this.deps.db("gen_table_column").where({ table_id: table.table_id });
    const byName = new Map(configured.map((column) => [String(column.column_name), column]));
    await this.deps.db.transaction(async (trx) => {
      await trx("gen_table").where({ table_id: table.table_id }).increment("revision", 1);
      for (const meta of actual) {
        const existing = byName.get(meta.columnName);
        if (existing) {
          await trx("gen_table_column").where({ column_id: existing.column_id }).update({ column_comment: meta.columnComment, column_type: meta.columnType, is_pk: meta.isPk ? "1" : "0", is_increment: meta.isIncrement ? "1" : "0", is_required: meta.isRequired ? "1" : "0", sort: meta.sort, update_by: actor.user.user_name, update_time: new Date() });
          byName.delete(meta.columnName);
        } else {
          await trx("gen_table_column").insert(columnRow(Number(table.table_id), meta, actor.user.user_name));
        }
      }
      if (byName.size) await trx("gen_table_column").whereIn("column_id", [...byName.values()].map((column) => column.column_id)).delete();
    });
  }

  async createTable(sql: string, tplWebType: string, actor: LoginUser): Promise<void> {
    const value = sql.trim().replace(/;$/, "");
    if (!/^create\s+table\s+[A-Za-z_][\w]*\s*\(/i.test(value) || /;|\b(drop|delete|update|insert|alter|attach|detach|pragma|grant|revoke)\b/i.test(value)) {
      throw new AppError("建表语句不合法，仅允许单条 CREATE TABLE");
    }
    await this.deps.db.raw(value);
    const name = /^create\s+table\s+`?([A-Za-z_][\w]*)`?/i.exec(value)?.[1];
    if (name) await this.importTables([name], tplWebType, actor);
  }

  async preview(tableId: number): Promise<Record<string, string>> {
    return (await this.artifacts(tableId)).preview;
  }

  private async artifacts(tableId: number): Promise<GeneratorArtifacts> {
    const table = await this.table(tableId);
    const columns = await this.deps.db("gen_table_column").where({ table_id: tableId }).orderBy("sort");
    let subTable: GeneratorTable | undefined;
    if (table.tpl_category === "sub" && table.sub_table_name) {
      const record = await this.deps.db("gen_table").where({ table_name: table.sub_table_name }).first();
      if (!record) throw new AppError("关联子表不存在或尚未导入");
      const subColumns = await this.deps.db("gen_table_column").where({ table_id: record.table_id }).orderBy("sort");
      subTable = { table: toCamel(record), columns: subColumns.map((item) => toCamel(item)) };
    }
    return renderGeneratorArtifacts({ ...toCamel(table), ...parseOptions(table.options) }, columns.map((item) => toCamel(item)), subTable);
  }

  async zip(tableNames: string[]): Promise<Buffer> {
    const zip = new JSZip();
    const files = new Map<string, string>();
    for (const name of tableNames) {
      const table = await this.deps.db("gen_table").where({ table_name: name }).first();
      if (!table) throw new AppError(`生成表配置不存在: ${name}`);
      const rendered = (await this.artifacts(Number(table.table_id))).files;
      for (const [path, content] of Object.entries(rendered)) {
        if (path.startsWith("src/extensions/") && files.has(path)) throw new AppError("多个模块的标识相同，请更换业务名");
        if (path === "vue/types/api/index-bak.ts" && files.has(path)) {
          const exports = content.split("\n").filter((line) => line.startsWith("export * from"));
          files.set(path, `${files.get(path)}\n${exports.join("\n")}`);
        } else files.set(path, content);
      }
    }
    for (const [path, content] of files) zip.file(path, content);
    return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  }

  async generateToPath(tableName: string): Promise<void> {
    if (!this.deps.config.GEN_ALLOW_OVERWRITE) throw new AppError("【系统预设】不允许生成文件覆盖到本地");
    const table = await this.deps.db("gen_table").where({ table_name: tableName }).first();
    if (!table) throw new AppError("生成表配置不存在");
    if (table.tpl_web_type === "web") throw new AppError("揽星模块需下载 ZIP 并使用本地安装工具进行变更预检");
    const files = (await this.artifacts(Number(table.table_id))).backendFiles;
    const root = resolve(this.deps.config.GEN_ROOT);
    const configured = String(table.gen_path || "/");
    const base = configured === "/" ? root : resolve(root, configured.replace(/^\/+/, ""));
    if (base !== root && !base.startsWith(`${root}${sep}`)) throw new AppError("生成路径超出允许目录");
    for (const [path, content] of Object.entries(files)) {
      const target = resolve(base, path);
      if (!target.startsWith(`${base}${sep}`)) throw new AppError("生成文件路径非法");
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, "utf8");
    }
  }

  private async table(tableId: number): Promise<Record<string, unknown>> {
    const table = await this.deps.db("gen_table").where({ table_id: tableId }).first();
    if (!table) throw new AppError("生成表配置不存在");
    return table;
  }

  private async validateConfiguration(data: z.infer<typeof updateSchema>, options: Record<string, unknown>): Promise<void> {
    if (data.tplCategory === "tree") {
      const selections = [
        ["treeCode", "树编码字段不能为空"], ["treeParentCode", "树父编码字段不能为空"], ["treeName", "树名称字段不能为空"]
      ] as const;
      const columns = new Set((await this.deps.db("gen_table_column").where({ table_id: data.tableId }).pluck("column_name")).map(String));
      for (const [field, message] of selections) {
        const value = options[field];
        if (typeof value !== "string" || !value) throw new AppError(message);
        if (!columns.has(value)) throw new AppError(`${message.replace("不能为空", "不存在")}: ${value}`);
      }
      return;
    }
    if (data.tplCategory === "sub") {
      if (!data.subTableName) throw new AppError("关联子表的表名不能为空");
      if (!data.subTableFkName) throw new AppError("子表关联的外键名不能为空");
      assertIdentifier(data.subTableName);
      assertIdentifier(data.subTableFkName);
      if (data.subTableName === data.tableName) throw new AppError("关联子表不能与主表相同");
      const subTable = await this.deps.db("gen_table").where({ table_name: data.subTableName }).first();
      if (!subTable) throw new AppError("关联子表不存在或尚未导入");
      const foreignKey = await this.deps.db("gen_table_column").where({ table_id: subTable.table_id, column_name: data.subTableFkName }).first();
      if (!foreignKey) throw new AppError(`子表关联的外键不存在: ${data.subTableFkName}`);
    }
  }

  private async databaseTables(): Promise<TableMeta[]> {
    if (this.deps.config.DB_CLIENT === "mysql2") {
      const rows = await this.deps.db("information_schema.tables").where({ table_schema: this.deps.config.DB_NAME, table_type: "BASE TABLE" }).select("table_name", "table_comment", "create_time", "update_time").orderBy("table_name");
      return rows
        .map((row) => ({
          name: String(row.TABLE_NAME ?? row.table_name),
          comment: String(row.TABLE_COMMENT ?? row.table_comment ?? row.TABLE_NAME ?? row.table_name),
          createTime: row.CREATE_TIME ?? row.create_time ?? null,
          updateTime: row.UPDATE_TIME ?? row.update_time ?? null
        }))
        .filter((row) => row.name !== "app_migrations" && !/^gen_/.test(row.name))
        .map((row) => ({ tableName: row.name, tableComment: row.comment || OFFICIAL_TABLE_COMMENTS[row.name] || row.name, createTime: row.createTime, updateTime: row.updateTime }));
    }
    const rows = await this.deps.db("sqlite_master").where({ type: "table" }).where("name", "not like", "sqlite_%").whereNot("name", "app_migrations").select("name").orderBy("name");
    return rows.filter((row: { name: string }) => !/^gen_/.test(row.name)).map((row: { name: string }) => ({ tableName: String(row.name), tableComment: OFFICIAL_TABLE_COMMENTS[row.name] || String(row.name), createTime: null, updateTime: null }));
  }

  private async databaseColumns(tableName: string): Promise<ColumnMeta[]> {
    assertIdentifier(tableName);
    if (this.deps.config.DB_CLIENT === "mysql2") {
      const rows = await this.deps.db("information_schema.columns").where({ table_schema: this.deps.config.DB_NAME, table_name: tableName }).orderBy("ordinal_position");
      return rows.map((row) => {
        const key = String(row.COLUMN_KEY ?? row.column_key);
        const columnName = String(row.COLUMN_NAME ?? row.column_name);
        const comment = String(row.COLUMN_COMMENT ?? row.column_comment ?? "");
        return { columnName, columnComment: comment || OFFICIAL_COLUMN_COMMENTS[`${tableName}.${columnName}`] || "", columnType: String(row.COLUMN_TYPE ?? row.column_type), dataType: String(row.DATA_TYPE ?? row.data_type), isPk: key === "PRI", isIncrement: String(row.EXTRA ?? row.extra).includes("auto_increment"), isRequired: String(row.IS_NULLABLE ?? row.is_nullable).toLowerCase() === "no" && key !== "PRI", sort: Number(row.ORDINAL_POSITION ?? row.ordinal_position) };
      });
    }
    const result = await this.deps.db.raw(`PRAGMA table_info(\`${tableName}\`)`);
    const rows = Array.isArray(result) ? result : [];
    return rows.map((row: Record<string, unknown>) => ({ columnName: String(row.name), columnComment: OFFICIAL_COLUMN_COMMENTS[`${tableName}.${String(row.name)}`] || String(row.name), columnType: String(row.type), dataType: String(row.type).split("(")[0]!.toLowerCase(), isPk: Number(row.pk) > 0, isIncrement: Number(row.pk) > 0 && /int/i.test(String(row.type)), isRequired: Number(row.notnull) > 0 && Number(row.pk) === 0, sort: Number(row.cid) + 1 }));
  }
}

function assertIdentifier(value: string): void { if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) throw new ValidationError("数据库标识符不合法"); }
function className(table: string): string { return table.split("_").map(capitalize).join(""); }
function businessName(table: string): string { return table.replace(/^(sys_|gen_)/, "").split("_").map((item, index) => index ? capitalize(item) : item).join(""); }
function capitalize(value: string): string { return value ? value[0]!.toUpperCase() + value.slice(1) : value; }
function propertyName(column: string): string { return column.split("_").map((item, index) => index ? capitalize(item) : item).join(""); }
function inferGeneratorType(type: string): string { const value = type.toLowerCase(); if (/bigint/.test(value)) return "Long"; if (/int/.test(value)) return "Integer"; if (/decimal|numeric|double|float/.test(value)) return "BigDecimal"; if (/date|time/.test(value)) return "Date"; return "String"; }
function inferHtml(name: string, type: string): string { if (name.endsWith("status")) return "radio"; if (name.endsWith("type") || name.endsWith("sex")) return "select"; if (name.endsWith("image")) return "imageUpload"; if (name.endsWith("file")) return "fileUpload"; if (name.endsWith("content")) return "editor"; if (/text/i.test(type) || name.endsWith("remark")) return "textarea"; if (/date|time/.test(type)) return "datetime"; return "input"; }
function columnRow(tableId: number, meta: ColumnMeta, username: string): Record<string, unknown> {
  const field = propertyName(meta.columnName);
  const notEdit = ["id", "create_by", "create_time", "del_flag"].includes(meta.columnName);
  const notList = ["id", "create_by", "create_time", "del_flag", "update_by", "update_time"].includes(meta.columnName);
  const notQuery = ["id", "create_by", "create_time", "del_flag", "update_by", "update_time", "remark"].includes(meta.columnName);
  return { table_id: tableId, column_name: meta.columnName, column_comment: meta.columnComment, column_type: meta.columnType, java_type: inferGeneratorType(meta.dataType), java_field: field, is_pk: meta.isPk ? "1" : "0", is_increment: meta.isIncrement ? "1" : "0", is_required: meta.isRequired ? "1" : "0", is_insert: "1", is_edit: !notEdit && !meta.isPk ? "1" : null, is_list: !notList && !meta.isPk ? "1" : null, is_query: !notQuery && !meta.isPk ? "1" : null, query_type: meta.columnName.endsWith("name") ? "LIKE" : "EQ", html_type: inferHtml(meta.columnName, meta.dataType), dict_type: "", sort: meta.sort, create_by: username, create_time: new Date() };
}
async function page(query: import("knex").Knex.QueryBuilder, paging: PageQuery, id: string, allowed: Record<string, string>, serialize: (item: Record<string, unknown>) => unknown): Promise<{ rows: unknown[]; total: number }> { const count = await query.clone().clearSelect().clearOrder().count<{ total: number | string }>(`${id} as total`).first(); applyOrder(query, paging, allowed, id, "desc"); const total = Number(count?.total ?? 0); const rows = await applyPage(query, paging, total); return { rows: rows.map((item: Record<string, unknown>) => serialize(item)), total }; }

interface GeneratorTable { table: Record<string, unknown>; columns: Array<Record<string, unknown>>; }

function parseOptions(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "string") return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}
