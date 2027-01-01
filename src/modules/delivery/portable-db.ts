import { createHash } from "node:crypto";
import { chmod, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import type Database from "better-sqlite3";
import type { Knex } from "knex";
import type { AppConfig } from "../../config/env.js";
import { createDatabase } from "../../database/database.js";
import { migrateDatabase } from "../../database/migrate.js";
import { AppError } from "../../shared/errors.js";
import { modules } from "../atelier/modules.js";
import { S3FileStorage } from "../common/s3-file-storage.js";
import { inside, inventory } from "./files.js";
import { ledger, validBaseline } from "./inventory.js";

export function openPortable(config: AppConfig, filename: string) {
  return createDatabase({ ...config, DB_CLIENT: "better-sqlite3", DB_FILENAME: filename });
}
async function tableNames(db: Knex) {
  return (db.client.config.client === "mysql2"
    ? await db("information_schema.tables").where({ table_schema: db.client.config.connection.database, table_type: "BASE TABLE" }).pluck("TABLE_NAME")
    : await db("sqlite_master").where({ type: "table" }).whereNot("name", "like", "sqlite_%").pluck("name")) as string[];
}

async function primaryKey(db: Knex, table: string, fallback: string[]) {
  const names = db.client.config.client === "mysql2"
    ? await db("information_schema.statistics")
      .where({ table_schema: db.client.config.connection.database, table_name: table, index_name: "PRIMARY" })
      .orderBy("SEQ_IN_INDEX").pluck("COLUMN_NAME") as string[]
    : (await db.raw("PRAGMA table_info(??)", [table]) as { name: string; pk: number }[])
      .filter(row => row.pk).sort((a, b) => a.pk - b.pk).map(row => row.name);
  return names.length ? names : fallback;
}

// MySQL copies use application migrations to create tables. Archives contain no executable migration scripts.
export async function copyTables(source: Knex, target: Knex) {
  if ((await tableNames(target)).length) throw new AppError("恢复需指定全新的空库");
  const schema = await ledger(source);
  if (!validBaseline(schema.applied)) throw new AppError("复制需要连续且受支持的迁移记录");
  if (schema.pending.length && target.client.config.client === "mysql2") throw new AppError("请先对副本完成迁移");
  const tables = await tableNames(source);
  // Quartz defines job → trigger → trigger-type foreign keys in both engines.
  const rank = (name: string) => name === "QRTZ_JOB_DETAILS" ? 0 : name === "QRTZ_TRIGGERS" ? 1 : 2;
  tables.sort((a, b) => rank(a) - rank(b));
  await migrateDatabase(target, { through: schema.applied.at(-1)! });
  for (const mod of modules) if (tables.includes(mod.table)) await mod.install?.(target);
  const allowed = new Set(await tableNames(target));
  const unsupported = tables.filter(table => !allowed.has(table));
  if (unsupported.length) throw new AppError("存在未注册的自定义表，请先单独归档并注册对应模块 " + unsupported.join("、"));
  const mysql = target.client.config.client === "mysql2";
  await source.transaction(async reader => {
    await target.transaction(async writer => {
      for (const table of tables) {
        if (table === "app_migrations") continue;
        const columns = await writer(table).columnInfo();
        const sourceInfo = await reader(table).columnInfo();
        const keys = Object.keys(sourceInfo);
        if (keys.some(key => !Object.hasOwn(columns, key))) throw new AppError("自定义字段与目标结构不一致 " + table);
        const order = await primaryKey(reader, table, keys);
        const size = Math.max(1, Math.floor(500 / Math.max(keys.length, 1)));
        let count = 0;
        for (;;) {
          const rows = await reader(table).orderBy(order).limit(size).offset(count);
          if (!rows.length) break;
          for (const row of rows) for (const key of keys) {
            if (mysql && typeof row[key] === "number" && /^(?:date|timestamp)/i.test(columns[key]!.type)) row[key] = new Date(row[key]);
            if (!mysql && row[key] instanceof Date) row[key] = row[key].getTime();
          }
          await writer(table).insert(rows);
          count += rows.length;
        }
        const actual = Number((await writer(table).count("* as n").first())?.n);
        if (actual !== count) throw new AppError("迁移记录数不一致 " + table);
      }
    });
  }, ...(source.client.config.client !== "mysql2" ? [] : [{ isolationLevel: "repeatable read" as const }]));
}

export async function backupDatabase(db: Knex, config: AppConfig, filename: string) {
  if (config.DB_CLIENT === "better-sqlite3") {
    const connection = await db.client.acquireConnection() as Database.Database;
    try { await connection.backup(filename); }
    finally { await db.client.releaseConnection(connection); }
  } else {
    const target = openPortable(config, filename);
    try { await copyTables(db, target); }
    finally { await target.destroy(); }
  }
  await chmod(filename, 0o600);
}

export async function backupFiles(config: AppConfig, dest: string) {
  await mkdir(dest, { mode: 0o700 });
  if (config.FILE_STORAGE_DRIVER === "local") {
    const files = await inventory(config.PROFILE_PATH, dest);
    const current = await inventory(config.PROFILE_PATH);
    if (JSON.stringify(files) !== JSON.stringify(current)) throw new AppError("备份期间文件发生变化，请暂停写入后重试");
    return;
  }
  const bucket = new S3FileStorage({ ...config, S3_AUTO_CREATE_BUCKET: false });
  try {
    const source = await bucket.listObjects();
    for (const { key } of source) {
      const path = inside(dest, key);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await pipeline(await bucket.open(key), createWriteStream(path, { flags: "wx", mode: 0o600 }));
    }
    if (JSON.stringify(source) !== JSON.stringify(await bucket.listObjects())) throw new AppError("备份期间对象发生变化，请暂停写入后重试");
  } finally { bucket.close(); }
}

export async function restoreBucket(config: AppConfig, folder: string) {
  const storage = new S3FileStorage({ ...config, S3_AUTO_CREATE_BUCKET: false });
  try {
    if ((await storage.listObjects()).length) throw new AppError("恢复只能写入新的空存储桶或独立空前缀");
    for (const entry of await inventory(join(folder, "files"))) {
      const result = await storage.put(entry.key, inside(join(folder, "files"), entry.key));
      const sum = createHash("sha256");
      for await (const chunk of await storage.open(entry.key)) sum.update(chunk);
      if (entry.bytes !== result.size || sum.digest("hex") !== entry.sha256) throw new AppError("对象恢复校验失败");
    }
  } finally { storage.close(); }
}
