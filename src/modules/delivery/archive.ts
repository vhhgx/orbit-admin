import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, readdir, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { create as pack, extract as unpack } from "tar";
import { z } from "zod";
import type { AppConfig } from "../../config/env.js";
import type { AppDependencies } from "../../types.js";
import { migrateDatabase } from "../../database/migrate.js";
import { AppError } from "../../shared/errors.js";
import { version, compatibility, versionForSchema } from "../../shared/release.js";
import { checksum, assertPlain, inventory, below, ensurePrivate, exists, collectCustomizations, inside, customDirectories, customFiles } from "./files.js";
import { backupDatabase, backupFiles, openPortable } from "./portable-db.js";
import { digest } from "./bundle.js";
import { checks, inspectRecords, ledger, validBaseline } from "./inventory.js";

type Counts = Awaited<ReturnType<typeof inspectRecords>>;
const archiveId = z.uuid();
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const counter = z.strictObject({ count: z.number().int().nonnegative(), digest: hash });
const manifestLimit = 64 * 1024 * 1024;
function permittedKey(key: string) {
  if (key === databaseFile || key.startsWith("files/")) return true;
  if (!key.startsWith("project/")) return false;
  const file = key.slice(8);
  return customFiles.includes(file) || customDirectories.some(root => file.startsWith(root + "/"));
}
const header = z.strictObject({
  format: z.literal("orbit-admin-archive/1"), id: archiveId, scope: z.string().min(1).max(40), createdAt: z.number().int(),
  version: z.string().max(40), database: z.enum(["better-sqlite3", "mysql2"]), storage: z.enum(["s3", "local"]),
  applied: z.array(z.string().max(100)).refine(validBaseline), records: z.strictObject({
    tables: z.record(z.string().min(1).max(100), counter), permissions: hash, links: counter,
    users: counter, attachments: counter, work: counter, brand: hash
  }),
  files: z.array(z.strictObject({ key: z.string().refine(permittedKey), sha256: hash, bytes: z.number().int().nonnegative() }))
});
type Archive = z.infer<typeof header>;
export const archiveScope = (deps: AppDependencies) => deps.enterprise?.id || (deps.config.HOSTED_ENABLED ? "_platform" : "_main");
const databaseFile = "workspace.sqlite";

function compact(data: Archive) {
  const record = data.records;
  return {
    id: data.id, version: data.version, scope: data.scope, createdAt: data.createdAt, applied: data.applied,
    database: data.database, storage: data.storage, files: data.files.filter(f => f.key.startsWith("files/")).length,
    custom: data.files.filter(f => f.key.startsWith("project/")).length,
    bytes: data.files.reduce((sum, f) => sum + f.bytes, 0),
    users: record.users.count, grants: record.permissions, attachments: record.attachments.count,
    records: Object.fromEntries(Object.entries(record.tables).map(([name, row]) => [name, row.count]))
  };
}

async function readManifest(folder: string, scope?: string): Promise<Archive> {
  const path = join(folder, "manifest.json");
  await assertPlain(path);
  const info = await stat(path);
  if (!info.isFile() || info.size > manifestLimit) throw new AppError("归档清单超出读取范围");
  const manifest = header.parse(JSON.parse(await readFile(path, "utf8")));
  if (manifest.version !== versionForSchema(manifest.applied.at(-1))) throw new AppError("归档版本与迁移记录不匹配");
  if (scope && manifest.scope !== scope) throw new AppError("归档不属于当前环境");
  return manifest;
}

export async function verifyArchive(folder: string, scope?: string) {
  const manifest = await readManifest(folder, scope);
  const actual = await inventory(folder, undefined, key => key !== "manifest.json");
  if (!actual.find(entry => entry.key === databaseFile) || digest(manifest.files) !== digest(actual)) {
    throw new AppError("归档内容与清单不符，请检查备份完整性");
  }
  return manifest;
}

export async function listArchives(deps: AppDependencies, rejected: string[] = []) {
  const root = resolve(deps.config.RELEASE_ROOT);
  if (!await exists(root)) return [];
  await assertPlain(root);
  const archives = [];
  for (const item of await readdir(root, { withFileTypes: true })) {
    if (!item.isDirectory() || !archiveId.safeParse(item.name).success) continue;
    const folder = join(root, item.name);
    try {
      const manifest = await readManifest(folder, archiveScope(deps));
      if (manifest.id !== item.name) throw new AppError("归档目录与清单不匹配");
      archives.push(compact(manifest));
    } catch { rejected.push(item.name); }
  }
  return archives.sort((a, b) => b.createdAt - a.createdAt);
}

