import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import type { Knex } from "knex";
import type { AppConfig } from "../../config/env.js";
import { AppError } from "../../shared/errors.js";
import { restoreCopy, verifyArchive } from "../delivery/archive.js";
import { below, ensurePrivate } from "../delivery/files.js";
import { digest } from "../delivery/bundle.js";
import { openPortable } from "../delivery/portable-db.js";
import { ledger } from "../delivery/inventory.js";
import { planSchema, slugSchema, storageBytes } from "./policy.js";

const settings = planSchema.extend({ id: slugSchema, name: z.string().trim().min(2).max(32) }).strict();

export function hostedRoot(config: AppConfig) {
  const root = resolve(config.HOSTED_ROOT);
  for (const location of [config.PROFILE_PATH, config.RELEASE_ROOT, config.GEN_ROOT]) {
    if (below(root, location) || below(location, root)) throw new AppError("托管目录须独立于平台上传、备份与代码生成目录");
  }
  if (config.DB_CLIENT === "better-sqlite3" && below(root, config.DB_FILENAME)) throw new AppError("平台数据库须位于托管目录之外");
  return root;
}

// Offline operator action. Never open a listener or a worker against the candidate.
export async function relocate(config: AppConfig, control: Knex, source: string, input: unknown, approved?: string) {
  if (!config.HOSTED_ENABLED) throw new AppError("请在已启用托管的运营平台上执行");
  const data = settings.parse(input);
  if (data.expiresAt <= Date.now()) throw new AppError("到期时间必须在未来");
  const state = await ledger(control);
  if (state.unknown.length || state.pending.length) throw new AppError("请先完成平台迁移");
  if (!await control("sys_user").where({ user_id: 1, status: "0", del_flag: "0" }).first()) throw new AppError("请先初始化运营平台管理员");
  if (await control("rh_tenant").where("slug", data.id).first()) throw new AppError("企业代码已占用，请核对原企业", 409);
  const root = hostedRoot(config);
  if (below(source, root)) throw new AppError("企业目录不可创建在备份内");
  const manifest = await verifyArchive(source);
  if (manifest.scope !== "_main" && manifest.scope !== data.id) throw new AppError("只支持独立项目或同一企业编号的备份");
  const fingerprint = digest([manifest, data]);
  if (approved && approved !== fingerprint) throw new AppError("备份或套餐已经变更，请重新预检", 409);
  await ensurePrivate(root);
  const folder = randomUUID();
  const destination = join(root, folder);
  let prepared = false;
  let committed = false;
  try {
    const report = await restoreCopy(config, source, destination, { upgrade: true, scope: manifest.scope, expected: manifest });
    prepared = true;
    const instance = openPortable(config, join(destination, report.database));
    const reasons: string[] = [];
    let count = 0;
    const bytes = await storageBytes(join(destination, report.storage));
    let enabled: string[] = [];
    try {
      count = Number((await instance("sys_user").where({ del_flag: "0", status: "0" }).count("* as n").first())?.n);
      enabled = await instance("rh_module").where("enabled", true).orderBy("module_key").pluck("module_key");
      if (!await instance("sys_user").where({ user_id: 1, status: "0", del_flag: "0" }).first()) reasons.push("没有可登录的主管理员");
      if (count > data.seats) reasons.push("套餐席位不足");
      if (bytes > data.storageMb * 1048576) reasons.push("套餐存储不足");
      if (enabled.some(app => !data.modules.some(key => key === app))) reasons.push("套餐未包含全部已启用应用，请先完成在途业务并停用未开通应用");
      if (await instance("rh_tenant").first()) reasons.push("禁止将运营平台作为企业导入");
      if (await instance("rh_identity").whereNotNull("subject").where({ disabled: false }).first()) reasons.push("试点不支持外部登录，请先完成账号交接");
      if (await instance("sys_data_task").whereIn("status", ["PENDING", "RUNNING"]).first()) reasons.push("仍有待执行的数据任务");
      if (report.customChanges.length) reasons.push("请先合并定制代码并重新构建");
      if (approved && !reasons.length) {
        await instance.transaction(async db => {
          await db("rh_setting").whereIn("setting_key", ["support.entitlement", "support.installation", "support.grant"]).del();
          await db("rh_change").insert({ domain: "enterprise", ref: data.id, action: "迁入独立企业库",
            user_id: 0, actor: "console", summary: report.archive, created_at: new Date() });
        });
      }
    } finally { await instance.destroy(); }
    const receipt = { id: data.id, ready: !reasons.length, reasons, fingerprint, enabled, seats: count, bytes, report };
    if (!approved) return { ...receipt, imported: false };
    if (reasons.length) throw new AppError(reasons.join("，"));
    const now = Date.now();
    await control.transaction(async db => {
      await db("rh_tenant").insert({
        slug: data.id, name: data.name, folder, status: "active", plan: data.plan, modules: JSON.stringify(data.modules),
        seats: data.seats, storage_mb: data.storageMb, expires_at: data.expiresAt, created_at: now, updated_at: now
      });
      await db("rh_change").insert({ domain: "enterprise", ref: data.id, action: "从核验备份迁入企业",
        user_id: 0, actor: "console", summary: report.archive, created_at: new Date() });
    });
    committed = true;
    return { ...receipt, imported: true };
  } finally {
    if (prepared && !committed) {
      // A disconnected server may have committed before returning an error.
      // Keep the files when the control database cannot confirm the outcome.
      const referenced = approved && await control("rh_tenant").where({ folder }).first("slug").catch(() => true);
      if (!referenced) await rm(destination, { recursive: true, force: true });
    }
  }
}
