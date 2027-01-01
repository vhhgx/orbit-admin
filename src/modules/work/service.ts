import { randomUUID } from "node:crypto";
import type { Knex } from "knex";
import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { matchesAny } from "../../middleware/permission.js";
import { AppError, ForbiddenError, ValidationError } from "../../shared/errors.js";
import { activeModules, assertModule, findModule } from "../atelier/modules.js";
import { type Action, type Subject, type Work, type Workflow, decision, labels, states } from "./model.js";
import { emitWorkEvent, flushEvents } from "./events.js";

const hours = 3600000;
const key = z.number().int().positive();
const requestSchema = z.object({
  module: z.string().min(1).max(48), ref: key, revision: key, requestId: z.uuid(),
  reviewerId: key, recipientId: key.optional(), description: z.string().trim().min(1).max(1000), dueHours: key.max(720).default(24)
});
const querySchema = z.object({
  q: z.string().trim().max(64).default(""),
  mode: z.enum(["pending", "handled", "requested", "all", "report"]).default("pending"),
  module: z.string().max(48).optional(), ref: z.coerce.number().int().positive().optional(),
  state: z.enum(["open", "overdue", "done", "all"]).default("all"), assignee: z.coerce.number().int().positive().optional(),
  pageNum: z.coerce.number().int().positive().default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20)
});

function getFlow(id: string) {
  const flow = findModule(id).workflow;
  if (!flow) throw new ValidationError("此应用尚未接入待办");
  return flow;
}
function allowed(work: Work, actor: LoginUser, flow: Workflow) {
  const result: Action[] = [];
  if (work.closed_at) return result;
  if (actor.userId === Number(work.requester_id)) result.push("withdraw");
  if (actor.userId !== Number(work.assignee_id)) return result;
  const stage = flow.stages[work.stage];
  const permission = findModule(work.module_key).prefix + ":" + (stage?.permission || flow.request);
  if (!matchesAny(actor.permissions, permission)) return result;
  if (work.stage === "returned") result.push("resubmit");
  else if (stage) result.push(stage.proceed, "return");
  return result;
}
function involved(work: Work, userId: number) {
  return [work.requester_id, work.reviewer_id, work.recipient_id, work.assignee_id].some(id => Number(id) === userId);
}

export async function viewWork(db: Knex, work: Work, actor: LoginUser, report = false) {
  const mod = findModule(work.module_key);
  const flow = getFlow(work.module_key);
  const manager = report || !involved(work, actor.userId);
  if (manager && !matchesAny(actor.permissions, mod.prefix + ":statistics")) throw new ForbiddenError();
  const subject = await flow.read(db, actor, work.ref_id, manager ? "statistics" : "query", work);
  return (await describe(db, [work], actor, new Map([[work.id, subject]])))[0]!;
}

type Person = { user_id: number; nick_name: string; status: string; del_flag: string };
type Last = { work_id: string; action: string; comment: string };
function project(work: Work, actor: LoginUser, subject: Subject, people: Map<number, Person>, last?: Last) {
  const mod = findModule(work.module_key);
  const flow = getFlow(work.module_key);
  const actions = allowed(work, actor, flow);
  const name = (id: number | null) => {
    const user = people.get(Number(id));
    return user ? user.nick_name + (user.status !== "0" || user.del_flag !== "0" ? "（已停用）" : "") : "—";
  };
  return {
    id: work.id, module: work.module_key, ref: work.ref_id, version: work.revision, name: subject.name, title: flow.title,
    stage: work.stage, state: states[work.stage], requester: name(work.requester_id), reviewer: name(work.reviewer_id),
    assignee: name(work.assignee_id), assigneeId: work.assignee_id, recipient: name(work.recipient_id),
    reviewerId: work.reviewer_id, recipientId: work.recipient_id, description: work.description,
    created: Number(work.created_at), closed: work.closed_at ? Number(work.closed_at) : null,
    due: Number(work.due_at), overdue: !work.closed_at && Number(work.due_at) <= Date.now(),
    comment: last?.comment || "", returned: last?.action === "return",
    path: subject.limited ? null : mod.path + "?record=" + work.ref_id,
    actions: actions.map(action => ({ key: action, label: labels[action] }))
  };
}

async function describe(db: Knex, items: Work[], actor: LoginUser, subjects: Map<string, Subject>) {
  const allowed = items.filter(item => subjects.has(item.id));
  if (!allowed.length) return [];
  const ids = new Set(allowed.flatMap(item => [item.requester_id, item.reviewer_id, item.recipient_id, item.assignee_id])
    .filter((id): id is number => id !== null));
  const people = await db<Person>("sys_user").whereIn("user_id", [...ids]).select("user_id", "nick_name", "status", "del_flag");
  const members = new Map(people.map(row => [Number(row.user_id), row]));
  const entries = await db("rh_work_log as l").join("rh_work as w", function () {
    this.on("w.id", "l.work_id").andOn("w.revision", "l.revision");
  }).whereIn("w.id", allowed.map(item => item.id)).select("l.work_id", "l.action", "l.comment");
  const latest = new Map<string, Last>(entries.map(entry => [entry.work_id, entry]));
  return allowed.map(work => project(work, actor, subjects.get(work.id)!, members, latest.get(work.id)));
}

