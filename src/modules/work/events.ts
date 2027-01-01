import { createHmac, randomUUID } from "node:crypto";
import type { Knex } from "knex";
import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError, ForbiddenError, ValidationError } from "../../shared/errors.js";
import { currentActor } from "../auth/authority.js";
import { readonlyMode } from "../hosting/policy.js";
import { activeModules, assertModule } from "../atelier/modules.js";
import { viewWork, visibleBatch } from "./service.js";
import type { Action, Work } from "./model.js";

export const topics = ["work.updated", "work.overdue", "customer.transferred", "equipment.completed"] as const;
type Topic = typeof topics[number];
const settings = z.object({ topic: z.enum(topics), channel: z.enum(["inbox", "webhook"]), enabled: z.boolean() });
function channelUrl(deps: AppDependencies) {
  const conf = deps.config;
  if (!conf.WORK_WEBHOOK_URL || conf.WORK_WEBHOOK_SECRET.length < 32) return null;
  const target = new URL(conf.WORK_WEBHOOK_URL);
  if (target.username || target.password || target.hash) return null;
  if (target.protocol === "https:") return target;
  return conf.NODE_ENV === "test" && target.protocol === "http:" && target.hostname === "127.0.0.1" ? target : null;
}

export async function subscriptions(deps: AppDependencies, actor: LoginUser) {
  const rows = await deps.db("rh_subscription").where("user_id", actor.userId);
  return {
    external: !!channelUrl(deps),
    topics: topics.map(topic => ({
      topic, inbox: !rows.some(r => r.topic === topic && r.channel === "inbox" && !r.enabled),
      webhook: rows.some(r => r.topic === topic && r.channel === "webhook" && r.enabled)
    }))
  };
}

export async function subscribe(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const item = settings.parse(input);
  if (item.enabled && item.channel === "webhook" && !channelUrl(deps)) throw new ValidationError("尚未配置外部消息通道");
  await deps.db.transaction(async db => {
    await db("rh_subscription").insert({ user_id: actor.userId, ...item }).onConflict(["user_id", "topic", "channel"]).merge();
    if (!item.enabled) await db("rh_dispatch").where({ user_id: actor.userId, channel: item.channel })
      .whereIn("event_id", db("rh_event").where("topic", item.topic).select("id"))
      .whereIn("status", ["PENDING", "FAILED"]).update({ status: "CANCELLED", updated_at: Date.now() });
  });
  return subscriptions(deps, actor);
}

export async function emitWorkEvent(db: Knex, task: Work, action: Action | "overdue") {
  const topic: Topic = action === "overdue" ? "work.overdue" : task.stage !== "done" ? "work.updated" :
    task.module_key === "customer" ? "customer.transferred" : "equipment.completed";
  const id = [task.id, task.revision, topic].join(".");
  const at = Date.now();
  await db("rh_event").insert({ id, topic, work_id: task.id, revision: task.revision, created_at: at }).onConflict("id").ignore();
  const recipients = new Set([task.requester_id, task.assignee_id, task.reviewer_id,
    task.stage === "done" || task.stage === "withdrawn" ? task.recipient_id : null].filter((v): v is number => !!v));
  const opts = await db("rh_subscription").whereIn("user_id", [...recipients]).where("topic", topic);
  for (const userId of recipients) for (const channel of ["inbox", "webhook"]) {
    const option = opts.find(o => Number(o.user_id) === Number(userId) && o.channel === channel);
    if (option ? !option.enabled : channel !== "inbox") continue;
    await db("rh_dispatch").insert({
      id: randomUUID(), event_id: id, user_id: userId, channel, status: channel === "inbox" ? "SENT" : "PENDING",
      created_at: at, updated_at: at
    }).onConflict(["event_id", "user_id", "channel"]).ignore();
  }
}

async function deliver(deps: AppDependencies, id: string) {
  const db = deps.db;
  const start = Date.now();
  const count = await db("rh_dispatch").where({ id, channel: "webhook", status: "PENDING" })
    .update({ status: "SENDING", updated_at: start, attempts: db.raw("attempts + 1") });
  if (!count) return;
  const finish = (status: string, error: string | null = null) => db("rh_dispatch")
    .where({ id, status: "SENDING", updated_at: start }).update({ status, error, updated_at: Date.now() });
  try {
    const item = await db("rh_dispatch").where({ id }).first();
    const event = await db("rh_event").where("id", item.event_id).first();
    const subscriber = await db("rh_subscription").where({ user_id: item.user_id, topic: event.topic, channel: "webhook", enabled: true }).first();
    const target = channelUrl(deps);
    if (!subscriber || !target) { await finish("CANCELLED"); return; }
    const work = await db<Work>("rh_work").where("id", event.work_id).first();
    if (!work) { await finish("CANCELLED"); return; }
    const actor = await currentActor(db, Number(item.user_id));
    await assertModule(deps, work.module_key);
    await viewWork(db, work, actor);
    const content = JSON.stringify({
      id, eventId: event.id, topic: event.topic, workId: work.id, version: event.revision,
      memberId: actor.userId, time: Number(event.created_at), path: "/workspace/todo?work=" + work.id
    });
    const timestamp = String(Date.now());
    const signature = createHmac("sha256", deps.config.WORK_WEBHOOK_SECRET).update(timestamp + "." + content).digest("hex");
    const response = await fetch(target, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000), body: content,
      headers: { "content-type": "application/json", "idempotency-key": id, "x-rh-timestamp": timestamp, "x-rh-signature": signature }
    });
    await response.body?.cancel();
    await finish(response.ok ? "SENT" : "FAILED", response.ok ? null : "HTTP " + response.status);
  } catch (error) {
    await finish(error instanceof AppError ? "CANCELLED" : "FAILED", error instanceof AppError ? "不再具备访问权限" : "通道超时或不可达");
  }
}

