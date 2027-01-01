import Router from "@koa/router";
import type { Knex } from "knex";
import { z } from "zod";
import ExcelJS from "exceljs";
import type { LoginUser } from "../../types.js";
import { AppError, ForbiddenError, ValidationError } from "../../shared/errors.js";
import { success, table } from "../../shared/response.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { resolveDataScopes } from "../auth/data-scope.js";
import { parseDefinition, type Definition } from "./definition.js";
import { crudActions, type BusinessModule } from "./module-types.js";
import { blockPending } from "../work/model.js";
import { recordChange } from "./shared.js";

const idSchema = z.coerce.number().int().positive().safe();
const operators = { LIKE: "like", EQ: "=", NE: "!=", GT: ">", GE: ">=", LT: "<", LE: "<=" };
const metadata = ["dept_id", "create_by_user_id", "rh_revision"];
type Field = Definition["fields"][number];
type Item = Record<string, unknown>;

async function inspect(db: Knex, def: Definition) {
  const conflicts: string[] = [];
  const dicts = [...new Set(def.fields.map(f => f.dict).filter(Boolean))];
  if (dicts.length) {
    const values = await db("sys_dict_data").whereIn("dict_type", dicts).where({ status: "0" }).pluck("dict_type");
    for (const d of dicts) if (!values.includes(d)) conflicts.push("请先配置字典 " + d);
  }
  if (await db.schema.hasTable(def.table)) {
    const info = await db(def.table).columnInfo();
    const fields = [def.pk, ...def.fields.map(f => f.column)];
    for (const name of fields) if (!Object.hasOwn(info, name)) conflicts.push("请先迁移缺少的字段 " + name);
    for (const name of Object.keys(info)) {
      if (!metadata.includes(name) && !fields.includes(name)) conflicts.push("现有表含未知字段 " + name + "，请同步后重新生成");
    }
  }
  return conflicts;
}

async function install(db: Knex, def: Definition) {
  if (!await db.schema.hasTable(def.table)) {
    await db.schema.createTable(def.table, t => {
      t.increments(def.pk);
      for (const f of def.fields) {
        const column = f.kind === "integer" ? t.bigInteger(f.column)
          : f.kind === "number" ? t.double(f.column)
            : f.kind === "date" ? t.date(f.column)
              : f.kind === "datetime" ? t.dateTime(f.column)
                : f.length > 255 ? t.text(f.column) : t.string(f.column, f.length);
        if (f.required) column.notNullable();
      }
    });
  }
  for (const name of metadata) if (!await db.schema.hasColumn(def.table, name)) {
    await db.schema.alterTable(def.table, t => {
      if (name === "rh_revision") t.integer(name).notNullable().defaultTo(1);
      else t.bigInteger(name).nullable().index();
    });
  }
}

export async function scopedModuleRows(db: Knex, def: Definition, actor: LoginUser, action: string | string[]) {
  const scopes = await resolveDataScopes(db, actor, (Array.isArray(action) ? action : [action]).map(key => "business:" + def.id + ":" + key));
  const rows = db(def.table);
  for (const scope of scopes) if (!scope.all) rows.where(q => {
    q.whereIn("dept_id", scope.departmentIds);
    if (scope.self) q.orWhere("create_by_user_id", actor.userId);
  });
  return { rows, scope: scopes[0]! };
}

function fieldValue(field: Field, raw: unknown) {
  if (!["number", "string"].includes(typeof raw)) throw new ValidationError(field.label + "格式不正确");
  const value = String(raw).trim();
  if (field.kind === "number" || field.kind === "integer") {
    const n = Number(value);
    if (!Number.isFinite(n) || (field.kind === "integer" && !Number.isSafeInteger(n))) throw new ValidationError("请检查数字 " + field.label);
    return n;
  }
  if (field.kind === "date") return z.iso.date().parse(value);
  if (field.kind === "datetime") return z.iso.datetime({ local: true }).parse(value.replace(" ", "T")).replace("T", " ").slice(0, 19);
  if (value.length > field.length) throw new ValidationError(field.label + "最多 " + field.length + " 个字符");
  return value;
}

