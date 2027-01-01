import { randomUUID } from "node:crypto";
import type { Knex } from "knex";
import type { File } from "formidable";
import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError } from "../../shared/errors.js";
import { CustomerRepository } from "./customer.repository.js";
import type { Customer } from "./customer.types.js";
import { customerScope, maskPhone, phonePolicy } from "./customer.policy.js";
import type { FileService } from "../common/file.service.js";

interface Delta { key: string; label: string; before: unknown; after: unknown }
interface Detail { changes?: Delta[]; note?: string; taskId?: string; attachmentId?: string }
const labels = {
  customerName: "客户名称", contactName: "联系人", phone: "手机号", email: "邮箱", remark: "备注",
  status: "状态", deptName: "所属部门", ownerName: "负责人"
};

export function changes(before: Customer, after: Customer): Delta[] {
  return (Object.keys(labels) as Array<keyof typeof labels>).flatMap(key => {
    if (before[key] === after[key]) return [];
    return [{ key, label: labels[key], before: before[key] ?? null, after: after[key] ?? null }];
  });
}
export async function customerEvent(db: Knex, id: number, actor: LoginUser, action: string, body: Detail = {}) {
  await db("rh_customer_event").insert({
    customer_id: id, user_id: actor.userId, actor: actor.user.user_name, action, body: JSON.stringify(body), created_at: new Date()
  });
}
const redact = (v: string) => v.replace(/1\d{10}/g, phone => maskPhone(phone) || "");

export async function customerRecord(db: Knex, id: number, actor: LoginUser, action = "query") {
  const repo = new CustomerRepository(db);
  const row = await repo.detail(id, await customerScope(db, actor, "query"), actor.userId);
  if (action !== "query") await repo.detail(id, await customerScope(db, actor, action), actor.userId);
  return row;
}

export async function overview(deps: AppDependencies, id: number, actor: LoginUser, before?: number) {
  const db = deps.db;
  const row = await customerRecord(db, id, actor);
  const phones = await phonePolicy(db, actor);
  const rights = phones.forRow(row);
  const creator = await db("sys_user").where("user_id", row.createByUserId).first("nick_name");
  const query = db("rh_customer_event").where({ customer_id: id }).orderBy("id", "desc").limit(41);
  if (before) query.where("id", "<", before);
  const events = await query;
  const timeline = events.slice(0, 40).map(event => {
    const body = JSON.parse(event.body) as Detail;
    if (!rights.raw) {
      if (body.note) body.note = redact(body.note);
      if (body.changes) body.changes = body.changes.filter(change => change.key !== "phone" || rights.visible).map(change => {
        const format = (value: unknown) => typeof value === "string" ? change.key === "phone" ? maskPhone(value) : redact(value) : value;
        return { ...change, before: format(change.before), after: format(change.after) };
      });
    }
    return { id: event.id, action: event.action, actor: event.actor, createdAt: event.created_at, ...body };
  });
  const files = await db("rh_attachment").where({ domain: "customer", ref_id: id }).orderBy("created_at", "desc")
    .select("id", "file_name as name", "size", "created_at as createdAt");
  return {
    customer: phones.project(row), creator: creator?.nick_name || row.createBy, timeline,
    next: events.length > 40 ? timeline.at(-1)?.id : null,
    files: files.map(item => ({ ...item, name: rights.raw ? item.name : redact(item.name) }))
  };
}

export async function follow(db: Knex, id: number, actor: LoginUser, input: unknown) {
  const { note } = z.object({ note: z.string().trim().min(1).max(2000) }).parse(input);
  await db.transaction(async tx => {
    await customerRecord(tx, id, actor, "follow");
    await customerEvent(tx, id, actor, "添加跟进", { note });
  });
}

export async function attach(db: Knex, files: FileService, id: number, actor: LoginUser, file: File) {
  await customerRecord(db, id, actor, "attach");
  const stored = await files.store(file, "private/customer", true);
  const key = randomUUID();
  try {
    await db.transaction(async tx => {
      await customerRecord(tx, id, actor, "attach");
      await tx("rh_attachment").insert({
        id: key, domain: "customer", ref_id: id, user_id: actor.userId, storage_key: stored.relativePath,
        file_name: stored.originalFilename, size: file.size, created_at: new Date()
      });
      await customerEvent(tx, id, actor, "上传附件", { note: stored.originalFilename, attachmentId: key });
    });
    return { id: key };
  } catch (error) {
    await files.removeResource(stored.relativePath);
    throw error;
  }
}

export async function downloadAttachment(db: Knex, files: FileService, id: number, actor: LoginUser, key: string) {
  const customer = await customerRecord(db, id, actor);
  const row = await db("rh_attachment").where({ domain: "customer", ref_id: id, id: z.uuid().parse(key) }).first();
  if (!row) throw new AppError("附件不存在", 404);
  const raw = (await phonePolicy(db, actor)).forRow(customer).raw;
  return { ...await files.resolveExisting(row.storage_key), name: raw ? row.file_name : redact(row.file_name) };
}
