import bcrypt from "bcryptjs";
import type { File as FormidableFile } from "formidable";
import { z } from "zod";
import type { AppDependencies, LoginUser, UserRecord } from "../../types.js";
import { AppError } from "../../shared/errors.js";
import { CacheKeys } from "../../shared/constants.js";
import { FileService } from "../common/file.service.js";
import { serializeSessionUser } from "../../shared/domain-serializers.js";

const profileSchema = z.object({
  nickName: z.string().optional(),
  email: z.string().optional(),
  phonenumber: z.string().optional(),
  sex: z.string().optional()
});

export class ProfileService {
  constructor(private readonly deps: AppDependencies, private readonly files: FileService) {}

  async get(session: LoginUser): Promise<Record<string, unknown>> {
    const user = session.user;
    const [roles, posts] = await Promise.all([
      this.deps.db("sys_role as r").join("sys_user_role as ur", "ur.role_id", "r.role_id").where({ "ur.user_id": session.userId, "r.del_flag": "0" }).pluck("r.role_name"),
      this.deps.db("sys_post as p").join("sys_user_post as up", "up.post_id", "p.post_id").where("up.user_id", session.userId).pluck("p.post_name")
    ]);
    return { data: await serializeSessionUser(this.deps.db, user), roleGroup: roles.join(","), postGroup: posts.join(",") };
  }

  async update(input: unknown, session: LoginUser): Promise<number> {
    const data = profileSchema.parse(input);
    for (const [field, value, message] of [
      ["phonenumber", data.phonenumber, "手机号码已存在"], ["email", data.email, "邮箱账号已存在"]
    ] as const) {
      if (value && await this.deps.db("sys_user").where(field, value).whereNot("user_id", session.userId).where("del_flag", "0").first()) {
        throw new AppError(`修改用户'${session.user.user_name}'失败，${message}`);
      }
    }
    const fields: Record<string, unknown> = { update_time: new Date() };
    if (data.nickName) fields.nick_name = data.nickName;
    if (data.email !== undefined) fields.email = data.email;
    if (data.phonenumber !== undefined) fields.phonenumber = data.phonenumber;
    if (data.sex) fields.sex = data.sex;
    const updated = await this.deps.db("sys_user").where({ user_id: session.userId }).update(fields);
    if (updated) await this.refreshSession(session);
    return Number(updated);
  }

  async updatePassword(input: unknown, session: LoginUser): Promise<number> {
    const data = z.object({ oldPassword: z.string(), newPassword: z.string() }).parse(input);
    const user = await this.user(session.userId);
    if (!(await bcrypt.compare(data.oldPassword, user.password))) throw new AppError("修改密码失败，旧密码错误");
    if (await bcrypt.compare(data.newPassword, user.password)) throw new AppError("新密码不能与旧密码相同");
    const updated = await this.deps.db("sys_user").where({ user_id: session.userId }).update({
      password: await bcrypt.hash(data.newPassword, 10), pwd_update_date: new Date(), update_by: user.user_name, update_time: new Date()
    });
    if (updated) await this.refreshSession(session);
    return Number(updated);
  }

  async avatar(file: FormidableFile, session: LoginUser): Promise<string> {
    const current = await this.user(session.userId);
    const stored = await this.files.store(file, "avatar", true);
    const avatar = `/profile/${stored.relativePath}`;
    try {
      await this.deps.db("sys_user").where({ user_id: session.userId }).update({ avatar, update_by: current.user_name, update_time: new Date() });
    } catch (error) {
      await this.files.removeResource(avatar).catch((cleanupError: unknown) => {
        this.deps.logger.error({ err: cleanupError, avatar }, "failed to compensate new avatar after database error");
      });
      throw error;
    }
    if (current.avatar) {
      await this.files.removeResource(current.avatar).catch((error: unknown) => {
        this.deps.logger.warn({ err: error, avatar: current.avatar }, "failed to remove replaced avatar");
      });
    }
    await this.refreshSession(session);
    return avatar;
  }

  private async user(userId: number): Promise<UserRecord> {
    const user = await this.deps.db<UserRecord>("sys_user as u").leftJoin("sys_dept as d", "d.dept_id", "u.dept_id")
      .select("u.*", "d.dept_name", "d.leader as dept_leader").where({ "u.user_id": userId, "u.del_flag": "0" }).first();
    if (!user) throw new AppError("用户不存在");
    return user;
  }

  private async refreshSession(session: LoginUser): Promise<void> {
    session.user = await this.user(session.userId);
    const ttl = await this.deps.cache.ttl(CacheKeys.loginToken(session.token));
    if (ttl > 0) await this.deps.cache.set(CacheKeys.loginToken(session.token), JSON.stringify(session), ttl);
  }
}
