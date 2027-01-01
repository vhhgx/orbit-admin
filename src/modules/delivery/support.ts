import { resolveBackup } from "./archive.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError } from "../../shared/errors.js";
import { version } from "../../shared/release.js";
import { readSetting, recordChange, writeSetting } from "../atelier/shared.js";
import { diagnostics, findFault } from "./diagnostics.js";
import { deploymentKey, entitlementSchema, licenseKey, receiptSchema, servicePlan, signedSchema, verifyFile } from "./entitlements.js";

export const supportStatus = z.enum(["open", "responded", "resolved", "closed"]);
const priority = z.enum(["P1", "P2", "P3"]);
const request = z.strictObject({
  summary: z.string().trim().min(2).max(150), priority,
  requestId: z.uuid().optional(), message: z.string().trim().min(1).max(600)
});
const progress = z.strictObject({
  revision: z.number().int().min(1), status: supportStatus, message: z.string().trim().min(1).max(600)
});
const paths: Record<string, string[]> = { open: ["responded"], responded: ["resolved"], resolved: ["closed", "responded"], closed: [] };

export async function enroll(deps: AppDependencies, actor: LoginUser) {
  if (deps.enterprise) throw new AppError("独立部署可登记离线服务");
  return deps.db.transaction(async db => {
    const current = await readSetting(db, deploymentKey, "");
    if (current.value) return current.value;
    const deployment = randomUUID();
    await writeSetting(db, deploymentKey, deployment, 0);
    await recordChange(db, actor, "support", deployment, "生成部署编号");
    return deployment;
  });
}

export async function activate(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const { file, revision } = z.strictObject({ file: signedSchema, revision: z.number().int().nonnegative() }).parse(input);
  const entitlement = await verifyFile(deps, file, entitlementSchema);
  const { info } = await servicePlan(deps);
  if (entitlement.deployment !== info.deployment) throw new AppError("授权未签发给当前部署");
  if (entitlement.issuedAt > Date.now()) throw new AppError("授权尚未生效");
  if (info.terms && (info.terms.issuedAt > entitlement.issuedAt || info.terms.supportUntil > entitlement.supportUntil ||
    info.terms.updatesUntil > entitlement.updatesUntil || !info.terms.supportedReleases.every(hash => entitlement.supportedReleases.includes(hash)))) {
    throw new AppError("新授权未包含已购权益，请核对后再试");
  }
  if (revision !== info.revision) throw new AppError("授权已变化，请刷新后重试", 409);
  await deps.db.transaction(async db => {
    await writeSetting(db, licenseKey, file, revision);
    await recordChange(db, actor, "support", info.deployment, "导入离线服务授权");
  });
  return (await servicePlan(deps)).info;
}

export async function createTicket(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const data = request.parse(input);
  const failure = data.requestId ? await findFault(deps, data.requestId) : null;
  const { info } = await servicePlan(deps);
  const id = randomUUID();
  const at = Date.now();
  const hours = info.terms && info.terms.supportUntil >= at ? info.terms.responseHours[data.priority] : null;
  await deps.db.transaction(async db => {
    await db("rh_support").insert({
      id, version: failure?.version ?? version, summary: data.summary, priority: data.priority, request_id: data.requestId ?? null,
      created_at: at, due_at: hours ? at + hours * 3600000 : null, status: "open", revision: 1
    });
    await db("rh_support_event").insert({
      id: randomUUID(), ticket: id, revision: 1, source: "local", actor: actor.user.user_name, status: "open", message: data.message, at
    });
    await recordChange(db, actor, "support", id, "登记支持请求");
  });
  return { id };
}