async function inspectCopy(config: AppConfig, folder: string, files: Archive["files"]) {
  const db = openPortable(config, join(folder, databaseFile));
  try {
    const result = await db.raw("PRAGMA quick_check");
    if (result.length !== 1 || result[0]?.quick_check !== "ok") throw new AppError("数据库完整性检查失败");
    const schema = await ledger(db);
    if (schema.unknown.length) throw new AppError("请使用与归档匹配的更高版本");
    if (!validBaseline(schema.applied)) throw new AppError("请先核对迁移记录并迁移到 0.1 基线，再执行升级");
    return { applied: schema.applied, records: await inspectRecords(db, files) };
  } finally { await db.destroy(); }
}

const creating = new WeakSet<AppDependencies>();
export async function backup(deps: AppDependencies, projectRoot = process.cwd()) {
  if (creating.has(deps)) throw new AppError("正在备份，请勿重复操作", 409);
  creating.add(deps);
  const id = randomUUID();
  const root = resolve(deps.config.RELEASE_ROOT);
  const temp = join(root, "." + id + ".preparing");
  const final = join(root, id);
  let created = false;
  try {
    const review = await checks(deps);
    if (!review.ready) throw new AppError(review.checks.filter(c => !c.ok).map(c => c.name + " " + c.detail).join("，"));
    if (customDirectories.some(key => below(join(projectRoot, key), root))) throw new AppError("备份目录不能位于扩展源码中");
    await ensurePrivate(root);
    await ensurePrivate(temp, true);
    created = true;
    const dbFile = join(temp, databaseFile);
    await backupDatabase(deps.db, deps.config, dbFile);
    await backupFiles(deps.config, join(temp, "files"));
    // A hosted customer receives only that customer's database and files.
    if (!deps.enterprise) await collectCustomizations(projectRoot, join(temp, "project"));
    const files = await inventory(temp);
    const before = await inspectCopy(deps.config, temp, files);
    const changes = await inventory(temp);
    if (digest(changes) !== digest(files)) throw new AppError("快照发生变化，请暂停写入后重试");
    const manifest = header.parse({
      format: compatibility.archive, id, scope: archiveScope(deps),
      version: versionForSchema(before.applied.at(-1)),
      database: deps.config.DB_CLIENT,
      storage: deps.config.FILE_STORAGE_DRIVER, createdAt: Date.now(), ...before, files
    });
    const encoded = JSON.stringify(manifest);
    if (Buffer.byteLength(encoded) > manifestLimit) throw new AppError("归档清单超过 64 MiB，请将大规模文件单独归档");
    await writeFile(join(temp, "manifest.json"), encoded, { mode: 0o600, flag: "wx" });
    await rename(temp, final);
    return compact(manifest);
  } catch (error) {
    if (created) await rm(temp, { recursive: true, force: true });
    throw error;
  } finally { creating.delete(deps); }
}

export async function resolveBackup(deps: AppDependencies, id: string) {
  const folder = join(resolve(deps.config.RELEASE_ROOT), archiveId.parse(id));
  const manifest = await verifyArchive(folder, archiveScope(deps));
  if (id !== manifest.id) throw new AppError("备份编号不匹配");
  return folder;
}

function validateRecords(before: Counts, after: Counts) {
  const fields = ["tables", "permissions", "users", "attachments", "work", "brand"] as const;
  for (const field of fields) {
    if (digest(before[field]) !== digest(after[field])) throw new AppError("升级后数据核对失败 " + field);
  }
}

interface BuildOptions {
  expected?: Archive;
  upgrade?: boolean; scope?: string; projectRoot?: string;
  // Test fault injection exercises recovery before publishing a candidate directory.
  afterMigration?: (folder: string) => Promise<void>;
}

