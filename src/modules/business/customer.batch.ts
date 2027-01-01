import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError, ValidationError } from "../../shared/errors.js";
import { recordChange } from "../atelier/shared.js";
import { blockPending } from "../work/model.js";
import { customerScope, inScope } from "./customer.policy.js";
import { customerEvent } from "./customer.history.js";
import { customerQuerySchema } from "./customer.schema.js";
import { CustomerService } from "./customer.service.js";
import { applyScope, customerWriteError } from "./customer.repository.js";

const limit = 1000;
const schema = z.object({
  action: z.enum(["remove", "restore", "enable", "disable"]),
  mode: z.enum(["page", "selected", "matching"]),
  ids: z.array(z.coerce.number().int().positive()).max(limit).default([]),
  filters: customerQuerySchema.default({})
});
type Action = z.infer<typeof schema>["action"];
const actionLabels = { remove: "移至回收站", restore: "从回收站恢复", enable: "启用客户", disable: "停用客户" };
const permission = (action: Action) => action === "remove" || action === "restore" ? action : "edit";
interface Candidate { id: number; revision: number; reason: string }
interface Result { id: number; status: "success" | "skipped" | "failed"; reason: string }
interface Plan { action: Action; rows: Candidate[] }

export async function previewBatch(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const { action, mode, ids, filters } = schema.parse(input);
  const scope = await customerScope(deps.db, actor, permission(action));
  if (mode !== "matching" && !ids.length) throw new ValidationError("请先选择要处理的记录");
  const restoring = action === "restore";
  const set = [...new Set(ids)];
  const page = await new CustomerService(deps).list({
    ...(mode === "matching" ? filters : {}), ids: mode === "matching" ? undefined : set, pageNum: 1, pageSize: limit
  }, actor, restoring ? "restore" : "list", restoring);
  if (page.total > limit) throw new ValidationError("单次最多处理 1000 条，请缩小筛选范围");
  const map = new Map(page.rows.map(c => [c.customerId, c]));
  const candidates = mode === "matching" ? [...map.keys()] : set;
  const rows = candidates.map(id => {
    const row = map.get(id);
    let reason = "";
    if (!row) reason = "已移除或无查看权限";
    else if (!inScope(scope, actor, row)) reason = "超出当前操作的数据范围";
    else if (action === "enable" && row.status === "0" || action === "disable" && row.status === "1") reason = "状态无需变更";
    return { id, name: row?.customerName || "", revision: row?.revision || 0, reason };
  });
  const id = randomUUID();
  const expiresAt = Date.now() + 600000;
  const payload: Plan = { action, rows: rows.map(({ id, revision, reason }) => ({ id, revision, reason })) };
  await deps.db("rh_batch").where("expires_at", "<", Date.now() - 86400000).delete();
  await deps.db("rh_batch").insert({
    id, domain: "customer", user_id: actor.userId, payload: JSON.stringify(payload), expires_at: expiresAt
  });
  return { id, action, mode, expiresAt, rows, eligible: rows.filter(row => !row.reason).length, label: actionLabels[action] };
}

export async function commitBatch(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const { id, rename } = z.object({
    id: z.uuid(), rename: z.record(z.string().regex(/^\d+$/), z.string().trim().min(1).max(100)).default({})
  }).parse(input);
  return deps.db.transaction(async tx => {
    const where = { id, domain: "customer", user_id: actor.userId };
    const preview = await tx("rh_batch").where(where).forUpdate().first();
    if (!preview || Number(preview.expires_at) <= Date.now()) throw new AppError("预览已过期，请重新试算", 409);
    const { action, rows } = JSON.parse(preview.payload) as Plan;
    const restoring = action === "restore";
    const scope = await customerScope(tx, actor, permission(action));
    const readScope = await customerScope(tx, actor, restoring ? "restore" : "list");
    if (preview.used_at) return JSON.parse(preview.result);
    const results: Result[] = [];
    for (const item of rows) {
      const { id: key, revision } = item;
      if (item.reason) { results.push({ id: key, status: "skipped", reason: item.reason }); continue; }
      try {
        const updated = await tx.transaction(async db => {
          if (action === "remove") await blockPending(db, "customer", [key]);
          const query = db("biz_customer").where({ customer_id: key, revision, del_flag: restoring ? "2" : "0" });
          applyScope(query, scope, actor.userId);
          applyScope(query, readScope, actor.userId);
          const changes = action === "remove" ? { del_flag: "2" } :
            restoring ? { del_flag: "0", ...(rename[key] ? { customer_name: rename[key] } : {}) } :
              { status: action === "enable" ? "0" : "1" };
          const count = await query.update({ ...changes, update_by: actor.user.user_name, update_time: new Date(), revision: revision + 1 })
            .catch((e: unknown) => customerWriteError(e, rename[key] || "同名记录"));
          if (count) await customerEvent(db, key, actor, actionLabels[action], { note: restoring && rename[key] ? "新名称 " + rename[key] : "批次 " + id });
          return count;
        });
        results.push(updated ? { id: key, status: "success", reason: "" } :
          { id: key, status: "skipped", reason: "记录或权限已变更，请重新试算" });
      } catch (error) {
        results.push({ id: key, status: "failed", reason: error instanceof AppError && error.message.includes("已存在")
          ? "存在同名客户，请改名后重新恢复" : error instanceof AppError ? error.message : "操作失败，已撤销此条变更" });
      }
    }
    const result = {
      id, action, rows: results, success: results.filter(r => r.status === "success").length,
      skipped: results.filter(r => r.status === "skipped").length, failed: results.filter(r => r.status === "failed").length
    };
    await tx("rh_batch").where(where).update({ used_at: Date.now(), result: JSON.stringify(result) });
    await recordChange(tx, actor, "customer.batch", id, actionLabels[action], "成功 " + result.success + "，跳过 " + result.skipped + "，失败 " + result.failed);
    return result;
  });
}