async function values(db: Knex, def: Definition, input: Item, edit: boolean) {
  const result: Item = {};
  for (const f of def.fields) {
    if (!(edit ? f.edit : f.insert)) continue;
    const value = input[f.key];
    if (edit && value === undefined) continue;
    if (value === undefined || value === null || !String(value).trim()) {
      if (f.required) throw new ValidationError(f.label + "不能为空");
      if (value !== undefined) result[f.column] = null;
      continue;
    }
    const parsed = fieldValue(f, value);
    if (f.dict && !await db("sys_dict_data").where({ dict_type: f.dict, dict_value: String(parsed), status: "0" }).first()) {
      throw new ValidationError("请选择有效的" + f.label);
    }
    result[f.column] = parsed;
  }
  if (edit && !Object.keys(result).length) throw new ValidationError("没有可修改的字段");
  return result;
}

function output(def: Definition, row: Item, detail = false) {
  const data: Item = { [def.key]: row[def.pk], revision: row.rh_revision };
  for (const f of def.fields) {
    if (!f.list && !(detail && (f.edit || f.insert))) continue;
    const raw = row[f.column];
    const value = raw instanceof Date ? new Date(raw.getTime() - raw.getTimezoneOffset() * 60000).toISOString() : raw;
    data[f.key] = value == null ? null : f.kind === "date" ? String(value).slice(0, 10) :
      f.kind === "datetime" ? String(value).replace(" ", "T").slice(0, 19) : f.dict ? String(value) : raw;
  }
  return data;
}

