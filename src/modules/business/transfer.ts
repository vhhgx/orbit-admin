import { AppError, ForbiddenError } from "../../shared/errors.js";
import { member, checkVersion, labels, type Workflow, type Subject } from "../work/model.js";
import { customerRecord, customerEvent } from "./customer.history.js";
import { resolveDataScopes } from "../auth/data-scope.js";
import { applyScope } from "./customer.repository.js";
import { canCustomer, customerScope, customerPermission, inScope } from "./customer.policy.js";
import type { Knex } from "knex";

async function receiver(db: Knex, id: number | null) {
  const person = await member(db, id, "business:customer:receive");
  if (!person.deptId || !await db("sys_dept").where({ dept_id: person.deptId, status: "0", del_flag: "0" }).first()) {
    throw new AppError("接收人没有有效部门");
  }
  for (const action of ["list", "query", "receive"]) {
    const scope = await customerScope(db, person, action);
    if (!inScope(scope, person, { deptId: person.deptId, ownerUserId: person.userId, createByUserId: person.userId })) {
      throw new ForbiddenError("接收人的部门与授权范围不匹配");
    }
  }
  return person;
}

export const transferFlow: Workflow = {
  title: "客户转交", first: "review", request: "transfer",
  stages: { review: { permission: "approve", proceed: "approve" }, receive: { permission: "receive", proceed: "confirm" } },
  async read(db, actor, ref, permission, work) {
    if (!canCustomer(actor, "list")) throw new ForbiddenError();
    if (work?.stage === "receive" && work.recipient_id === actor.userId && ["query", "receive"].includes(permission)) {
      if (!canCustomer(actor, "query") || !canCustomer(actor, "receive")) throw new ForbiddenError();
      await receiver(db, actor.userId);
      const row = await db("biz_customer").where({ customer_id: ref, del_flag: "0" }).first();
      if (!row) throw new AppError("客户已移除");
      return { name: row.customer_name, revision: row.revision, owner: row.owner_user_id, limited: true };
    }
    const row = await customerRecord(db, ref, actor, permission);
    if (!inScope(await customerScope(db, actor, "list"), actor, row)) throw new ForbiddenError();
    return { name: row.customerName, revision: row.revision, owner: row.ownerUserId ?? row.createByUserId };
  },
  async readBatch(db, actor, tasks, permission) {
    const keys = [...new Set(["list", "query", permission])];
    const subjects = new Map<string, Subject>();
    if (!keys.every(key => canCustomer(actor, key))) return subjects;
    const limited = tasks.filter(work => work.stage === "receive" && work.recipient_id === actor.userId && permission === "query");
    const general = tasks.filter(work => !limited.includes(work));
    const read = async (items: typeof tasks, restricted: boolean) => {
      if (!items.length) return;
      const rows = db("biz_customer").whereIn("customer_id", [...new Set(items.map(work => work.ref_id))]).where("del_flag", "0");
      if (restricted) {
        if (!canCustomer(actor, "receive")) return;
        try { await receiver(db, actor.userId); }
        catch (e) { if (e instanceof AppError) return; throw e; }
      } else {
        for (const scope of await resolveDataScopes(db, actor, keys.map(customerPermission))) applyScope(rows, scope, actor.userId);
      }
      const records = await rows.select("customer_id", "customer_name", "revision");
      const indexed = new Map(records.map(row => [Number(row.customer_id), row]));
      for (const item of items) {
        const row = indexed.get(Number(item.ref_id));
        if (row) subjects.set(item.id, { name: row.customer_name, revision: Number(row.revision), limited: restricted });
      }
    };
    await read(general, false);
    await read(limited, true);
    return subjects;
  },
  async validate(db, task, actor) {
    const source = await customerRecord(db, task.ref_id, actor, "transfer");
    if (task.reviewer_id === actor.userId || task.reviewer_id === task.recipient_id) throw new AppError("主管需要与发起人、接收人分别独立");
    if (task.recipient_id === (source.ownerUserId ?? source.createByUserId)) throw new AppError("该成员已是客户负责人");
    const manager = await member(db, task.reviewer_id, "business:customer:approve");
    await customerRecord(db, task.ref_id, manager, "approve");
    await receiver(db, task.recipient_id);
  },
  async transition(db, task, input, actor) {
    const subject = await this.read(db, actor, task.ref_id, task.stage === "review" ? "approve" : "receive", task);
    checkVersion(subject, task);
    const person = await receiver(db, task.recipient_id);
    if (input.action === "approve") return { stage: "receive", assignee_id: person.userId };
    if (input.action !== "confirm" || actor.userId !== person.userId) throw new ForbiddenError();
    const changed = await db("biz_customer").where({
      customer_id: task.ref_id, revision: task.ref_revision, del_flag: "0"
    }).update({
      owner_user_id: person.userId, dept_id: person.deptId, revision: task.ref_revision + 1,
      update_by: actor.user.user_name, update_time: new Date()
    });
    if (!changed) throw new AppError("客户已变更，请退回核对", 409);
    const prior = await db("sys_user").where("user_id", subject.owner ?? 0).first("nick_name");
    await customerEvent(db, task.ref_id, actor, "变更负责人", {
      taskId: task.id, changes: [{ key: "ownerName", label: "负责人", before: prior?.nick_name, after: person.user.nick_name }]
    });
    return { stage: "done", assignee_id: null };
  },
  async changed(db, work, action, actor, comment) {
    await customerEvent(db, work.ref_id, actor, "客户转交 · " + labels[action], { taskId: work.id, note: comment });
  }
};
