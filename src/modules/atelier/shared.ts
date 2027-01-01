import type { Knex } from "knex";
import type { Middleware } from "koa";
import type { LoginUser } from "../../types.js";
import { AppError, ForbiddenError } from "../../shared/errors.js";

export const ownerOnly: Middleware = async (ctx, next) => {
  if (ctx.state.loginUser?.userId !== 1) throw new ForbiddenError("仅企业主管理员可执行此操作");
  await next();
};

export async function recordChange(db: Knex, actor: LoginUser, domain: string, ref: string | number, action: string, summary = "") {
  await db("rh_change").insert({
    domain, ref: String(ref), action, user_id: actor.userId, actor: actor.user.user_name,
    summary: summary.slice(0, 4000), created_at: new Date()
  });
}

export async function readSetting<T>(db: Knex, key: string, fallback: T): Promise<{ value: T; revision: number }> {
  const row = await db("rh_setting").where({ setting_key: key }).first();
  return row ? { value: JSON.parse(row.content) as T, revision: Number(row.revision) } : { value: fallback, revision: 0 };
}

// Use a caller-owned transaction when updating related records.
export async function writeSetting(db: Knex, key: string, value: unknown, revision: number): Promise<void> {
  const fields = { content: JSON.stringify(value), updated_at: new Date(), revision: revision + 1 };
  if (revision === 0) {
    try {
      await db("rh_setting").insert({ setting_key: key, ...fields });
      return;
    } catch (cause) {
      if (!["ER_DUP_ENTRY", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(String((cause as { code?: string }).code))) throw cause;
    }
  } else if (await db("rh_setting").where({ setting_key: key, revision }).update(fields)) return;
  throw new AppError("配置已被其他人修改，请刷新后核对变更", 409);
}
