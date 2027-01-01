import type { Middleware } from "koa";
import type { Knex } from "knex";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { AppError, ForbiddenError } from "../../shared/errors.js";
import type { AuthService } from "../auth/auth.service.js";
import type { AppDependencies } from "../../types.js";
import { LocalFileStorage } from "../common/local-file-storage.js";

export const slugSchema = z.string().regex(/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/).refine(v => !["single", "platform", "admin", "default"].includes(v));
export const planSchema = z.object({
  plan: z.enum(["trial", "team", "enterprise"]),
  modules: z.array(z.enum(["customer", "equipment"])).max(2).transform(items => [...new Set(items)]),
  seats: z.number().int().min(1).max(100000),
  storageMb: z.number().int().min(1).max(1048576),
  expiresAt: z.number().int().positive().max(4102444800000)
});
export type Enterprise = z.infer<typeof planSchema> & { id: string; name: string; status: string; revision: number };
export function readonlyMode(e: Enterprise) { return e.status !== "active" || e.expiresAt <= Date.now(); }

export async function storageBytes(root: string, chunks = false): Promise<number> {
  const names = await readdir(root, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  let total = 0;
  for (const item of names) {
    if (!chunks && item.name === ".chunks") continue;
    const path = join(root, item.name);
    if (item.isFile()) total += (await stat(path).catch(() => ({ size: 0 }))).size;
    if (item.isDirectory()) total += await storageBytes(path, chunks);
  }
  return total;
}

export async function usage(deps: AppDependencies) {
  const seats = Number((await deps.db("sys_user").where({ del_flag: "0", status: "0" }).count("* as n").first())?.n);
  const bytes = await storageBytes(deps.config.PROFILE_PATH);
  const e = deps.enterprise;
  return { seats, bytes, overSeats: !!e && seats > e.seats, overStorage: !!e && bytes > e.storageMb * 1048576 };
}

export async function assertSeat(db: Knex, e: Enterprise | undefined, status = "0", userId?: number) {
  if (!e || status !== "0") return;
  if (userId && await db("sys_user").where({ user_id: userId, del_flag: "0", status: "0" }).first()) return;
  const count = Number((await db("sys_user").where({ del_flag: "0", status: "0" }).count("* as n").first())?.n);
  if (count >= e.seats) throw new AppError("已达套餐席位上限，请先停用闲置成员或增购席位", 409);
}

export class MeteredStorage extends LocalFileStorage {
  private pending = Promise.resolve();
  constructor(root: string, private readonly tenant: Enterprise) { super(root); }
  override async put(key: string, source: string) {
    const pending = this.pending.then(async () => {
      const size = (await stat(source)).size;
      const old = await this.exists(key) ? (await this.stat(key)).size : 0;
      if ((await storageBytes(this.root)) + size - old > this.tenant.storageMb * 1048576) {
        throw new AppError("存储额度不足，请清理文件或调整套餐", 409);
      }
      return super.put(key, source);
    });
    this.pending = pending.then(() => undefined, () => undefined);
    return pending;
  }
}

// Pilot receives an explicit API subset. In particular no process diagnostics, code generation or arbitrary jobs.
const allowed = /^\/(?:login|captchaImage|logout|unlockscreen|getInfo|getRouters|health|auth\/sso(?:\/.*)?|business\/(?:customer|equipment)(?:\/.*)?|profile\/.+|common\/(?:upload|uploads|download)(?:\/.*)?|system\/(?:user|dept|post|role|menu|dict|config|notice|dataTask)(?:\/.*)?|monitor\/(?:online|operlog|logininfor)(?:\/.*)?|atelier(?:\/.*)?|company(?:\/.*)?)$/;
const readPost = /^\/(?:login|logout|unlockscreen|auth\/sso\/(?:start|complete)|atelier\/(?:role-preview|access-preview|team-preview)|business\/(?:customer|equipment)\/export|system\/(?:user|dept|role|dict\/data|dict\/type|post|config)\/export)$/;
export function tenantPolicy(e: Enterprise, auth: AuthService): Middleware {
  return async (ctx, next) => {
    const path = ctx.path.replace(/\/+$/, "");
    if (!allowed.test(path)) throw new ForbiddenError("托管环境未开放此功能");
    if (path.startsWith("/profile/")) ctx.state.loginUser = await auth.resolveAuthorization(ctx.get("authorization"));
    const handover = e.status === "handover" && ctx.method === "POST" && /^\/atelier\/release\/(?:backup|[a-f0-9-]+\/rehearse)$/.test(path);
    if (readonlyMode(e) && !handover && (
      (!["HEAD", "GET", "OPTIONS"].includes(ctx.method) && !(ctx.method === "POST" && readPost.test(path))) ||
      (path === "/common/download" && ctx.query.delete === "true")
    )) throw new ForbiddenError("当前企业已到期或正在交接，仅可读取和下载，请联系运营人员");
    ctx.set("Cache-Control", "private, no-store");
    await next();
  };
}