// Always group by the permission being checked. A participant may have narrower reporting access.
export async function visibleBatch(db: Knex, items: Work[], actor: LoginUser, report = false) {
  const groups = new Map<string, { flow: Workflow; permission: "statistics" | "query"; items: Work[] }>();
  for (const item of items) {
    const mod = findModule(item.module_key);
    const permission = report || !involved(item, actor.userId) ? "statistics" : "query";
    if (!mod.workflow || !matchesAny(actor.permissions, mod.prefix + ":" + permission)) continue;
    const key = mod.id + ":" + permission;
    const group = groups.get(key) ?? { flow: mod.workflow, permission, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  const subjects = new Map<string, Subject>();
  for (const { flow, permission, items: batch } of groups.values()) {
    if (flow.readBatch) {
      for (const [id, subject] of await flow.readBatch(db, actor, batch, permission)) subjects.set(id, subject);
    } else {
      for (const item of batch) {
        try { subjects.set(item.id, await flow.read(db, actor, item.ref_id, permission, item)); }
        catch (e) { if (!(e instanceof AppError)) throw e; }
      }
    }
  }
  return describe(db, items, actor, subjects);
}

export async function workList(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const params = querySchema.parse(input);
  const active = (await activeModules(deps)).filter(m => m.workflow && (!params.module || params.module === m.id));
  if (params.mode === "report" && !active.some(mod => matchesAny(actor.permissions, mod.prefix + ":statistics"))) throw new ForbiddenError();
  const q = deps.db<Work>("rh_work").whereIn("module_key", active.map(m => m.id)).orderBy("updated_at", "desc").orderBy("id");
  if (params.ref) q.where("ref_id", params.ref);
  if (params.mode === "pending") q.where("assignee_id", actor.userId).whereNull("closed_at");
  if (params.mode === "handled") q.whereIn("id", deps.db("rh_work_log").where("user_id", actor.userId).whereNotIn("action", ["submit", "handover"]).select("work_id"));
  if (params.mode === "requested") q.where("requester_id", actor.userId);
  if (params.state === "open") q.whereNull("closed_at");
  if (params.state === "overdue") q.whereNull("closed_at").where("due_at", "<=", Date.now());
  if (params.state === "done") q.where("stage", "done");
  if (params.assignee) q.where("assignee_id", params.assignee);
  const offset = (params.pageNum - 1) * params.pageSize;
  const grouped = new Map<number, { id: number; name: string; total: number; overdue: number }>();
  let total = 0, open = 0, overdue = 0, completed = 0, elapsed = 0;
  const rows = [];
  const pageSize = 200;
  const filter = params.q.toLowerCase();
  let cursor: Work | undefined;
  for (;;) {
    const query = q.clone();
    if (cursor) {
      const { updated_at, id } = cursor;
      query.where(builder => builder.where("updated_at", "<", updated_at)
        .orWhere(inner => inner.where("updated_at", updated_at).where("id", ">", id)));
    }
    const page: Work[] = await query.limit(pageSize);
    for (const item of await visibleBatch(deps.db, page, actor, params.mode === "report")) {
      if (filter && ![item.name, item.state, item.title].some(name => name.toLowerCase().includes(filter))) continue;
      if (params.mode === "pending" && !item.actions.length) continue;
      if (total >= offset && rows.length < params.pageSize) rows.push(item);
      total++;
      if (item.overdue) overdue++;
      if (!item.closed) open++;
      if (item.stage === "done" && item.closed) { elapsed += item.closed - item.created; completed++; }
      if (item.assigneeId) {
        const group = grouped.get(item.assigneeId) || { id: item.assigneeId, name: item.assignee, total: 0, overdue: 0 };
        group.total++;
        if (item.overdue) group.overdue++;
        grouped.set(item.assigneeId, group);
      }
    }
    if (page.length < pageSize) break;
    cursor = page.at(-1);
  }
  return {
    total, rows, open, overdue, completed, avgMinutes: completed ? Math.round(elapsed / completed / 60000) : null,
    workload: [...grouped.values()].sort((a, b) => b.total - a.total)
  };
}

export async function workDetail(deps: AppDependencies, actor: LoginUser, id: string) {
  const item = await deps.db<Work>("rh_work").where("id", z.uuid().parse(id)).first();
  if (!item) throw new AppError("待办不存在", 404);
  await assertModule(deps, item.module_key);
  const data = await viewWork(deps.db, item, actor);
  const log = await deps.db("rh_work_log").where("work_id", item.id).orderBy("revision", "desc");
  return { ...data, history: log.map(row => ({
    actor: row.actor, label: labels[row.action as Action], comment: row.comment, at: Number(row.created_at), version: row.revision
  })) };
}

export async function appendWork(db: Knex, task: Work, actor: LoginUser, action: Action, comment: string) {
  await db("rh_work_log").insert({
    work_id: task.id, user_id: actor.userId, actor: actor.user.user_name, stage: task.stage,
    action, comment, revision: task.revision, created_at: task.updated_at
  });
  await getFlow(task.module_key).changed(db, task, action, actor, comment);
  await emitWorkEvent(db, task, action);
}

export async function requestWork(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const data = requestSchema.parse(input);
  const flow = getFlow(data.module);
  const requestKey = actor.userId + ":" + data.requestId;
  const result = await deps.db.transaction(async db => {
    await assertModule({ ...deps, db }, data.module);
    const subject = await flow.read(db, actor, data.ref, flow.request);
    const replay = await db("rh_work").where("request_key", requestKey).first();
    if (replay) return { id: replay.id, revision: replay.revision, replay: true };
    if (subject.revision !== data.revision) throw new AppError("记录已变化，请重新读取后发起", 409);
    const now = Date.now();
    const task: Work = {
      id: randomUUID(), module_key: data.module, ref_id: data.ref, ref_revision: data.revision,
      requester_id: actor.userId, reviewer_id: data.reviewerId, recipient_id: data.recipientId || null, assignee_id: data.reviewerId,
      stage: flow.first, revision: 1, description: data.description,
      due_at: now + data.dueHours * hours, created_at: now, updated_at: now, closed_at: null
    };
    await flow.validate(db, task, actor);
    const active = data.module + ":" + data.ref;
    if (await db("rh_work").where("active_key", active).first()) throw new AppError("已有在途事项，请勿重复发起", 409);
    try {
      await db("rh_work").insert({ ...task, active_key: active, request_key: requestKey });
    } catch (e) {
      if (["ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE"].includes(String((e as NodeJS.ErrnoException).code))) throw new AppError("事项已提交，请刷新", 409);
      throw e;
    }
    await appendWork(db, task, actor, "submit", data.description);
    return { id: task.id, revision: 1 };
  });
  flushEvents(deps);
  return result;
}

export async function decide(deps: AppDependencies, actor: LoginUser, id: string, input: unknown) {
  const command = decision.parse(input);
  const result = await deps.db.transaction(async db => {
    const prior = await db<Work>("rh_work").where("id", z.uuid().parse(id)).forUpdate().first();
    if (!prior) throw new AppError("事项不存在", 404);
    await assertModule({ ...deps, db }, prior.module_key);
    if (prior.closed_at || prior.revision !== command.revision) throw new AppError("事项已处理或版本已变化，请刷新", 409);
    const flow = getFlow(prior.module_key);
    if (!allowed(prior, actor, flow).includes(command.action)) throw new ForbiddenError("当前状态下不能执行此操作");
    const now = Date.now();
    const updated: Work = { ...prior, revision: prior.revision + 1, updated_at: now, due_at: now + 24 * hours };
    if (command.action === "withdraw") {
      updated.stage = "withdrawn";
      updated.assignee_id = null;
    } else if (command.action === "return") {
      if (!command.comment) throw new ValidationError("请填写退回原因");
      await flow.read(db, actor, prior.ref_id, flow.stages[prior.stage]!.permission, prior);
      const rework = prior.stage === "accept";
      updated.stage = rework ? "repair" : "returned";
      updated.assignee_id = rework ? prior.recipient_id : prior.requester_id;
    } else if (command.action === "resubmit") {
      const subject = await flow.read(db, actor, prior.ref_id, flow.request);
      updated.ref_revision = subject.revision;
      updated.stage = flow.first;
      updated.reviewer_id = command.reviewerId ?? prior.reviewer_id;
      updated.assignee_id = updated.reviewer_id;
      updated.recipient_id = prior.module_key === "equipment" ? null : command.recipientId ?? prior.recipient_id;
      if (command.comment) updated.description = command.comment;
      await flow.validate(db, updated, actor);
    } else Object.assign(updated, await flow.transition(db, prior, command, actor));
    if (["done", "withdrawn"].includes(updated.stage)) updated.closed_at = now;
    const { id: key, ...fields } = updated;
    const count = await db("rh_work").where({ id: key, revision: prior.revision }).update({
      ...fields, ...(updated.closed_at ? { active_key: null } : {})
    });
    if (!count) throw new AppError("状态已变化，请重新读取", 409);
    await appendWork(db, updated, actor, command.action, command.comment);
    return { id, stage: updated.stage, revision: updated.revision };
  });
  flushEvents(deps);
  return result;
}
