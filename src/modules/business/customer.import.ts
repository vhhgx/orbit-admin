import type { File } from "formidable";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import ExcelJS from "exceljs";
import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError, ForbiddenError, ValidationError } from "../../shared/errors.js";
import { createCustomerSchema } from "./customer.schema.js";
import { canCustomer, customerScope, inScope, phonePolicy } from "./customer.policy.js";
import { CustomerService } from "./customer.service.js";

export const templateVersion = "customer-v1";
export const customerHeaders = {
  customerName: "客户名称", contactName: "联系人", phone: "手机号", email: "邮箱", status: "状态", remark: "备注"
};
type Key = keyof typeof customerHeaders;
const keys = Object.keys(customerHeaders) as Key[];
const rawColumns = keys.map(key => ({ header: customerHeaders[key], key, width: key === "remark" ? 40 : 24 }));
export interface ImportRow {
  row: number; raw: Partial<Record<Key, string>>; kind: "add" | "update" | "skip" | "error";
  reason: string; id?: number; revision?: number
}
export interface ImportPlan { version: string; strategy: string; rows: ImportRow[]; hasPhone: boolean }
const options = z.object({
  version: z.literal(templateVersion), strategy: z.enum(["skip", "reject", "update"]).default("reject"),
  mapping: z.string().max(3000).default("{}"), retryOf: z.uuid().optional()
});

export async function template() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(templateVersion);
  sheet.columns = rawColumns;
  sheet.getRow(1).font = { bold: true };
  sheet.getColumn("phone").numFmt = "@";
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.getCell("A1").note = "必填，客户名称在有效记录中唯一。";
  sheet.getCell("E1").note = "正常填写 0，停用填写 1，新增默认正常。";
  const guide = workbook.addWorksheet("填写说明");
  guide.getColumn(1).width = 100;
  guide.addRows([["客户模板 " + templateVersion], ["请在第一个工作表填写，保留首行列名。"],
    ["已存在的客户可选择跳过、报错或更新，更新仅写入非空字段。"],
    ["错误文件保留原行号和失败原因，修正时请保留原行号。"]]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function normalize(raw: ImportRow["raw"]) {
  const values = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== ""));
  if (values.status === "正常") values.status = "0";
  if (values.status === "停用") values.status = "1";
  return createCustomerSchema.safeParse(values);
}

async function readSheet(file: File) {
  try {
    if (!file.originalFilename?.toLowerCase().endsWith(".xlsx") || file.size > 5 * 1048576) {
      throw new ValidationError("请上传不超过 5 MB 的 .xlsx 文件");
    }
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(file.filepath).catch(() => { throw new ValidationError("工作簿读取失败，请检查文件格式"); });
    const sheet = book.worksheets[0];
    if (!sheet || sheet.rowCount < 2 || sheet.rowCount > 5001 || sheet.columnCount > 50) throw new ValidationError("每次请提交 1 到 5000 行数据，最多 50 列");
    if (/^customer-v/i.test(sheet.name) && sheet.name !== templateVersion) throw new ValidationError("模板版本不匹配，请重新下载");
    return sheet;
  } finally { await rm(file.filepath, { force: true }); }
}

