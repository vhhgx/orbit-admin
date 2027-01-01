import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { matchesAny } from "../../middleware/permission.js";
import { ValidationError } from "../../shared/errors.js";
import { toCamel } from "../../shared/case.js";
import { applyOrder, applyPage, type PageQuery } from "../../shared/pagination.js";
import { requiredText } from "../../shared/validation.js";
import { serializeNotice } from "../../shared/domain-serializers.js";

const schema = z.object({
  noticeId: z.coerce.number().int().optional(),
  noticeTitle: requiredText("公告标题不能为空", 50, "公告标题不能超过50个字符"),
  noticeType: z.string(),
  noticeContent: z.string().nullable().optional(),
  status: z.string(),
  remark: z.string().max(255).nullable().optional()
});

export class NoticeService {
  constructor(private readonly deps: AppDependencies) {}

  async list(filters: PageQuery & { noticeTitle?: string | undefined; noticeType?: string | undefined; createBy?: string | undefined }): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db("sys_notice");
    if (filters.noticeTitle) query.where("notice_title", "like", `%${filters.noticeTitle}%`);
    if (filters.noticeType) query.where("notice_type", filters.noticeType);
    if (filters.createBy) query.where("create_by", "like", `%${filters.createBy}%`);
    const count = await query.clone().clearSelect().clearOrder().count<{ total: number | string }>("notice_id as total").first();
    applyOrder(query, filters, { noticeId: "notice_id", noticeTitle: "notice_title", noticeType: "notice_type", createBy: "create_by", createTime: "create_time" }, "notice_id", "desc");
    const total = Number(count?.total ?? 0);
    const rows = await applyPage(query, filters, total);
    return { rows: rows.map(serializeNotice), total };
  }

  async detail(noticeId: number, actor: LoginUser): Promise<Record<string, unknown> | null> {
    const query = this.deps.db("sys_notice").where({ notice_id: noticeId });
    if (!matchesAny(actor.permissions, "system:notice:query") && !matchesAny(actor.permissions, "system:notice:edit")) query.where("status", "0");
    const row = await query.first();
    return row ? serializeNotice(row) : null;
  }

  async create(input: unknown, actor: LoginUser): Promise<number> {
    assertNoticeTitle(input);
    const data = schema.parse(input);
    const ids = await this.deps.db("sys_notice").insert({ ...row(data), create_by: actor.user.user_name, create_time: new Date() });
    return Number(ids[0]);
  }

  async update(input: unknown, actor: LoginUser): Promise<number> {
    assertNoticeTitle(input);
    const data = schema.parse(input);
    if (data.noticeId === undefined) throw new ValidationError("公告ID不能为空");
    const { remark: _remark, ...fields } = row(data);
    return Number(await this.deps.db("sys_notice").where({ notice_id: data.noticeId }).update({ ...fields, update_by: actor.user.user_name, update_time: new Date() }));
  }

  private published(userId: number) {
    return this.deps.db("sys_notice as n")
      .leftJoin("sys_notice_read as r", function joinRead() {
        this.on("r.notice_id", "=", "n.notice_id").andOnVal("r.user_id", "=", userId);
      })
      .where("n.status", "0");
  }

  async inbox(userId: number, page: PageQuery, unreadOnly = false) {
    const query = this.published(userId);
    const count = (unread: boolean) => {
      const q = query.clone();
      if (unread) q.whereNull("r.notice_id");
      return q.count<{ total: number | string }>("n.notice_id as total").first().then((result) => Number(result?.total ?? 0));
    };
    const unreadCount = await count(true);
    const total = unreadOnly ? unreadCount : await count(false);
    if (unreadOnly) query.whereNull("r.notice_id");
    query.select("n.notice_id", "n.notice_title", "n.notice_type", "n.status", "n.create_by", "n.create_time", "r.read_id")
      .orderBy("n.notice_id", "desc");
    const rows = await applyPage(query, { ...page, pageSize: Math.min(100, Math.max(1, page.pageSize)), reasonable: true }, total);
    return { rows: rows.map((item: Record<string, unknown>) => serializeNotice({ ...item, is_read: item.read_id !== null })), unreadCount, total };
  }

  async top(userId: number) {
    const { rows, unreadCount } = await this.inbox(userId, { pageNum: 1, pageSize: 5 });
    return { data: rows, unreadCount };
  }

  async markRead(userId: number, noticeIds: number[]): Promise<void> {
    if (!noticeIds.length) return;
    if (noticeIds.length > 100) throw new ValidationError("一次最多标记 100 条");
    const visible = await this.published(userId).whereIn("n.notice_id", noticeIds).whereNull("r.notice_id").pluck("n.notice_id");
    if (visible.length) {
      await this.deps.db("sys_notice_read")
        .insert(visible.map((noticeId) => ({ notice_id: noticeId, user_id: userId, read_time: new Date() })))
        .onConflict(["user_id", "notice_id"]).ignore();
    }
  }

  async readUsers(noticeId: number, search: string | undefined, pageNum: number, pageSize: number): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db("sys_notice_read as r")
      .join("sys_user as u", function joinUser() {
        this.on("u.user_id", "=", "r.user_id").andOnVal("u.del_flag", "=", "0");
      })
      .leftJoin("sys_dept as d", "d.dept_id", "u.dept_id")
      .where("r.notice_id", noticeId);
    if (search) query.where((builder) => builder.where("u.user_name", "like", `%${search}%`).orWhere("u.nick_name", "like", `%${search}%`));
    const count = await query.clone().clearSelect().clearOrder().count<{ total: number | string }>("r.read_id as total").first();
    const total = Number(count?.total ?? 0);
    const rows = await applyPage(query.select("u.user_id", "u.user_name", "u.nick_name", "d.dept_name", "u.phonenumber", "r.read_time").orderBy("r.read_time", "desc"), { pageNum, pageSize, reasonable: true }, total);
    return { rows: rows.map((item: Record<string, unknown>) => toCamel(item)), total };
  }

  async remove(noticeIds: number[]): Promise<number> {
    return this.deps.db.transaction(async (trx) => {
      await trx("sys_notice_read").whereIn("notice_id", noticeIds).delete();
      return Number(await trx("sys_notice").whereIn("notice_id", noticeIds).delete());
    });
  }
}

function row(data: z.infer<typeof schema>): Record<string, unknown> {
  return { notice_title: data.noticeTitle, notice_type: data.noticeType, notice_content: data.noticeContent ?? null, status: data.status, remark: data.remark ?? null };
}

function assertNoticeTitle(input: unknown): void {
  const title = input && typeof input === "object" ? (input as Record<string, unknown>).noticeTitle : undefined;
  if (typeof title === "string" && /<(\S*?)[^>]*>.*?|<.*?\s*\/>/.test(title)) throw new ValidationError("公告标题不能包含脚本字符");
}