export function flushEvents(deps: AppDependencies) {
  if (deps.config.REHEARSAL_MODE) return;
  deps.taskQueue.enqueue("work.deliver", async () => {
    const ids = await deps.db("rh_dispatch").where({ channel: "webhook", status: "PENDING" }).orderBy("created_at").limit(100).pluck("id");
    for (const id of ids) await deliver(deps, id);
  });
}

export async function sweepEvents(deps: AppDependencies) {
  if (deps.config.REHEARSAL_MODE || (deps.enterprise && readonlyMode(deps.enterprise))) return;
  const db = deps.db;
  const enabled = (await activeModules(deps)).map(m => m.id);
  await db("rh_dispatch").where("status", "SENDING").where("updated_at", "<", Date.now() - 60000).update({ status: "PENDING" });
  const overdue = await db("rh_work as w").whereIn("w.module_key", enabled).whereNull("w.closed_at").where("w.due_at", "<=", Date.now())
    .whereNotExists(db("rh_event as e").whereRaw("e.work_id = w.id AND e.revision = w.revision").where("e.topic", "work.overdue"))
    .orderBy("w.due_at").limit(200).select("w.id");
  for (const item of overdue) await db.transaction(async tx => {
    const current = await tx<Work>("rh_work").where("id", item.id).whereNull("closed_at").where("due_at", "<=", Date.now()).forUpdate().first();
    if (current && await tx("rh_module").where({ module_key: current.module_key, enabled: true }).first()
      && (!deps.enterprise || deps.enterprise.modules.some(id => current.module_key === id))) {
      await emitWorkEvent(tx, current, "overdue");
    }
  });
  flushEvents(deps);
}

export function startEvents(deps: AppDependencies) {
  if (deps.config.REHEARSAL_MODE || !deps.config.DATA_TASK_WORKERS_ENABLED || deps.eventTimer) return;
  const run = () => deps.taskQueue.enqueue("work.reminders", () => sweepEvents(deps));
  run();
  deps.eventTimer = setInterval(run, 60000);
  deps.eventTimer.unref();
}

export async function retry(deps: AppDependencies, actor: LoginUser, id: string) {
  const job = await deps.db("rh_dispatch").where({ id: z.uuid().parse(id), user_id: actor.userId, channel: "webhook" }).first();
  if (!job) throw new ForbiddenError();
  const updated = await deps.db("rh_dispatch").where({ id, user_id: actor.userId, status: "FAILED" }).where("attempts", "<", 10)
    .update({ status: "PENDING", updated_at: Date.now() });
  if (!updated) throw new AppError("仅可重试失败的投递，最多尝试 10 次", 409);
  flushEvents(deps);
}

export async function messages(deps: AppDependencies, actor: LoginUser, channel: string) {
  const db = deps.db;
  const records = await db("rh_dispatch as d").join("rh_event as e", "d.event_id", "e.id")
    .where({ "d.user_id": actor.userId, "d.channel": channel }).orderBy("d.created_at", "desc")
    .select("d.id", "d.status", "d.error", "d.attempts", "d.read_at", "e.work_id", "e.topic", "e.created_at");
  const cache = new Map<string, Awaited<ReturnType<typeof viewWork>>>();
  const active = (await activeModules(deps)).filter(mod => mod.workflow).map(mod => mod.id);
  const references: string[] = [...new Set<string>(records.map(entry => entry.work_id))];
  for (let i = 0; i < references.length; i += 200) {
    const batch = await db<Work>("rh_work").whereIn("module_key", active).whereIn("id", references.slice(i, i + 200));
    for (const work of await visibleBatch(db, batch, actor)) cache.set(work.id, work);
  }
  const visible = [];
  for (const entry of records) {
    const item = cache.get(entry.work_id);
    if (!item) continue;
    visible.push({
      id: entry.id, workId: item.id, topic: entry.topic, at: Number(entry.created_at), name: item.name,
      state: item.state, title: item.title, status: entry.status, attempts: entry.attempts, error: entry.error, read: !!entry.read_at
    });
  }
  return visible;
}
