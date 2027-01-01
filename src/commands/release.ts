import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createDependencies } from "../app.js";
import { loadConfig } from "../config/env.js";
import { relocate } from "../modules/hosting/relocation.js";
import { createDatabase } from "../database/database.js";
import { AppError } from "../shared/errors.js";
import { backup, packArchive, restoreCopy, unpackArchive, verifyArchive } from "../modules/delivery/archive.js";
import { checks } from "../modules/delivery/inventory.js";
import { exists, below, ensurePrivate, checksum } from "../modules/delivery/files.js";
import { copyTables, openPortable, restoreBucket } from "../modules/delivery/portable-db.js";

const help = [
  "check                           环境、版本和待执行迁移",
  "backup [归档根目录]              将项目写入全新的编号目录",
  "verify <备份目录>                比对备份文件和清单",
  "pack <备份目录> <归档.tar.gz>     压缩并输出文件摘要",
  "unpack <归档.tar.gz> <新目录>     读取并核验归档",
  "drill <备份目录>                 在临时目录恢复并执行迁移",
  "restore <备份目录> <新目录>       恢复原版副本，保留认证失效措施",
  "upgrade <备份目录> <新目录>       生成已迁移候选副本，核对数据和定制代码",
  "to-tenant <备份目录> <套餐.json> [--apply 预检摘要]   在停服平台上验证或迁入独立企业",
  "to-mysql <备份目录> <空库名>      向配置的 MySQL 服务器的独立空库迁移副本",
  "to-s3 <备份目录> <空前缀>         将文件恢复到预先创建的 S3 存储桶的空前缀"
];
async function run() {
  const [action, source, output] = process.argv.slice(2);
  if (!action || action === "--help") return help;
  const config = loadConfig();
  if (action === "check" || action === "backup") {
    if (config.DB_CLIENT === "better-sqlite3" && !await exists(config.DB_FILENAME)) throw new AppError("找不到已初始化的数据库，请先确认 DB_FILENAME");
    if (source) config.RELEASE_ROOT = resolve(source);
    const deps = createDependencies({ ...config, DB_SLAVE_ENABLED: false, CACHE_DRIVER: "memory" });
    try {
      if (action === "check") return await checks(deps);
      const item = await backup(deps);
      return { ...item, directory: resolve(config.RELEASE_ROOT, item.id) };
    } finally { await deps.db.destroy(); await deps.cache.close(); }
  }
  if (!source) throw new AppError("请填写备份位置");
  if (action === "verify") {
    const data = await verifyArchive(source);
    return { id: data.id, scope: data.scope, files: data.files.length, version: data.version, verified: true };
  }
  if (action === "drill") {
    const target = resolve(config.RELEASE_ROOT, ".drill-" + randomUUID());
    await ensurePrivate(resolve(config.RELEASE_ROOT));
    try { return await restoreCopy(config, source, target, { upgrade: true }); }
    finally { await rm(target, { recursive: true, force: true }); }
  }
  if (!output) throw new AppError("请指定新的目标位置");
  if (["restore", "upgrade"].includes(action)) return restoreCopy(config, source, output, { upgrade: action === "upgrade" });
  if (action === "to-tenant") {
    const flags = process.argv.slice(5);
    if (flags.length && (flags[0] !== "--apply" || flags.length !== 2 || !/^[a-f0-9]{64}$/.test(flags[1]!))) throw new AppError("请先预检，再用 --apply 和摘要确认");
    if (config.DB_CLIENT === "better-sqlite3" && !await exists(config.DB_FILENAME)) throw new AppError("请配置已初始化的运营平台库");
    const db = createDatabase(config);
    try { return await relocate(config, db, source, JSON.parse(await readFile(output, "utf8")), flags[1]); }
    finally { await db.destroy(); }
  }
  if (action === "to-mysql" || action === "to-s3") {
    const dest = resolve(config.RELEASE_ROOT, ".transfer-" + randomUUID());
    await ensurePrivate(resolve(config.RELEASE_ROOT));
    try {
      await restoreCopy(config, source, dest, { upgrade: true });
      if (action === "to-mysql") {
        if (!/^[a-zA-Z][a-zA-Z0-9_]{1,62}$/.test(output) || output.toLowerCase() === config.DB_NAME.toLowerCase()) throw new AppError("请提供单独的空数据库");
        const db = createDatabase({ ...config, DB_CLIENT: "mysql2", DB_NAME: output });
        const src = openPortable(config, join(dest, "workspace.sqlite"));
        try { await copyTables(src, db); }
        finally { await db.destroy(); await src.destroy(); }
      } else {
        if (!/^[a-zA-Z0-9_-]{3,80}$/.test(output) || output === config.S3_PREFIX) throw new AppError("请指定独立的对象存储前缀");
        await restoreBucket({ ...config, S3_PREFIX: output }, dest);
      }
      return { verified: true, action, destination: output };
    } finally { await rm(dest, { recursive: true, force: true }); }
  }
  if (below(config.PROFILE_PATH, output)) throw new AppError("不能将备份写入公开上传目录");
  if (action === "pack") {
    if (below(source, output)) throw new AppError("不能在备份目录内写入压缩包");
    await pipeline(await packArchive(source), createWriteStream(output, { flags: "wx", mode: 0o600 }));
    return { archive: output, sha256: await checksum(output) };
  }
  if (action === "unpack") {
    await unpackArchive(source, output);
    return { folder: output, verified: true };
  }
  throw new AppError("未知操作，执行 release --help 查看命令");
}
try { console.log(JSON.stringify(await run(), null, 2)); }
catch (error) {
  console.error(error instanceof AppError ? error.message : "操作未完成，请核对数据库、存储权限和归档格式", (error as NodeJS.ErrnoException).code || "");
  process.exitCode = 1;
}