export async function updateTicket(deps: AppDependencies, actor: LoginUser, ticket: string, input: unknown, signed = false) {
  const now = Date.now();
  const receipt = signed ? await verifyFile(deps, input, receiptSchema) : null;
  if (receipt) {
    const { info } = await servicePlan(deps);
    if (!info.terms || receipt.deployment !== info.deployment || receipt.ticket !== ticket || receipt.issuedAt > now) {
      throw new AppError("回执不属于当前工单或时间不符");
    }
  }
  const { revision, status, message } = receipt ?? progress.parse(input);
  return deps.db.transaction(async db => {
    const current = await db("rh_support").where({ id: ticket }).first();
    if (!current) throw new AppError("未找到工单", 404);
    if (current.revision !== revision) throw new AppError("工单进度已变化，请重新核对", 409);
    if (!paths[current.status]?.includes(status)) throw new AppError("请按受理、解决、验收顺序处理");
    const at = receipt?.issuedAt ?? now;
    const last = await db("rh_support_event").where({ ticket, revision }).first("at");
    if (at < Number(last.at)) throw new AppError("回执早于上次处理");
    const updated = await db("rh_support").where({ id: ticket, revision }).update({
      revision: revision + 1, status, responded_at: current.responded_at ?? at, closed_at: status === "closed" ? at : null
    });
    if (!updated) throw new AppError("工单已更新，请刷新", 409);
    await db("rh_support_event").insert({
      id: randomUUID(), ticket, revision: revision + 1, source: signed ? "signed" : "local",
      actor: signed ? "签发方" : actor.user.user_name, status, message, at
    });
    await recordChange(db, actor, "support", ticket, signed ? "导入签名回执" : "登记处理进度");
    return { id: ticket, revision: revision + 1 };
  });
}

export async function supportOverview(deps: AppDependencies, query: unknown) {
  const { page, status, id } = z.object({
    page: z.coerce.number().int().min(1).max(1000000).default(1), status: supportStatus.optional(), id: z.uuid().optional()
  }).parse(query);
  const store = deps.db("rh_support");
  if (status) store.where({ status });
  if (id) store.where({ id });
  const total = Number((await store.clone().count("* as n").first())?.n);
  const rows = await store.orderBy("created_at", "desc").offset((page - 1) * 15).limit(15);
  const logs = await deps.db("rh_support_event").whereIn("ticket", rows.map(r => r.id)).orderBy("revision");
  const records = await deps.db("rh_acceptance").orderBy("at", "desc").limit(20);
  const tickets = rows.map(row => ({
    id: row.id, priority: row.priority, summary: row.summary, status: row.status, version: row.version,
    revision: row.revision, createdAt: Number(row.created_at), requestId: row.request_id,
    due: row.due_at ? Number(row.due_at) : null, responded: row.responded_at ? Number(row.responded_at) : null,
    events: logs.filter(log => log.ticket === row.id).map(({ actor, status, at, message, source }) => ({ actor, status, at: Number(at), message, source }))
  }));
  return { version, plan: (await servicePlan(deps)).info, tickets, page, total, records: records.map(row => JSON.parse(row.content)) };
}

export async function analysis(deps: AppDependencies) {
  const { analyse } = await servicePlan(deps);
  if (!analyse) throw new AppError("未启用分析组件", 403);
  const tickets = await deps.db("rh_support").select("status", "priority", "created_at", "due_at", "responded_at", "closed_at");
  const failures = await deps.db("rh_failure").where("at", ">=", Date.now() - 30 * 86400000).groupBy("area", "code").select("area", "code").count("* as n");
  return analyse({
    now: Date.now(), tickets: tickets.map(row => ({
      status: row.status, priority: row.priority, created: Number(row.created_at),
      due: row.due_at && Number(row.due_at), replied: row.responded_at && Number(row.responded_at), closed: row.closed_at && Number(row.closed_at)
    })), failures: failures.map(row => ({ area: String(row.area), code: Number(row.code), count: Number(row.n) }))
  });
}

export async function acceptance(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const data = z.strictObject({
    project: z.string().trim().min(1).max(100), owner: z.string().trim().min(1).max(64),
    login: z.literal(true), permissions: z.literal(true), workflow: z.literal(true), backup: z.literal(true)
  }).parse(input);
  const diagnostic = await diagnostics(deps);
  if (!diagnostic.ready) throw new AppError("环境检查未通过，请先处理升级与恢复中的提示");
  const drill = await deps.db("rh_change").where({ domain: "release", action: "恢复与升级演练通过", summary: version }).orderBy("id", "desc").first("ref", "created_at");
  if (!drill) throw new AppError("请先在升级与恢复中完成当前版本的备份恢复演练");
  try { await resolveBackup(deps, drill.ref); }
  catch { throw new AppError("演练备份已失效，请重新备份并完成演练"); }
  const report = {
    format: "orbit-admin-acceptance/1", id: randomUUID(), at: Date.now(), version, actor: actor.user.user_name,
    ...data, diagnostic, rehearsal: { archive: drill.ref, at: new Date(drill.created_at).getTime() }
  };
  await deps.db.transaction(async db => {
    await db("rh_acceptance").insert({ id: report.id, actor: report.actor, content: JSON.stringify(report), at: report.at });
    await recordChange(db, actor, "support", report.id, "生成现场验收报告");
  });
  return report;
}
