import { createHash, randomBytes, randomUUID } from "node:crypto";
import { lstat, mkdir, realpath, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type { RequestListener } from "node:http";
import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { createApp, createDependencies } from "../../app.js";
import { migrateDatabase } from "../../database/migrate.js";
import { seedDatabase } from "../../database/seed.js";
import { AppError, ForbiddenError, ValidationError } from "../../shared/errors.js";
import { listBills } from "./billing.js";
import { hostedRoot } from "./relocation.js";
import { startEvents } from "../work/events.js";
import { currentActor } from "../auth/authority.js";
import { setModule } from "../atelier/modules.js";
import { defaultBrand } from "../atelier/setup.js";
import { readSetting, recordChange, writeSetting } from "../atelier/shared.js";
import { type Enterprise, planSchema, readonlyMode, slugSchema, usage } from "./policy.js";

export const hashInvite = (token: string) => createHash("sha256").update(token).digest("hex");
export const newInvite = () => randomBytes(24).toString("base64url");
const createSchema = planSchema.extend({ id: slugSchema, name: z.string().trim().min(2).max(32) });
const updateSchema = planSchema.extend({ revision: z.number().int().positive(), status: z.enum(["active", "handover", "closed"]) });
interface Row {
  activation_hash: string | null; activation_until: number | null;
  slug: string; name: string; folder: string; status: string; plan: string; modules: string;
  expires_at: number; seats: number; storage_mb: number; revision: number; created_at: number; updated_at: number;
}
interface Instance { deps: AppDependencies; callback: RequestListener }
function publicEntry(row: Row): Enterprise {
  return {
    ...planSchema.parse({ plan: row.plan, modules: JSON.parse(row.modules), seats: row.seats,
      storageMb: row.storage_mb, expiresAt: Number(row.expires_at) }),
    id: row.slug, name: row.name, status: row.status, revision: Number(row.revision)
  };
}

export async function closeInstance(deps: AppDependencies) {
  clearInterval(deps.eventTimer);
  await deps.jobScheduler?.close();
  await deps.dataTaskService?.close();
  await deps.taskQueue.close();
  await Promise.all([deps.db.destroy(), deps.cache.close()]);
}

export class TenantHub {
  private readonly entries = new Map<string, Instance>();
  private readonly activating = new Set<string>();
  private readonly root: string;
  constructor(readonly control: AppDependencies) {
    this.root = hostedRoot(control.config);
  }

  async initialize() {
    const dir = resolve(this.control.config.PROFILE_PATH);
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const uploads = await realpath(dir).catch(() => dir);
    const actual = await realpath(this.root);
    if (actual === uploads || actual.startsWith(uploads + sep) || uploads.startsWith(actual + sep) || actual !== this.root) {
      throw new Error("企业根目录需独立于公共文件目录且不能是符号链接");
    }
    const rows = await this.control.db<Row>("rh_tenant").whereIn("status", ["active", "handover"]);
    for (const row of rows) this.entries.set(row.slug, await this.open(row));
  }

  private async open(row: Row, password?: string): Promise<Instance> {
    const folder = join(this.root, z.uuid().parse(row.folder));
    const filename = join(folder, "workspace.sqlite");
    if (!password && !(await lstat(filename)).isFile()) throw new Error("企业数据库缺失，停止启动 " + row.slug);
    if (await realpath(folder) !== folder) throw new Error("企业目录无效");
    const profilePath = join(folder, "files");
    await mkdir(profilePath, { recursive: true });
    if (await realpath(profilePath) !== profilePath) throw new Error("文件目录无效");
    const deps = createDependencies({
      ...this.control.config, HOSTED_ENABLED: false, DB_CLIENT: "better-sqlite3", DB_FILENAME: filename,
      CACHE_DRIVER: "memory", DB_SLAVE_ENABLED: false, FILE_STORAGE_DRIVER: "local", PROFILE_PATH: profilePath,
      JWT_SECRET: randomBytes(48).toString("base64url"), GEN_ALLOW_OVERWRITE: false, REGISTER_ENABLED: false,
      OIDC_ISSUER: "", OIDC_CLIENT_ID: "", OIDC_CLIENT_SECRET: "", OIDC_REDIRECT_URI: "",
      RELEASE_ROOT: join(folder, "delivery"),
      BILLING_WEBHOOK_SECRET: "", STATIC_WEB_ROOT: "", SUPPORT_PUBLIC_KEY_FILE: "", SUPPORT_COMPONENT_PATH: "",
      WORK_WEBHOOK_URL: "", WORK_WEBHOOK_SECRET: "",
      METRICS_ENABLED: false, OTEL_ENABLED: false, CACHE_ALLOW_CLEAR_ALL: false
    });
    deps.enterprise = publicEntry(row);
    deps.companyBills = () => listBills(this.control.db, row.slug, true);
    try {
      await migrateDatabase(deps.db);
      if (password) {
        await seedDatabase(deps.db, { adminPassword: password });
        await deps.db("sys_config").where({ config_key: "sys.account.captchaEnabled" }).update({ config_value: String(deps.config.CAPTCHA_ENABLED) });
        await writeSetting(deps.db, "brand", { ...defaultBrand, name: row.name }, 0);
        const owner = await currentActor(deps.db, 1);
        for (const key of deps.enterprise.modules) await setModule(deps, key, true, owner);
      }
      const callback = createApp(deps).callback();
      startEvents(deps);
      await deps.chunkUploadService?.initialize();
      await deps.dataTaskService?.initialize();
      return { deps, callback };
    } catch (error) {
      await closeInstance(deps);
      throw error;
    }
  }

  async create(input: unknown, actor: LoginUser) {
    const data = createSchema.parse(input);
    if (data.expiresAt <= Date.now()) throw new ValidationError("请输入未来的套餐到期时间");
    const activation = newInvite();
    const now = Date.now();
    await this.control.db.transaction(async db => {
      if (await db("rh_tenant").where("slug", data.id).first()) throw new AppError("企业代码已使用", 409);
      await db("rh_tenant").insert({
        slug: data.id, name: data.name, folder: randomUUID(), status: "pending", plan: data.plan, modules: JSON.stringify(data.modules),
        seats: data.seats, storage_mb: data.storageMb, expires_at: data.expiresAt, activation_hash: hashInvite(activation),
        activation_until: now + 86400000, created_at: now, updated_at: now
      });
      await recordChange(db, actor, "enterprise", data.id, "邀请开通", data.name);
    });
    return { id: data.id, activation, validUntil: now + 86400000 };
  }

  async reissue(id: string, actor: LoginUser) {
    const activation = newInvite();
    const validUntil = Date.now() + 86400000;
    const count = await this.control.db("rh_tenant").where({ slug: slugSchema.parse(id), status: "pending" })
      .update({ activation_hash: hashInvite(activation), activation_until: validUntil, updated_at: Date.now() });
    if (!count) throw new AppError("仅待激活企业可以重新签发");
    await recordChange(this.control.db, actor, "enterprise", id, "重发开通邀请");
    return { id, activation, validUntil };
  }

  async activate(input: unknown) {
    const { id, activation, password } = z.object({ id: slugSchema, activation: z.string().length(32), password: z.string().min(12).max(20) }).parse(input);
    const db = this.control.db;
    const hash = hashInvite(activation);
    const row = await db<Row>("rh_tenant").where({ slug: id, activation_hash: hash, status: "pending" }).where("activation_until", ">", Date.now()).first();
    if (!row) throw new ForbiddenError("开通凭据已失效，请向运营人员重新申请");
    if (this.activating.has(id)) throw new AppError("企业正在开通，请勿重复提交", 409);
    this.activating.add(id);
    const folder = randomUUID();
    const path = join(this.root, folder);
    const next = { ...row, folder, status: "active", revision: row.revision + 1 };
    let unpublished = false;
    let app: Instance | undefined;
    try {
      await mkdir(path, { recursive: false, mode: 0o700 });
      unpublished = true;
      app = await this.open(next, password);
      // A lost DB response can mean the update committed. Only remove a known unpublished folder.
      unpublished = false;
      const count = await db("rh_tenant").where({ slug: id, status: "pending", activation_hash: hash })
        .where("activation_until", ">", Date.now()).update({
          folder, status: "active", revision: next.revision, activation_hash: null, activation_until: null, updated_at: Date.now()
        });
      if (!count) {
        unpublished = true;
        throw new AppError("邀请已变更、过期或被使用", 409);
      }
      this.entries.set(id, app);
      return { id };
    } catch (error) {
      if (app) await closeInstance(app.deps);
      if (unpublished) await rm(path, { recursive: true, force: true });
      throw error;
    } finally {
      this.activating.delete(id);
    }
  }

  async update(id: string, input: unknown, actor: LoginUser) {
    const data = updateSchema.parse(input);
    const app = this.instance(id);
    const e = app.deps.enterprise!;
    if (data.status === "closed" && e.status !== "handover") throw new AppError("请先完成只读交接，再停用企业");
    const next = { ...e, ...data, revision: data.revision + 1 };
    await this.control.db.transaction(async db => {
      const count = await db("rh_tenant").where({ slug: id, revision: data.revision }).update({
        plan: data.plan, modules: JSON.stringify(data.modules), status: data.status, seats: data.seats, storage_mb: data.storageMb,
        expires_at: data.expiresAt, revision: next.revision, updated_at: Date.now()
      });
      if (!count) throw new AppError("开通信息已变更，请重新核对", 409);
      await recordChange(db, actor, "enterprise", id, "更新套餐", JSON.stringify(next));
    });
    Object.assign(e, next);
    if (e.status === "closed") {
      this.entries.delete(id);
      await closeInstance(app.deps);
    }
    return next;
  }

  reflectRenewal(id: string, revision: number, expiresAt: number) {
    const active = this.entries.get(id)?.deps.enterprise;
    if (active && revision > active.revision) Object.assign(active, { revision, expiresAt });
  }

  instance(id: string) {
    const entry = this.entries.get(slugSchema.parse(id));
    if (!entry) throw new AppError("企业尚未开通或已停用", 404);
    return entry;
  }

  async list() {
    const rows = await this.control.db<Row>("rh_tenant").orderBy("created_at", "desc");
    return Promise.all(rows.map(async row => {
      const entry = this.entries.get(row.slug);
      const data = publicEntry(row);
      return {
        ...data, readonly: readonlyMode(data), usage: entry ? await usage(entry.deps) : null,
        supportUntil: entry ? (await readSetting(entry.deps.db, "support.grant", { until: 0 })).value.until : 0
      };
    }));
  }

  dispatch(root: RequestListener): RequestListener {
    return (req, res) => {
      const url = req.url || "/";
      if (!url.startsWith("/t/")) return root(req, res);
      const match = /^\/t\/([a-z0-9-]{3,32})(\/.*)$/.exec(url);
      const entry = match && this.entries.get(match[1]!);
      if (!match || !entry) {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ code: 404, msg: "企业未开通或已停用" }));
        return;
      }
      req.url = match[2]!;
      entry.callback(req, res);
    };
  }

  async close() {
    for (const { deps } of this.entries.values()) await closeInstance(deps);
    this.entries.clear();
  }
}

export async function createRuntime(deps: AppDependencies): Promise<RequestListener> {
  if (deps.config.HOSTED_ENABLED) deps.platform = new TenantHub(deps);
  const root = createApp(deps).callback();
  startEvents(deps);
  if (!deps.platform) return root;
  await deps.platform.initialize();
  return deps.platform.dispatch(root);
}
