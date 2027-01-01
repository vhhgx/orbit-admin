import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError } from "../../shared/errors.js";
import { currentActor } from "../auth/authority.js";
import { customerEvent } from "../business/customer.history.js";
import { customerScope, inScope } from "../business/customer.policy.js";
import { findModule } from "../atelier/modules.js";
import { recordChange } from "../atelier/shared.js";
import { digest } from "../delivery/bundle.js";
import { type Work, member } from "../work/model.js";
import { appendWork } from "../work/service.js";
import { flushEvents } from "../work/events.js";

const account = z.string().trim().min(1).max(30);
const schema = z.strictObject({ account, successor: account });
const involved = ["requester_id", "reviewer_id", "assignee_id", "recipient_id"] as const;

async function handoverPlan({ db }: AppDependencies, data: z.infer<typeof schema>) {
  const source = await db("sys_user").where({ user_name: data.account, del_flag: "0" }).first();
  const next = await db("sys_user").where({ user_name: data.successor, del_flag: "0" }).first();
  if (!source || Number(source.user_id) === 1) throw new AppError("请核对离职人员，主管理员不可停用");
  if (!next || next.user_id === source.user_id) throw new AppError("请选择其他在职成员承接");
  const target = await currentActor(db, Number(next.user_id)).catch(() => { throw new AppError("承接人未启用"); });
  const id = Number(source.user_id);
  const identity = await db("rh_identity").where("user_id", id).first();
  if (identity?.disabled) throw new AppError("该成员已完成交接");
  const records = await db("biz_customer").whereRaw("COALESCE(owner_user_id, create_by_user_id) = ?", [id])
    .orderBy("customer_id").select("customer_id", "revision");
  const open = await db<Work>("rh_work").whereNull("closed_at").where(q => {
    for (const field of involved) q.orWhere(field, id);
    q.orWhere(inner => inner.where("module_key", "customer").whereIn("ref_id",
      db("biz_customer").whereRaw("COALESCE(owner_user_id, create_by_user_id) = ?", [id]).select("customer_id")));
  }).orderBy("id");
  const issues = new Set<string>();
  if (records.length) {
    if (!target.deptId || !await db("sys_dept").where({ dept_id: target.deptId, status: "0", del_flag: "0" }).first()) issues.add("承接人没有有效部门");
    for (const action of ["list", "query", "receive"]) {
      const scope = await customerScope(db, target, action).catch(() => null);
      if (!scope || !inScope(scope, target, { deptId: target.deptId ?? 0, ownerUserId: target.userId, createByUserId: target.userId })) {
        issues.add("承接人缺少客户权限或部门范围 " + action);
      }
    }
  }
  const items: Work[] = [];
  const owned = new Map(records.map(r => [Number(r.customer_id), Number(r.revision)]));
  for (const row of open) {
    const task = { ...row, revision: row.revision + 1 };
    const module = findModule(row.module_key);
    const flow = module.workflow!;
    for (const field of involved) if (row[field] === id) task[field] = target.userId;
    if (task.module_key === "customer") {
      if (new Set([task.requester_id, task.reviewer_id, task.recipient_id]).size < 3 || (owned.has(task.ref_id) && task.recipient_id === target.userId)) {
        issues.add("有客户转交会形成自审或重复接收，请先撤回该申请或更换承接人");
      }
      if (owned.get(task.ref_id) === row.ref_revision) task.ref_revision++;
    } else if (task.recipient_id === task.requester_id) issues.add("维修人不能同时验收工单");
    const required = new Set<string>();
    if (row.requester_id === id) {
      required.add(flow.request);
      if (row.module_key === "equipment") required.add("accept");
    }
    if (row.reviewer_id === id) required.add(row.module_key === "equipment" ? "dispatch" : "approve");
    if (row.recipient_id === id) required.add(row.module_key === "equipment" ? "repair" : "receive");
    for (const key of required) {
      try {
        await member(db, target.userId, module.prefix + ":" + key);
        if (task.module_key === "customer" && owned.has(task.ref_id)) {
          const scope = await customerScope(db, target, key);
          if (!inScope(scope, target, { deptId: target.deptId ?? 0, ownerUserId: target.userId, createByUserId: target.userId })) throw new Error();
        } else await flow.read(db, target, task.ref_id, key, key === "receive" ? { ...task, stage: "receive" } : task);
      } catch { issues.add(module.title + "的承接权限或数据范围不足 " + key); }
    }
    items.push(task);
  }
  const details = {
    account: data.account, successor: data.successor, customers: records.length, pending: open.length,
    actions: items.map(task => ({ id: task.id, module: task.module_key, stage: task.stage })), issues: [...issues]
  };
  return { source, target, identity, records, items, details, fingerprint: digest([details, id, target.userId, target.deptId, records, open, identity?.epoch]) };
}

export async function previewExit(deps: AppDependencies, input: unknown) {
  const { details, fingerprint } = await handoverPlan(deps, schema.parse(input));
  return { ...details, fingerprint };
}

export async function exitMember(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const { fingerprint, ...data } = schema.extend({ fingerprint: z.string().length(64) }).parse(input);
  const result = await deps.db.transaction(async db => {
    await db("sys_user").whereIn("user_name", [data.account, data.successor]).forUpdate().select("user_id");
    const plan = await handoverPlan({ ...deps, db }, data);
    if (plan.fingerprint !== fingerprint || plan.details.issues.length) throw new AppError("交接条件变化或存在权限冲突，请重新预览", 409);
    const { source, target, records, items, identity } = plan;
    const id = Number(source.user_id);
    const now = new Date();
    const audit = { update_time: now, update_by: actor.user.user_name };
    for (const row of records) {
      const count = await db("biz_customer").where(row).update({
        owner_user_id: target.userId, dept_id: target.deptId, revision: Number(row.revision) + 1, ...audit
      });
      if (count !== 1) throw new AppError("客户信息已变化，请重新预览", 409);
      await customerEvent(db, row.customer_id, actor, "离职交接", { changes: [
        { key: "ownerName", label: "负责人", before: source.nick_name, after: target.user.nick_name }
      ] });
    }
    for (const task of items) {
      task.updated_at = now.getTime();
      const fields = Object.fromEntries(involved.map(key => [key, task[key]]));
      const count = await db("rh_work").where({ id: task.id, revision: task.revision - 1 }).whereNull("closed_at").update({
        ...fields, revision: task.revision, ref_revision: task.ref_revision, updated_at: task.updated_at
      });
      if (count !== 1) throw new AppError("在途事项已变化，请重新预览", 409);
      await appendWork(db, task, actor, "handover", source.nick_name + " → " + target.user.nick_name);
    }
    await db("sys_user").where({ user_id: id }).update({ status: "1", ...audit });
    await db("rh_identity").insert({ user_id: id, epoch: Number(identity?.epoch || 0) + 1, disabled: true, updated_at: now.getTime() })
      .onConflict("user_id").merge(["epoch", "disabled", "updated_at"]);
    await db("rh_dispatch").where("user_id", id).whereIn("status", ["PENDING", "FAILED"]).update({ status: "CANCELLED", updated_at: now.getTime() });
    await db("sys_data_task").where("owner_user_id", id).whereIn("status", ["RUNNING", "PENDING"]).update({ cancel_requested: true });
    await recordChange(db, actor, "identity", id, "交接并停用", "移交给 " + target.user.user_name + "，客户 " + records.length + "，事项 " + items.length);
    return plan.details;
  });
  flushEvents(deps);
  return result;
}
