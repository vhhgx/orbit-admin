import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError, ValidationError } from "../../shared/errors.js";
import { applyOrder, applyPage, type PageQuery } from "../../shared/pagination.js";
import { requiredInteger, requiredText } from "../../shared/validation.js";
import { serializePost } from "../../shared/domain-serializers.js";

const schema = z.object({
  postId: z.coerce.number().int().optional(),
  postCode: requiredText("岗位编码不能为空", 64, "岗位编码长度不能超过64个字符"),
  postName: requiredText("岗位名称不能为空", 50, "岗位名称长度不能超过50个字符"),
  postSort: requiredInteger("显示顺序不能为空"),
  status: z.string(),
  remark: z.string().max(500).nullable().optional()
});

export class PostService {
  constructor(private readonly deps: AppDependencies) {}

  async list(filters: PageQuery & { postCode?: string | undefined; postName?: string | undefined; status?: string | undefined }): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db("sys_post");
    if (filters.postCode) query.where("post_code", "like", `%${filters.postCode}%`);
    if (filters.postName) query.where("post_name", "like", `%${filters.postName}%`);
    if (filters.status) query.where("status", filters.status);
    const count = await query.clone().clearSelect().clearOrder().count<{ total: number | string }>("post_id as total").first();
    applyOrder(query, filters, { postId: "post_id", postCode: "post_code", postName: "post_name", postSort: "post_sort", createTime: "create_time" }, "post_sort");
    const total = Number(count?.total ?? 0);
    const rows = await applyPage(query.select(...POST_COLUMNS), filters, total);
    return { rows: rows.map((item: Record<string, unknown>) => serializePost(item)), total };
  }

  async detail(postId: number): Promise<Record<string, unknown> | null> {
    const row = await this.deps.db("sys_post").select(...POST_COLUMNS).where({ post_id: postId }).first();
    return row ? serializePost(row) : null;
  }

  async options(): Promise<unknown[]> {
    return (await this.deps.db("sys_post").select(...POST_COLUMNS)).map((item) => serializePost(item));
  }

  async create(input: unknown, actor: LoginUser): Promise<number> {
    const data = schema.parse(input);
    await this.unique(data.postName, data.postCode, undefined, "新增");
    const ids = await this.deps.db("sys_post").insert({ ...row(data), create_by: actor.user.user_name, create_time: new Date() });
    return Number(ids[0]);
  }

  async update(input: unknown, actor: LoginUser): Promise<number> {
    const data = schema.parse(input);
    if (data.postId === undefined) throw new ValidationError("岗位ID不能为空");
    await this.unique(data.postName, data.postCode, data.postId, "修改");
    return Number(await this.deps.db("sys_post").where({ post_id: data.postId }).update({ ...row(data), update_by: actor.user.user_name, update_time: new Date() }));
  }

  async remove(postIds: number[]): Promise<number> {
    for (const postId of postIds) {
      const post = await this.deps.db("sys_post").where({ post_id: postId }).first();
      if (!post) continue;
      const count = await this.deps.db("sys_user_post").where({ post_id: postId }).count<{ count: number | string }>("user_id as count").first();
      if (Number(count?.count ?? 0) > 0) throw new AppError(`${post.post_name}已分配,不能删除`);
    }
    return Number(await this.deps.db("sys_post").whereIn("post_id", postIds).delete());
  }

  private async unique(name: string, code: string, ignoreId: number | undefined, action: "新增" | "修改"): Promise<void> {
    const nameQuery = this.deps.db("sys_post").where({ post_name: name });
    const codeQuery = this.deps.db("sys_post").where({ post_code: code });
    if (ignoreId) { nameQuery.whereNot("post_id", ignoreId); codeQuery.whereNot("post_id", ignoreId); }
    if (await nameQuery.first()) throw new AppError(`${action}岗位'${name}'失败，岗位名称已存在`);
    if (await codeQuery.first()) throw new AppError(`${action}岗位'${name}'失败，岗位编码已存在`);
  }
}

const POST_COLUMNS = ["post_id", "post_code", "post_name", "post_sort", "status", "create_by", "create_time", "remark"];

function row(data: z.infer<typeof schema>): Record<string, unknown> {
  return { post_code: data.postCode, post_name: data.postName, post_sort: data.postSort, status: data.status, remark: data.remark ?? null };
}
