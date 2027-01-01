import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Knex } from "knex";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError, ForbiddenError } from "../../shared/errors.js";
import { recordChange } from "../atelier/shared.js";
import { digest } from "../delivery/bundle.js";
import { usage, type Enterprise, slugSchema } from "./policy.js";

const rate = z.number().int().min(0).max(10000000);
const cents = z.number().int().min(-1000000000000).max(1000000000000);
const ref = z.string().trim().min(3).max(100).regex(/^[A-Za-z0-9_./-]+$/);
const payment = z.strictObject({ kind: z.literal("receipt"), reference: ref, cents: cents.positive() });
const adjustment = z.strictObject({ kind: z.literal("adjust"), reference: ref, cents: cents.refine(v => !!v), memo: z.string().trim().min(2).max(300) });
const command = z.discriminatedUnion("kind", [
  payment, adjustment, z.strictObject({ kind: z.literal("settle"), renew: z.boolean(), fingerprint: z.string().length(64) }),
  z.strictObject({ kind: z.literal("void"), memo: z.string().trim().min(2).max(300) })
]);
type Command = z.infer<typeof command>;
interface Invoice {
  id: string; slug: string; period: string; status: string; unit_cents: number; created_at: number;
  settled_at: number | null; renewed_until: number | null; meter_id: string
}
interface Event { actor: string; at: number; event_key: string; kind: string; memo: string; cents: number }
interface Meter { id: string; snapshot: string; seats: number; bytes: number; sampled_at: number }

function project(row: Invoice, meter: Meter, events: Event[], customer = false) {
  const total = (kind: string) => events.filter(e => e.kind === kind).reduce((sum, item) => sum + Number(item.cents), 0);
  const subtotal = Number(row.unit_cents) * Number(meter.seats);
  const due = subtotal + total("adjust");
  const paid = total("receipt");
  const plan = JSON.parse(meter.snapshot) as Enterprise;
  const details = {
    id: row.id, slug: row.slug, period: row.period, status: row.status, plan,
    measurement: { id: meter.id, seats: Number(meter.seats), bytes: Number(meter.bytes), at: Number(meter.sampled_at) },
    unitCents: Number(row.unit_cents), subtotal, due, paid, difference: due - paid, adjusted: total("adjust"),
    settledAt: Number(row.settled_at) || null, renewedUntil: Number(row.renewed_until) || null,
    events: events.map(e => ({
      kind: e.kind, at: Number(e.at), cents: Number(e.cents),
      ...(!customer ? { memo: e.memo, actor: e.actor, reference: e.event_key.split(":").slice(1).join(":") } : {})
    }))
  };
  return { ...details, fingerprint: digest(details) };
}

export async function listBills(db: Knex, slug: string, customer = false) {
  const invoices = await db<Invoice>("rh_invoice").where("slug", slugSchema.parse(slug)).orderBy("created_at", "desc").limit(120);
  const meters = await db<Meter>("rh_meter").where("slug", slug).whereIn("id", invoices.map(row => row.meter_id));
  const events = await db<Event & { invoice_id: string }>("rh_billing_event").whereIn("invoice_id", invoices.map(row => row.id)).orderBy("at").orderBy("id");
  return invoices.map(row => project(row, meters.find(m => m.id === row.meter_id)!, events.filter(e => e.invoice_id === row.id), customer));
}

export async function quote(deps: AppDependencies, slug: string, input: unknown) {
  const { unitCents } = z.object({ unitCents: rate }).parse(input);
  const tenant = deps.platform!.instance(slug).deps;
  const plan = { ...tenant.enterprise! };
  if (plan.status !== "active") throw new AppError("只能为已激活企业试算订阅");
  const meter = await usage(tenant);
  const period = new Date().toISOString().slice(0, 7);
  const draft = { period, unitCents, plan, seats: meter.seats, bytes: meter.bytes, due: unitCents * meter.seats };
  return { ...draft, fingerprint: digest([period, plan, meter.seats, unitCents]) };
}

export async function issueBill(deps: AppDependencies, actor: LoginUser, slug: string, input: unknown) {
  const { fingerprint } = z.object({ fingerprint: z.string().length(64) }).parse(input);
  const draft = await quote(deps, slug, input);
  if (draft.fingerprint !== fingerprint) throw new AppError("用量、套餐或账期已变化，请重新试算", 409);
  return deps.db.transaction(async db => {
    const row = await db("rh_tenant").where("slug", slug).forUpdate().first();
    if (row?.revision !== draft.plan.revision) throw new AppError("套餐已变更，请重新试算", 409);
    const key = slug + ":" + draft.period;
    const existing = await db("rh_invoice").where("cycle_key", key).first();
    if (existing) throw new AppError("当期已有有效账单，请核对原账单", 409);
    const id = randomUUID(), meter = randomUUID(), now = Date.now();
    await db("rh_meter").insert({
      id: meter, slug, seats: draft.seats, bytes: draft.bytes, sampled_at: now, snapshot: JSON.stringify(draft.plan)
    });
    await db("rh_invoice").insert({
      id, slug, period: draft.period, cycle_key: key, meter_id: meter, unit_cents: draft.unitCents, created_at: now, status: "open"
    });
    await recordChange(db, actor, "billing", id, "生成月账单", slug + " · " + draft.period);
    return { id };
  });
}

