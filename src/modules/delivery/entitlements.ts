import { createPublicKey, verify } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { AppDependencies } from "../../types.js";
import { AppError } from "../../shared/errors.js";
import { version } from "../../shared/release.js";
import { readSetting } from "../atelier/shared.js";
import { checksum } from "./files.js";

const date = z.number().int().positive().max(8640000000000000);
const artifact = z.string().regex(/^[a-f0-9]{64}$/);
const label = z.string().trim().min(1).max(120);
export const entitlementSchema = z.strictObject({
  format: z.literal("orbit-admin-support/1"), deployment: z.uuid(), holder: label, contract: label,
  component: z.literal("support-analysis"), issuedAt: date, updatesUntil: date, supportUntil: date,
  supportedReleases: z.array(artifact).min(1).max(50),
  responseHours: z.strictObject({ P1: z.number().int().min(1).max(720), P2: z.number().int().min(1).max(720), P3: z.number().int().min(1).max(720) })
}).refine(v => v.updatesUntil >= v.issuedAt && v.supportUntil >= v.issuedAt, "权益日期不一致");
export type Entitlement = z.infer<typeof entitlementSchema>;
export const receiptSchema = z.strictObject({
  format: z.literal("orbit-admin-receipt/1"), deployment: z.uuid(), ticket: z.uuid(), revision: z.number().int().positive(),
  status: z.enum(["responded", "resolved"]), message: z.string().trim().min(1).max(600), issuedAt: date
});
export const signedSchema = z.strictObject({ payload: z.string().regex(/^[a-zA-Z0-9_-]{1,16384}$/), signature: z.string().regex(/^[a-zA-Z0-9_-]{86}$/) });
export type Signed = z.infer<typeof signedSchema>;
export const licenseKey = "support.entitlement";
export const deploymentKey = "support.installation";

export async function verifyFile<T>(deps: AppDependencies, input: unknown, schema: z.ZodType<T>): Promise<T> {
  const file = deps.config.SUPPORT_PUBLIC_KEY_FILE;
  if (deps.enterprise || !file) throw new AppError("此部署尚未配置离线签发方公钥");
  const value = signedSchema.parse(input);
  try {
    const publicKey = createPublicKey(await readFile(file));
    const raw = Buffer.from(value.payload, "base64url");
    if (publicKey.asymmetricKeyType === "ed25519" && verify(null, raw, publicKey, Buffer.from(value.signature, "base64url"))) {
      return schema.parse(JSON.parse(raw.toString("utf8")));
    }
  } catch { /* keep local keys and paths out of the response */ }
  throw new AppError("文件格式、签发方或签名核验失败");
}

type Analysis = (input: {
  now: number;
  tickets: { status: string; priority: string; created: number; due: number | null; replied: number | null; closed: number | null }[];
  failures: { area: string; code: number; count: number }[];
}) => unknown;

const metadata = z.strictObject({
  component: z.literal("support-analysis"), version: z.string().regex(/^\d+\.\d+\.\d+$/),
  releasedAt: date, core: z.array(z.string().regex(/^\d+\.\d+$/)).min(1), changes: label
});

export async function servicePlan(deps: AppDependencies) {
  const deployment = (await readSetting(deps.db, deploymentKey, "")).value;
  const stored = await readSetting<Signed | null>(deps.db, licenseKey, null);
  const configured = !deps.enterprise && !!deps.config.SUPPORT_PUBLIC_KEY_FILE;
  const snapshot = { deployment, configured, revision: stored.revision, available: !deps.enterprise };
  let terms: Entitlement | null = null;
  let component: z.infer<typeof metadata> | null = null;
  let analyse: Analysis | undefined;
  let message = "基础支持记录可在本地使用";
  const folder = deps.config.SUPPORT_COMPONENT_PATH;
  if (stored.value && deployment) {
    try {
      const validated = await verifyFile(deps, stored.value, entitlementSchema);
      if (validated.deployment !== deployment || validated.issuedAt > Date.now()) throw new AppError("授权与部署编号或系统日期不匹配");
      terms = validated;
      message = "请在服务器安装授权的分析组件";
    } catch { message = "授权未通过校验，请核对部署编号、签发方和系统时间"; }
  }
  if (!deps.enterprise && folder && terms) {
    try {
      if (!isAbsolute(folder)) throw new AppError("请使用绝对路径安装分析组件");
      const path = join(folder, "support-analysis.mjs");
      const release = await checksum(path);
      if (!terms.supportedReleases.includes(release)) throw new AppError("此组件版本未列入授权，请使用已购版本或导入新授权");
      // Only the local operator can select code. An entitlement can never specify a path.
      const extension = await import(pathToFileURL(path).href + "?release=" + release);
      component = metadata.parse(extension.manifest);
      if (component.releasedAt > terms.updatesUntil) throw new AppError("此版本发布于更新期之后，请安装已购版本");
      if (!component.core.includes(version.split(".").slice(0, 2).join(".")) || typeof extension.analyse !== "function") throw new AppError("组件与当前主程序不兼容");
      analyse = extension.analyse as Analysis;
      message = "分析组件已启用";
    } catch (e) { message = e instanceof AppError ? e.message : "组件不可用，请核对安装文件"; }
  }
  return {
    analyse, info: {
      ...snapshot, terms, component, active: !!analyse, message,
      updates: !!terms && terms.updatesUntil >= Date.now(), support: !!terms && terms.supportUntil >= Date.now()
    }
  };
}