export function defineGeneratedModule(input: unknown): BusinessModule {
  const def = parseDefinition(input);
  const { id, title, version } = def;
  const endpoint = "/business/" + id;
  const prefix = "business:" + id;
  const permit = (action: string) => hasPermission(prefix + ":" + action);
  return {
    id, title, version, endpoint, component: "extensions/" + id + "/index", path: endpoint, prefix,
    table: def.table, description: "单表台账，支持筛选、详情、编辑与 Excel 导出。",
    ownership: "所属部门与创建人", actions: { ...crudActions }, dependencies: [],
    async search(db, actor, query, ids) {
      const label = def.fields.find(field => field.list && field.kind === "text" && field.query);
      if (!label) return [];
      const { rows } = await scopedModuleRows(db, def, actor, ["list", "query"]);
      if (ids) rows.whereIn(def.pk, ids);
      if (query) rows.where(label.column, "like", "%" + query + "%");
      return rows.orderBy(def.pk, "desc").limit(ids?.length ?? 6).select({ id: def.pk, name: label.column });
    },
    inspect: db => inspect(db, def), install: db => install(db, def),
    create({ db }, auth) {
      const router = new Router({ prefix: endpoint });
      router.use(requireAuth(auth));
      async function list(actor: LoginUser, query: Item, exporting = false) {
        const { rows } = await scopedModuleRows(db, def, actor, exporting ? "export" : "list");
        for (const f of def.fields) {
          const raw = query[f.key];
          if (f.query && raw != null && raw !== "") {
            const val = fieldValue(f, raw);
            rows.where(f.column, operators[f.query], f.query === "LIKE" ? "%" + val + "%" : val);
          }
        }
        const total = Number((await rows.clone().count("* as n").first())?.n ?? 0);
        const sort = def.fields.find(f => f.list && f.key === query.orderByColumn)?.column ?? def.pk;
        rows.orderBy(sort, query.isAsc === "asc" ? "asc" : "desc");
        if (!exporting) {
          const size = z.coerce.number().int().min(1).max(200).parse(query.pageSize || 10);
          rows.limit(size).offset((idSchema.parse(query.pageNum || 1) - 1) * size);
        } else if (total > 10000) throw new ValidationError("一次最多导出 10000 条，请缩小筛选范围");
        return { total, rows: (await rows.select()).map((row: Item) => output(def, row)) };
      }
      router.get("/list", permit("list"), async ctx => {
        const page = await list(ctx.state.loginUser!, ctx.query);
        ctx.body = table(page.rows, page.total);
      });
      router.get("/options", permit("list"), async ctx => {
        const names = [...new Set(def.fields.map(f => f.dict).filter(Boolean))];
        const opts = await db("sys_dict_data").whereIn("dict_type", names).where({ status: "0" }).orderBy("dict_sort");
        ctx.body = success(Object.fromEntries(names.map(name => [name,
          opts.filter(row => row.dict_type === name).map(row => ({ value: row.dict_value, label: row.dict_label }))])));
      });
      router.post("/export", permit("export"), async ctx => {
        const page = await list(ctx.state.loginUser!, { ...ctx.query, ...ctx.request.body as Item }, true);
        const book = new ExcelJS.Workbook();
        const sheet = book.addWorksheet("数据");
        sheet.columns = [{ header: "编号", key: def.key, width: 12 }, ...def.fields.filter(f => f.list).map(f => ({ header: f.label, key: f.key, width: 24 }))];
        sheet.addRows(page.rows);
        ctx.type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        ctx.set("Content-Disposition", "attachment; filename=" + id + ".xlsx");
        ctx.body = Buffer.from(await book.xlsx.writeBuffer());
      });
      router.get("/:id", permit("query"), async ctx => {
        const { rows } = await scopedModuleRows(db, def, ctx.state.loginUser!, "query");
        const row = await rows.where(def.pk, idSchema.parse(ctx.params.id)).first();
        if (!row) throw new ForbiddenError("记录不存在或不在授权范围内");
        ctx.body = success(output(def, row, true));
      });
      router.post("/", permit("add"), async ctx => {
        const actor = ctx.state.loginUser!;
        const { scope } = await scopedModuleRows(db, def, actor, "add");
        if (actor.deptId === null || !(scope.all || scope.self || scope.departmentIds.includes(actor.deptId))) throw new ForbiddenError("请先配置所属部门和数据范围");
        const data = await values(db, def, z.record(z.string(), z.unknown()).parse(ctx.request.body), false);
        const key = await db.transaction(async tx => {
          const [pk] = await tx(def.table).insert({ ...data, dept_id: actor.deptId, create_by_user_id: actor.userId });
          await recordChange(tx, actor, id, Number(pk), "新增");
          return Number(pk);
        });
        ctx.body = success({ [def.key]: key });
      });
      router.put("/", permit("edit"), async ctx => {
        const data = z.record(z.string(), z.unknown()).parse(ctx.request.body);
        const pk = idSchema.parse(data[def.key]);
        const revision = idSchema.parse(data.revision);
        const actor = ctx.state.loginUser!;
        const fields = await values(db, def, data, true);
        await db.transaction(async tx => {
          const { rows } = await scopedModuleRows(tx, def, actor, "edit");
          const count = await rows.where({ [def.pk]: pk, rh_revision: revision }).update({ ...fields, rh_revision: revision + 1 });
          if (count !== 1) throw new AppError("记录已更新、删除或超出权限范围，请刷新", 409);
          await recordChange(tx, actor, id, pk, "编辑", Object.keys(fields).join("、"));
        });
        ctx.body = success();
      });
      router.delete("/:ids", permit("remove"), async ctx => {
        const ids = z.array(idSchema).min(1).max(200).parse(String(ctx.params.ids).split(","));
        const actor = ctx.state.loginUser!;
        await db.transaction(async tx => {
          await blockPending(tx, id, ids);
          const { rows } = await scopedModuleRows(tx, def, actor, "remove");
          if (await rows.whereIn(def.pk, ids).del() !== ids.length) throw new ForbiddenError("包含不可删除的记录，操作已回滚");
          for (const pk of ids) await recordChange(tx, actor, id, pk, "删除");
        });
        ctx.body = success();
      });
      return router;
    }
  };
}