export async function previewImport(deps: AppDependencies, file: File, actor: LoginUser, input: unknown) {
  const sheet = await readSheet(file);
  const opt = options.parse(input);
  const headers: string[] = [];
  const positions = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, index) => {
    const name = cell.text.trim();
    if (!name) return;
    if (positions.has(name)) throw new ValidationError("列名重复，请先区分 " + name);
    headers.push(name);
    positions.set(name, index);
  });
  let overrides: Record<string, string>;
  try { overrides = z.record(z.string(), z.string().max(128)).parse(JSON.parse(opt.mapping)); }
  catch { throw new ValidationError("字段映射无效"); }
  const mapping: Record<string, string> = {};
  for (const key of keys) {
    const name = overrides[key] ?? [customerHeaders[key], key, ...(key === "phone" ? ["电话", "联系电话"] : [])].find(label => positions.has(label)) ?? "";
    if (name && !positions.has(name)) throw new ValidationError("工作簿中找不到列 " + name);
    mapping[key] = name;
  }
  const chosen = Object.values(mapping).filter(Boolean);
  if (new Set(chosen).size !== chosen.length) throw new ValidationError("多个字段不能映射到同一列");
  if (!mapping.customerName) return { headers, mapping, message: "请选择客户名称对应的列后重新试算" };
  const scope = await customerScope(deps.db, actor, "import");
  const addScope = canCustomer(actor, "add") ? await customerScope(deps.db, actor, "add") : undefined;
  const editScope = canCustomer(actor, "edit") ? await customerScope(deps.db, actor, "edit") : undefined;
  const rights = await phonePolicy(deps.db, actor);
  const claimed = new Set<string>();
  const rows: ImportRow[] = [];
  const retry = new Set<number>();
  if (opt.retryOf) {
    if (!await deps.db("sys_data_task").where({ task_id: opt.retryOf, owner_user_id: actor.userId, task_type: "CUSTOMER_IMPORT" }).first()) {
      throw new ForbiddenError("原导入任务不可用");
    }
    const failed = await deps.db("sys_data_task_item").where({ task_id: opt.retryOf, status: "FAILURE" }).pluck("row_number");
    for (const number of failed) retry.add(Number(number));
    if (!positions.has("原行号") || !retry.size) throw new ValidationError("请使用此任务生成的错误文件，并保留原行号");
  }
  let hasPhone = false;
  for (let line = 2; line <= sheet.rowCount; line++) {
    const source = sheet.getRow(line);
    const get = (name: string) => positions.has(name) ? source.getCell(positions.get(name)!).text.trim() : "";
    const raw = Object.fromEntries(keys.map(key => [key, get(mapping[key]!)])) as Record<Key, string>;
    if (!Object.values(raw).some(Boolean)) continue;
    if (raw.phone) hasPhone = true;
    const row = opt.retryOf ? Number(get("原行号")) : line;
    if (opt.retryOf && !retry.delete(row)) throw new ValidationError("重试仅接受原任务失败的行号，每行只能提交一次");
    const entry: ImportRow = { row, raw, kind: "error", reason: "" };
    rows.push(entry);
    const parsed = normalize(raw);
    const name = raw.customerName;
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      entry.reason = customerHeaders[issue?.path[0] as Key] + "格式不正确或为空";
      continue;
    }
    if (claimed.has(name)) {
      entry.kind = opt.strategy === "skip" ? "skip" : "error";
      entry.reason = "文件内客户名称重复";
      continue;
    }
    claimed.add(name);
    const existing = await deps.db("biz_customer").where({ del_flag: "0", customer_name: name }).first();
    const owner = {
      deptId: existing?.dept_id ?? actor.deptId, ownerUserId: existing?.owner_user_id ?? existing?.create_by_user_id ?? actor.userId,
      createByUserId: existing?.create_by_user_id ?? actor.userId
    };
    if (!owner.deptId || !inScope(scope, actor, owner)) { entry.reason = "不在允许的导入范围内"; continue; }
    if (raw.phone && !rights.forRow(owner).editable) { entry.reason = "无手机号录入权限"; continue; }
    if (!existing) {
      if (addScope && inScope(addScope, actor, owner)) entry.kind = "add";
      else entry.reason = "无新增权限";
    } else if (opt.strategy === "update") {
      if (editScope && inScope(editScope, actor, owner)) {
        entry.kind = "update";
        entry.id = existing.customer_id;
        entry.revision = existing.revision;
      } else entry.reason = "无更新权限";
    } else {
      entry.kind = opt.strategy === "skip" ? "skip" : "error";
      entry.reason = "客户名称已存在";
    }
  }
  if (!rows.length) throw new ValidationError("未发现有效数据行，请检查表头映射");
  const plan: ImportPlan = { version: templateVersion, strategy: opt.strategy, rows, hasPhone };
  const id = randomUUID();
  const expiresAt = Date.now() + 900000;
  const payload = JSON.stringify(plan);
  if (Buffer.byteLength(payload) > 9 * 1048576) throw new ValidationError("试算内容过大，请拆分文件");
  await deps.db("rh_batch").insert({ id, domain: "customer.import", user_id: actor.userId, payload, expires_at: expiresAt });
  return {
    id, version: templateVersion, headers, mapping, expiresAt,
    counts: Object.fromEntries(["add", "update", "skip", "error"].map(key => [key, rows.filter(r => r.kind === key).length])),
    rows: rows.slice(0, 500).map(r => ({ row: r.row, name: r.raw.customerName?.slice(0, 100), kind: r.kind, reason: r.reason }))
  };
}

export async function importOne(deps: AppDependencies, actor: LoginUser, entry: ImportRow) {
  if (entry.kind === "error") throw new AppError(entry.reason);
  if (entry.kind === "skip") return;
  const parsed = normalize(entry.raw);
  if (!parsed.success) throw new ValidationError("字段校验失败");
  const service = new CustomerService(deps);
  const scope = await customerScope(deps.db, actor, "import");
  if (entry.kind === "add") {
    if (!actor.deptId || !inScope(scope, actor, { deptId: actor.deptId, ownerUserId: actor.userId, createByUserId: actor.userId })) throw new ForbiddenError();
    await service.create(parsed.data, actor);
  } else {
    const record = await deps.db("biz_customer").where({ customer_id: entry.id, revision: entry.revision, del_flag: "0" }).first();
    if (!record || !inScope(scope, actor, { deptId: record.dept_id, ownerUserId: record.owner_user_id, createByUserId: record.create_by_user_id })) {
      throw new AppError("记录或权限已变化，请重新试算");
    }
    const { status, ...values } = parsed.data;
    await service.update({ ...values, ...(entry.raw.status ? { status } : {}), customerId: entry.id!, revision: entry.revision }, actor);
  }
}

export async function importErrors(plan: ImportPlan, failed: Map<number, string>, allowPhone: boolean) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(templateVersion);
  sheet.columns = [{ header: "原行号", key: "row", width: 12 }, ...rawColumns, { header: "失败原因", key: "reason", width: 50 }];
  for (const entry of plan.rows) if (failed.has(entry.row)) {
    sheet.addRow({ ...entry.raw, phone: allowPhone ? entry.raw.phone || "" : "", row: entry.row, reason: failed.get(entry.row) });
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