export function nextMonth(timestamp: number) {
  const date = new Date(timestamp);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 2);
  date.setUTCDate(0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return date.getTime();
}

async function postEvent(deps: AppDependencies, id: string, data: Command, actor?: LoginUser) {
  const now = Date.now();
  const user = actor?.user.user_name || "signed-callback";
  const result = await deps.db.transaction(async db => {
    const bill = await db<Invoice>("rh_invoice").where("id", z.uuid().parse(id)).forUpdate().first();
    if (!bill) throw new AppError("账单不存在", 404);
    const key = data.kind + ":" + ("reference" in data ? data.reference : id);
    const prior = await db("rh_billing_event").where("event_key", key).first();
    const amount = "cents" in data ? data.cents : 0;
    const memo = "memo" in data ? data.memo : data.kind === "settle" ? (data.renew ? "确认并续期" : "仅核销") : "";
    if (prior) {
      if (prior.invoice_id !== id || Number(prior.cents) !== amount || memo !== prior.memo) throw new AppError("流水号已被其他记录使用", 409);
      return { replay: true };
    }
    if (bill.status !== "open") throw new AppError("账单已关闭，无法继续录入", 409);
    const meter = await db<Meter>("rh_meter").where({ id: bill.meter_id }).first();
    const events = await db<Event>("rh_billing_event").where("invoice_id", id).orderBy("at").orderBy("id");
    const current = project(bill, meter!, events);
    if (data.kind === "adjust" && current.due + amount < 0) throw new AppError("调整后应收不能为负数");
    let renewal: { revision: number; expiresAt: number; slug: string } | undefined;
    if (data.kind === "settle") {
      if (current.fingerprint !== data.fingerprint) throw new AppError("账单已变化，请刷新", 409);
      if (current.difference !== 0) throw new AppError("仍有对账差额，请先处理", 409);
      if (data.renew) {
        const revision = current.plan.revision + 1;
        const expiresAt = nextMonth(Math.max(now, current.plan.expiresAt));
        if (expiresAt > 4102444800000) throw new AppError("超出支持的到期时间");
        const changed = await db("rh_tenant").where({ slug: bill.slug, revision: current.plan.revision, status: "active" })
          .update({ revision, expires_at: expiresAt, updated_at: now });
        if (!changed) throw new AppError("原套餐已变化，请先核对，必要时仅核销", 409);
        renewal = { revision, expiresAt, slug: bill.slug };
      }
      await db("rh_invoice").where("id", id).update({ status: "settled", settled_at: now, renewed_until: renewal?.expiresAt ?? null });
    }
    if (data.kind === "void") {
      if (current.paid) throw new AppError("已经收款的账单不能作废");
      await db("rh_invoice").where("id", id).update({ status: "void", cycle_key: null });
    }
    await db("rh_billing_event").insert({
      id: randomUUID(), invoice_id: id, event_key: key, kind: data.kind, cents: amount, actor: user, memo, at: now
    });
    if (actor) await recordChange(db, actor, "billing", id, { settle: "核销", adjust: "调整", receipt: "收款", void: "作废" }[data.kind], bill.slug);
    return { replay: false, renewal };
  });
  if (result.renewal) deps.platform!.reflectRenewal(result.renewal.slug, result.renewal.revision, result.renewal.expiresAt);
  return result;
}

export const reconcile = (deps: AppDependencies, actor: LoginUser, id: string, input: unknown) =>
  postEvent(deps, id, command.parse(input), actor);

// This signed adapter records a receipt only. Activation always requires a separate owner decision.
export async function receivePayment(deps: AppDependencies, input: unknown, signature: string) {
  const secret = deps.config.BILLING_WEBHOOK_SECRET;
  if (secret.length < 32 || !/^[a-f0-9]{64}$/.test(signature)) throw new ForbiddenError();
  const { invoiceId, reference, cents: amount, time } = z.strictObject({
    invoiceId: z.uuid(), reference: ref, cents: cents.positive(), time: z.number().int().positive()
  }).parse(input);
  const content = JSON.stringify([time, invoiceId, reference, amount]);
  const expected = createHmac("sha256", secret).update(content).digest();
  if (Math.abs(Date.now() - time) > 300000 || !timingSafeEqual(Buffer.from(signature, "hex"), expected)) throw new ForbiddenError();
  return postEvent(deps, invoiceId, { kind: "receipt", reference, cents: amount });
}
