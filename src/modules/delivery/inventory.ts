import { createHash } from "node:crypto";
import { statfs } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { Knex } from "knex";
import type { AppDependencies } from "../../types.js";
import { productMigrationIds } from "../../database/product.js";
import { version, compatibility, history } from "../../shared/release.js";
import { AppError } from "../../shared/errors.js";
import { modules } from "../atelier/modules.js";
import { storageBytes } from "../hosting/policy.js";
import { digest } from "./bundle.js";
import { below, type FileCheck } from "./files.js";

export const migrations = [
  "001_core_identity", "002_extended_modules", "003_quartz_schema", "004_official_schema_alignment",
  "005_async_data_tasks", "006_business_customer_example", "007_file_upload_sessions", "008_file_upload_options",
  "009_file_upload_chunks", "010_active_customer_name", ...productMigrationIds
];

export function validBaseline(applied: string[]) {
  return applied.length >= 10 && applied.every((id, i) => migrations[i] === id);
}

export async function ledger(db: Knex) {
  const applied: string[] = await db.schema.hasTable("app_migrations") ? await db("app_migrations").orderBy("id").pluck("id") : [];
  return { applied, pending: migrations.filter(id => !applied.includes(id)), unknown: applied.filter(id => !migrations.includes(id)) };
}

// A fresh installation may not have created its archive folder yet. Check its mount, not the executable's.
async function freeBytes(path: string) {
  let directory = resolve(path);
  for (;;) {
    try {
      const disk = await statfs(directory);
      return disk.bavail * disk.bsize;
    } catch (error) {
      const parent = dirname(directory);
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || parent === directory) return null;
      directory = parent;
    }
  }
}

export async function checks(deps: AppDependencies) {
  const { config: c, db } = deps;
  const schema = await ledger(db);
  const installed = await db.schema.hasTable("rh_module") ? await db("rh_module").orderBy("module_key").select("module_key as id", "version", "enabled") : [];
  const blocked = installed.filter(row => row.enabled && !modules.some(app => app.id === row.id));
  const pending = await db.schema.hasTable("sys_data_task")
    ? Number((await db("sys_data_task").whereIn("status", ["PENDING", "RUNNING"]).count("* as n").first())?.n || 0) : 0;
  const [major, minor] = process.versions.node.split(".").map(Number);
  const available = await freeBytes(c.RELEASE_ROOT);
  const space = available === null || available <= 0 ? "归档空间不足或不可读，请联系管理员" :
    deps.enterprise ? "归档空间可用，企业文件已用 " + ((await storageBytes(c.PROFILE_PATH)) / 1048576).toFixed(2) +
      " / " + deps.enterprise.storageMb + " MiB" : (available / 1073741824).toFixed(2) + " GiB";
  const checks = [
    { name: "Node.js", ok: (major === 22 && minor! >= 20) || (major! === 24 && minor! >= 12) || major! > 24, detail: process.version },
    { name: "数据库", ok: validBaseline(schema.applied), detail: c.DB_CLIENT + " · 已应用 " + schema.applied.length + " 项迁移" +
      (validBaseline(schema.applied) ? schema.pending.length ? "，副本待升级 " + schema.pending.length + " 项" : "" : "，需连续的 010 及以上已知版本") },
    { name: "应用注册", ok: !blocked.length, detail: blocked.length ? "缺少代码 " + blocked.map(item => item.id).join("、") : "已安装 " + installed.length + " 个模块" },
    { name: "后台任务", ok: pending === 0, detail: pending ? "请等待 " + pending + " 项任务完成" : "无排队或运行中的数据任务" },
    { name: "文件与归档", ok: !below(c.PROFILE_PATH, c.RELEASE_ROOT) && !below(c.RELEASE_ROOT, c.PROFILE_PATH), detail: c.FILE_STORAGE_DRIVER + " · 归档须位于独立目录" },
    { name: deps.enterprise ? "企业文件与归档空间" : "归档盘可用空间", ok: available !== null && available > 0, detail: space },
    { name: "调度与外部连接", ok: true, detail: c.REHEARSAL_MODE ? "演练模式，已暂停定时任务与外部投递" :
      deps.enterprise ? "企业实例，仅站内通知" : "常规模式，按配置运行" },
    { name: "部署模式", ok: true, detail: deps.enterprise ? "独立租户库" : c.HOSTED_ENABLED ? "运营平台库，各企业需单独备份" : "独立项目" }
  ];
  return {
    version, compatibility, history, schema, checks, ready: checks.every(item => item.ok), installed,
    compiled: modules.map(({ id, title, version }) => ({ id, title, version }))
  };
}

async function hashRows(db: Knex, table: string, keys: string[], fields?: string[]) {
  const sum = createHash("sha256");
  let count = 0;
  if (await db.schema.hasTable(table)) {
    const stream = db(table).orderBy(keys).select(...(fields ?? ["*"])).stream();
    for await (const row of stream) {
      sum.update(JSON.stringify(row)).update("\n");
      count++;
    }
  }
  return { count, digest: sum.digest("hex") };
}

// Compare stable domain data rather than server logs, transient leases or schema-added columns.
export async function inspectRecords(db: Knex, files: FileCheck[]) {
  const roles = await hashRows(db, "sys_role", ["role_id"], ["role_id", "role_key", "data_scope", "status", "del_flag"]);
  const users = await hashRows(db, "sys_user", ["user_id"], ["user_id", "user_name", "dept_id", "status", "del_flag"]);
  const grants = await hashRows(db, "sys_role_menu", ["role_id", "menu_id"]);
  const assignments = await hashRows(db, "sys_user_role", ["user_id", "role_id"]);
  const scopes = await hashRows(db, "sys_role_dept", ["role_id", "dept_id"]);
  const attachments = await hashRows(db, "rh_attachment", ["id"]);
  const settings = await db.schema.hasTable("rh_setting") ? await db("rh_setting").where("setting_key", "brand").first("content") : undefined;
  const tables: Record<string, { count: number; digest: string }> = {};
  for (const app of modules) {
    if (!await db.schema.hasTable(app.table)) continue;
    const fields = app.id === "customer" ? ["customer_id", "customer_name", "contact_name", "dept_id", "create_by_user_id", "phone", "email", "remark", "status", "del_flag"] : undefined;
    if (fields) fields.push(await db.schema.hasColumn(app.table, "owner_user_id") ? "owner_user_id" : "create_by_user_id as owner_user_id");
    const info = await db.raw("PRAGMA table_info(??)", [app.table]) as { pk: number; name: string }[];
    const pk = info.find(row => row.pk)?.name;
    if (pk) tables[app.id] = await hashRows(db, app.table, [pk], fields);
  }
  const permissions = digest([roles, grants, assignments, scopes]);
  const links = await hashRows(db, "sys_menu", ["menu_id"], ["menu_id", "component", "path", "perms", "parent_id", "status"]);
  const work = await hashRows(db, "rh_work", ["id"]);
  const available = new Map(files.map(row => [row.key, row.bytes]));
  if (attachments.count) for (const row of await db("rh_attachment").select("storage_key", "size")) {
    if (available.get("files/" + row.storage_key) !== Number(row.size)) throw new AppError("附件缺失或大小不一致，无法通过核验");
  }
  return { tables, permissions, links, users, attachments, work, brand: digest(settings?.content ?? null) };
}