export async function restoreCopy(config: AppConfig, source: string, destination: string, options: BuildOptions = {}) {
  const manifest = await verifyArchive(source, options.scope);
  if (options.expected && digest(options.expected) !== digest(manifest)) throw new AppError("归档已变化，请重新预检", 409);
  const dest = resolve(destination);
  if (below(source, dest) || await exists(dest) || below(config.PROFILE_PATH, dest)) {
    throw new AppError("只能恢复到新的独立目录，不可覆盖原库或写入公开目录");
  }
  const parent = dirname(dest);
  await ensurePrivate(parent);
  const temp = join(parent, ".candidate-" + randomUUID());
  await ensurePrivate(temp, true);
  try {
    const copied = await inventory(source, temp, key => key !== "manifest.json");
    if (digest(copied) !== digest(manifest.files)) throw new AppError("备份在复制期间发生变化");
    await mkdir(join(temp, "files"), { recursive: true, mode: 0o700 });
    const original = await inspectCopy(config, temp, copied);
    if (digest(original.applied) !== digest(manifest.applied) || digest(original.records) !== digest(manifest.records)) throw new AppError("备份校验失败，请核对归档版本");
    const db = openPortable(config, join(temp, databaseFile));
    try {
      if (options.upgrade) await migrateDatabase(db);
      if (await db.schema.hasTable("rh_login_state")) await db("rh_login_state").del();
      if (await db.schema.hasTable("rh_invitation")) await db("rh_invitation").whereNull("used_at").del();
      if (await db.schema.hasTable("rh_setting")) await db("rh_setting").whereIn("setting_key", ["support.grant"]).del();
    } finally { await db.destroy(); }
    await options.afterMigration?.(temp);
    const current = await inventory(temp);
    const staticFiles = (entries: Archive["files"]) => entries.filter(row => row.key !== databaseFile);
    if (digest(staticFiles(copied)) !== digest(staticFiles(current))) throw new AppError("附件或扩展文件与归档不符");
    const result = await inspectCopy(config, temp, current);
    validateRecords(original.records, result.records);
    const customChanges = [];
    for (const item of current) if (item.key.startsWith("project/")) {
      const relative = item.key.slice(8);
      const file = inside(options.projectRoot ?? process.cwd(), relative);
      if (!await exists(file) || await checksum(file) !== item.sha256) customChanges.push(relative);
    }
    const summary = {
      archive: manifest.id, scope: manifest.scope, verified: true, upgraded: !!options.upgrade,
      from: manifest.version, target: options.upgrade ? version : manifest.version,
      applied: result.applied.filter(id => !original.applied.includes(id)), pending: (await checkPending(config, temp)),
      customChanges, menuChange: result.records.links.digest !== original.records.links.digest,
      records: compact(manifest).records, attachments: result.records.attachments.count, permissions: result.records.permissions,
      database: databaseFile, storage: "files", pageSources: "project", at: Date.now()
    };
    await writeFile(join(temp, "verification.json"), JSON.stringify(summary, null, 2), { flag: "wx", mode: 0o600 });
    if (await exists(dest)) throw new AppError("恢复目录已存在");
    await rename(temp, dest);
    return summary;
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
}

async function checkPending(config: AppConfig, folder: string) {
  const db = openPortable(config, join(folder, databaseFile));
  try { return (await ledger(db)).pending; }
  finally { await db.destroy(); }
}

export async function rehearse(deps: AppDependencies, id: string) {
  const source = await resolveBackup(deps, id);
  const dest = join(resolve(deps.config.RELEASE_ROOT), ".drill-" + randomUUID());
  try {
    return await restoreCopy(deps.config, source, dest, { scope: archiveScope(deps), upgrade: true });
  } finally { await rm(dest, { force: true, recursive: true }); }
}

export async function packArchive(folder: string) {
  const manifest = await verifyArchive(folder);
  return pack({ cwd: folder, gzip: true, portable: true, noDirRecurse: true }, ["manifest.json", ...manifest.files.map(file => file.key)]);
}

export async function unpackArchive(archive: string, destination: string) {
  await assertPlain(archive);
  if (!(await stat(archive)).isFile()) throw new AppError("需要指定 .tar.gz 文件");
  await ensurePrivate(dirname(resolve(destination)));
  await ensurePrivate(resolve(destination), true);
  try {
    const { bsize, bavail } = await statfs(destination);
    let remaining = bsize * bavail;
    const names = new Set<string>();
    let rejected = false;
    await unpack({
      file: archive, cwd: destination, strict: true, keep: true, preservePaths: false,
      filter(path, entry) {
        if (rejected) return false;
        try {
          inside(destination, path);
          const bytes = entry.size;
          if (!["File", "OldFile"].includes(entry.type) || names.has(path) || names.size > 500000 ||
              !Number.isSafeInteger(bytes) || bytes < 0 || bytes > remaining ||
              !(path === "manifest.json" ? bytes <= manifestLimit : permittedKey(path))) {
            rejected = true;
            return false;
          }
          names.add(path);
          remaining -= bytes;
          return true;
        } catch {
          rejected = true;
          return false;
        }
      }
    });
    if (rejected) throw new AppError("压缩包包含无效条目或超出可用空间");
    await verifyArchive(destination);
    await chmod(destination, 0o700);
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}
