import type { Context } from "koa";
import type { AppDependencies } from "../../types.js";
import { version } from "../../shared/release.js";
import { AppError } from "../../shared/errors.js";
import { checks } from "./inventory.js";

const categories = [
  "business/customer", "business/equipment", "system/dataTask", "system/role", "system/user",
  "atelier/work", "atelier/release", "atelier/support", "atelier", "system", "common", "monitor",
  "auth", "login", "company", "tool", "platform"
];
const methods = new Set(["GET", "PUT", "PATCH", "POST", "DELETE", "HEAD", "OPTIONS"]);
const retention = 30 * 86400000;
type Failure = { id: string; version: string; area: string; method: string; code: number; duration: number; at: number };
const recent = new WeakMap<AppDependencies, Map<string, Failure>>();

// Record only fixed categories. Never persist the request URL, headers, exception, query or body.
export async function observeFault(ctx: Context, code: number, elapsed: number) {
  if (code < 400 || !Number.isInteger(code) || code > 999) return;
  const { deps } = ctx;
  const area = categories.find(key => ctx.path === "/" + key || ctx.path.startsWith("/" + key + "/")) ?? "other";
  const record = {
    id: ctx.state.requestId, version, area, method: methods.has(ctx.method) ? ctx.method : "other", code,
    duration: Math.max(0, Math.min(Math.round(elapsed), 2147483647)), at: Date.now()
  };
  let buffer = recent.get(deps);
  if (!buffer) { buffer = new Map(); recent.set(deps, buffer); }
  buffer.set(record.id, record);
  if (buffer.size > 512) buffer.delete(buffer.keys().next().value!);
  if (!ctx.state.loginUser) return;
  try {
    await deps.db("rh_failure").insert(record);
    // Keep the persistent index bounded, including on busy installations.
    if (record.id[0] === "0") {
      const oldest = await deps.db("rh_failure").orderBy("at", "desc").offset(1999).first("at");
      const cutoff = Math.max(Number(oldest?.at || 0), record.at - retention);
      await deps.db("rh_failure").where("at", "<", cutoff).del();
    }
  } catch {
    deps.logger.warn({ requestId: record.id }, "fault index unavailable");
  }
}

export async function findFault(deps: AppDependencies, id: string) {
  const hit = recent.get(deps)?.get(id) ?? await deps.db<Failure>("rh_failure").where({ id }).first();
  if (!hit || Number(hit.at) < Date.now() - retention) throw new AppError("未查到该请求的故障记录，请核对编号、所在企业和保留期限", 404);
  return {
    id, version: /^\d+\.\d+\.\d+$/.test(hit.version) ? hit.version : "unknown",
    area: categories.includes(hit.area) ? hit.area : "other", method: methods.has(hit.method) ? hit.method : "other",
    code: Number(hit.code), durationMs: Number(hit.duration), at: Number(hit.at)
  };
}

export async function diagnostics(deps: AppDependencies, id?: string) {
  const { config } = deps;
  const { ready, schema, installed, checks: items } = await checks(deps);
  const failure = id ? await findFault(deps, id) : undefined;
  return {
    format: "orbit-admin-diagnostics/1", version, createdAt: Date.now(),
    runtime: { rehearsal: config.REHEARSAL_MODE, node: process.versions.node, platform: process.platform, arch: process.arch, db: config.DB_CLIENT,
      storage: config.FILE_STORAGE_DRIVER, cache: config.CACHE_DRIVER, mode: deps.enterprise ? "enterprise" : config.HOSTED_ENABLED ? "platform" : "standalone" },
    migrations: { applied: schema.applied.length, unknown: schema.unknown.length, pending: schema.pending.length },
    modules: { installed: installed.length, active: installed.filter(item => item.enabled).length },
    ready: ready && !schema.pending.length, checks: items.map(({ name, ok }) => ({ name, ok })),
    ...(failure ? { failure } : {})
  };
}
