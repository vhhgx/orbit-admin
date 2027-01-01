import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { z } from "zod";
import type { AppDependencies, LoginUser, UserRecord } from "../../types.js";
import { CacheKeys, UserConstants } from "../../shared/constants.js";
import { AppError, UnauthorizedError } from "../../shared/errors.js";
import { currentActor, permissionList } from "./authority.js";
import { activeModules, modules } from "../atelier/modules.js";
import { buildRouters, getUserMenus } from "./router-builder.js";
import { resolveIpLocation } from "../../shared/ip-location.js";
import { serializeSessionUser } from "../../shared/domain-serializers.js";

const loginSchema = z.object({
  username: z.string().optional().default(""),
  password: z.string().optional().default(""),
  code: z.string().optional().default(""),
  uuid: z.string().optional().default("")
});

const registerSchema = z.object({
  username: z.string().optional().default(""),
  password: z.string().optional().default(""),
  code: z.string().optional().default(""),
  uuid: z.string().optional().default("")
});

export class AuthService {
  constructor(private readonly deps: AppDependencies) {}

  async login(input: unknown, client: ClientInfo): Promise<string> {
    const body = loginSchema.parse(input);
    try {
      await this.validateCaptcha(body.code, body.uuid);
    } catch (error) {
      this.recordLogin(body.username, client, "1", error instanceof Error ? error.message : "验证码错误");
      throw error;
    }
    await this.loginPreCheck(body.username, body.password, client);
    const user = await this.findUser(body.username);

    if (!user) {
      this.recordLogin(body.username, client, "1", "用户不存在/密码错误");
      throw new AppError("用户不存在/密码错误");
    }
    if (user.status === UserConstants.DISABLED) {
      this.recordLogin(body.username, client, "1", "用户已封禁，请联系管理员");
      throw new AppError("用户已封禁，请联系管理员");
    }
    const identity = await this.deps.db("rh_identity").where("user_id", user.user_id).first();
    if (identity?.disabled || identity?.subject_key) {
      this.recordLogin(body.username, client, "1", "请使用企业登录");
      throw new AppError("请使用企业登录或联系管理员");
    }
    await this.assertPasswordNotLocked(body.username);
    if (!(await bcrypt.compare(body.password, user.password))) {
      await this.onPasswordFailure(body.username);
      this.recordLogin(body.username, client, "1", "用户不存在/密码错误");
      throw new AppError("用户不存在/密码错误");
    }
    await this.deps.cache.delete(CacheKeys.passwordError(body.username));

    return this.issueSession(user, client, Number(identity?.epoch ?? 0));
  }

  async enterpriseLogin(issuer: string, subjectKey: string, client: ClientInfo) {
    const binding = await this.deps.db("rh_identity").where({ issuer, subject_key: subjectKey, disabled: false }).first();
    if (!binding || Number(binding.user_id) === 1) throw new AppError("身份尚未绑定或已停用，请联系管理员");
    const { user } = await currentActor(this.deps.db, Number(binding.user_id));
    return this.issueSession(user, client, Number(binding.epoch), true);
  }

  private async issueSession(user: UserRecord, client: ClientInfo, identityEpoch: number, federated = false) {
    const [roles, permissions, roleIds] = await Promise.all([
      this.getRoles(user.user_id),
      this.getPermissions(user.user_id),
      this.getActiveRoleIds(user.user_id)
    ]);
    const tokenId = randomUUID().replaceAll("-", "");
    const now = Date.now();
    const loginDate = new Date();
    user.login_ip = client.ip;
    user.login_date = loginDate;
    const ttlSeconds = this.deps.config.TOKEN_EXPIRE_MINUTES * 60;
    const location = await resolveIpLocation(this.deps.config, client.ip, this.deps.logger);
    const session: LoginUser = {
      userId: Number(user.user_id),
      deptId: user.dept_id === null ? null : Number(user.dept_id),
      token: tokenId, identityEpoch, federated,
      loginTime: now,
      expireTime: now + ttlSeconds * 1000,
      ipaddr: client.ip,
      loginLocation: location,
      browser: client.browser,
      os: client.os,
      permissions,
      roles,
      roleIds,
      user
    };
    await this.deps.cache.set(CacheKeys.loginToken(tokenId), JSON.stringify(session), ttlSeconds);
    await this.deps.db("sys_user").where({ user_id: user.user_id }).update({ login_ip: client.ip, login_date: loginDate });
    this.recordLogin(user.user_name, client, "0", federated ? "企业登录成功" : "登录成功", location);
    return jwt.sign({ login_user_key: tokenId, sub: user.user_name }, this.deps.config.JWT_SECRET);
  }

  async register(input: unknown, client: ClientInfo): Promise<void> {
    if (!(await this.registerEnabled())) throw new AppError("当前系统没有开启注册功能！");
    const body = registerSchema.parse(input);
    await this.validateCaptcha(body.code, body.uuid);
    if (!body.username) throw new AppError("用户名不能为空");
    if (!body.password) throw new AppError("用户密码不能为空");
    if (body.username.length < 2 || body.username.length > 20) throw new AppError("账户长度必须在2到20个字符之间");
    if (body.password.length < 5 || body.password.length > 20) throw new AppError("密码长度必须在5到20个字符之间");
    if (await this.deps.db("sys_user").where({ user_name: body.username, del_flag: UserConstants.NOT_DELETED }).first()) {
      throw new AppError(`保存用户'${body.username}'失败，注册账号已存在`);
    }
    const password = await bcrypt.hash(body.password, 10);
    await this.deps.db("sys_user").insert({
      user_name: body.username,
      nick_name: body.username,
      password,
      status: "0",
      del_flag: "0",
      pwd_update_date: new Date(),
      create_time: new Date()
    });
    this.recordLogin(body.username, client, "0", "注册成功");
  }

  async resolveAuthorization(header: string): Promise<LoginUser> {
    const token = header.startsWith("Bearer ") ? header.slice(7) : header;
    if (!token) throw new UnauthorizedError("用户未登录", "auth.userNotLoggedIn");
    let payload: JwtPayload;
    try {
      const decoded = jwt.verify(token, this.deps.config.JWT_SECRET);
      if (typeof decoded === "string") throw new Error("invalid token payload");
      payload = decoded;
    } catch {
      throw new UnauthorizedError("登录状态已过期", "auth.loginExpired");
    }
    const tokenId = payload.login_user_key;
    if (typeof tokenId !== "string") throw new UnauthorizedError("令牌验证失败", "auth.tokenInvalid");
    const key = CacheKeys.loginToken(tokenId);
    const raw = await this.deps.cache.get(key);
    if (!raw) throw new UnauthorizedError("登录状态已过期", "auth.loginExpired");
    const session = JSON.parse(raw) as LoginUser;
    const identity = await this.deps.db("rh_identity").where({ user_id: session.userId }).first("epoch", "disabled");
    if (identity?.disabled || Number(identity?.epoch ?? 0) !== (session.identityEpoch ?? 0)) {
      await this.deps.cache.delete(key);
      throw new UnauthorizedError("身份已变更，请重新登录");
    }
    const actor = await currentActor(this.deps.db, session.userId, session.roleIds);
    session.deptId = actor.deptId;
    session.user = actor.user;
    session.roleIds = actor.roleIds;
    session.roles = actor.roles;
    session.permissions = actor.permissions;
    const ttl = await this.deps.cache.ttl(key);
    const refreshThreshold = Math.min(20 * 60, this.deps.config.TOKEN_EXPIRE_MINUTES * 30);
    if (ttl > 0 && ttl < refreshThreshold) {
      const ttlSeconds = this.deps.config.TOKEN_EXPIRE_MINUTES * 60;
      session.expireTime = Date.now() + ttlSeconds * 1000;
      await this.deps.cache.set(key, JSON.stringify(session), ttlSeconds);
    }
    return session;
  }

  async logout(session: LoginUser): Promise<void> {
    await this.deps.cache.delete(CacheKeys.loginToken(session.token));
    this.recordLogin(session.user.user_name, { ip: session.ipaddr, userAgent: session.browser, browser: session.browser, os: session.os }, "0", "退出成功", session.loginLocation);
  }

  async getInfo(session: LoginUser): Promise<Record<string, unknown>> {
    const user = session.user;
    const [roles, permissions] = await Promise.all([
      this.getRoles(user.user_id),
      session.userId === UserConstants.ADMIN_ID ? Promise.resolve(["*:*:*"]) : this.getPermissionsByRoleIds(session.roleIds)
    ]);
    session.roles = roles;
    if (!sameValues(session.permissions, permissions)) {
      session.permissions = permissions;
      await this.deps.cache.set(CacheKeys.loginToken(session.token), JSON.stringify(session), this.deps.config.TOKEN_EXPIRE_MINUTES * 60);
    }
    const camelUser = await serializeSessionUser(this.deps.db, user);
    const [passwordCharacterType, modifyPolicy, passwordDays] = await Promise.all([
      this.configValue("sys.account.chrtype", "0"),
      this.configValue("sys.account.initPasswordModify", "0"),
      this.configValue("sys.account.passwordValidateDays", "0")
    ]);
    const updateTime = user.pwd_update_date ? new Date(user.pwd_update_date).getTime() : 0;
    const validateDays = Number(passwordDays) || 0;
    return {
      user: camelUser,
      roles,
      permissions,
      enterpriseLogin: !!session.federated,
      pwdChrtype: passwordCharacterType,
      isDefaultModifyPwd: modifyPolicy === "1" && user.pwd_update_date === null,
      isPasswordExpired: validateDays > 0 && (updateTime === 0 || Math.floor(Math.abs(Date.now() - updateTime) / 86_400_000) > validateDays)
    };
  }

  async captchaEnabled(): Promise<boolean> {
    const configured = await this.configValue("sys.account.captchaEnabled", String(this.deps.config.CAPTCHA_ENABLED));
    return configured === "true";
  }

  async registerEnabled(): Promise<boolean> {
    if (this.deps.enterprise) return false;
    const configured = await this.configValue("sys.account.registerUser", String(this.deps.config.REGISTER_ENABLED));
    return configured === "true";
  }

  async getRouters(userId: number, client: "atelier" | "official" = "official", roleIds?: number[]): Promise<ReturnType<typeof buildRouters>> {
    const menus = await getUserMenus(this.deps.db, userId, roleIds);
    const active = await activeModules(this.deps);
    return buildRouters(menus.filter((menu) => {
      if (this.deps.enterprise && /^(?:monitor\/(?:job|server|cache|druid)|tool\/)\/?.*/.test(String(menu.component))) return false;
      if (menu.publish_target && menu.publish_target !== client) return false;
      const owner = modules.find((mod) => mod.component === menu.component);
      return !owner || active.includes(owner);
    }));
  }

  async unlock(password: string, session: LoginUser): Promise<void> {
    if (session.federated) throw new AppError("请退出后通过企业登录重新验证");
    if (!password) throw new AppError("密码不能为空");
    const user = await this.findUser(session.user.user_name);
    if (!user) throw new AppError("服务器超时，请重新登录");
    if (!(await bcrypt.compare(password, user.password))) throw new AppError("密码错误，请重新输入");
  }

  private async validateCaptcha(code: string, uuid: string): Promise<void> {
    if (!(await this.captchaEnabled())) return;
    if (!uuid) throw new AppError("验证码已失效");
    const key = CacheKeys.captcha(uuid);
    const expected = await this.deps.cache.get(key);
    await this.deps.cache.delete(key);
    if (expected === null) throw new AppError("验证码已失效");
    if (code.toLowerCase() !== expected.toLowerCase()) throw new AppError("验证码错误");
  }

  private async configValue(key: string, fallback: string): Promise<string> {
    const cacheKey = CacheKeys.config(key);
    const cached = await this.deps.cache.get(cacheKey);
    if (cached !== null) return cached;
    const hasTable = await this.deps.db.schema.hasTable("sys_config");
    if (!hasTable) return fallback;
    const row = await this.deps.db("sys_config").where({ config_key: key }).first("config_value");
    const value = row ? String(row.config_value) : fallback;
    await this.deps.cache.set(cacheKey, value);
    return value;
  }

  private async loginPreCheck(username: string, password: string, client: ClientInfo): Promise<void> {
    if (!username || !password) {
      this.recordLogin(username, client, "1", "* 必须填写");
      throw new AppError("用户不存在/密码错误");
    }
    if (password.length < 5 || password.length > 20 || username.length < 2 || username.length > 20) {
      this.recordLogin(username, client, "1", "用户不存在/密码错误");
      throw new AppError("用户不存在/密码错误");
    }
    const patterns = (await this.configValue("sys.login.blackIPList", "")).split(";").map((item) => item.trim()).filter(Boolean);
    if (patterns.some((pattern) => matchesIp(pattern, client.ip))) {
      this.recordLogin(username, client, "1", "很遗憾，访问IP已被列入系统黑名单");
      throw new AppError("很遗憾，访问IP已被列入系统黑名单");
    }
  }

  private async assertPasswordNotLocked(username: string): Promise<void> {
    const count = Number((await this.deps.cache.get(CacheKeys.passwordError(username))) ?? 0);
    if (count >= this.deps.config.PASSWORD_MAX_RETRY) {
      throw new AppError(`密码输入错误${count}次，帐户锁定${this.deps.config.PASSWORD_LOCK_MINUTES}分钟`);
    }
  }

  private async onPasswordFailure(username: string): Promise<number> {
    const key = CacheKeys.passwordError(username);
    const count = await this.deps.cache.increment(key);
    await this.deps.cache.expire(key, this.deps.config.PASSWORD_LOCK_MINUTES * 60);
    return count;
  }

  private async findUser(username: string): Promise<UserRecord | undefined> {
    return this.deps.db<UserRecord>("sys_user as u")
      .leftJoin("sys_dept as d", "d.dept_id", "u.dept_id")
      .select("u.*", "d.dept_name", "d.leader as dept_leader")
      .where({ "u.user_name": username, "u.del_flag": UserConstants.NOT_DELETED })
      .first();
  }

  private async getRoles(userId: number): Promise<string[]> {
    if (userId === UserConstants.ADMIN_ID) return ["admin"];
    const rows = await this.deps.db("sys_role as r")
      .join("sys_user_role as ur", "ur.role_id", "r.role_id")
      .where({ "ur.user_id": userId, "r.del_flag": "0" })
      .select("r.role_key");
    return rows.map((row) => String(row.role_key));
  }

  private async getPermissions(userId: number): Promise<string[]> {
    if (userId === UserConstants.ADMIN_ID) return ["*:*:*"];
    const rows = await this.deps.db("sys_menu as m")
      .join("sys_role_menu as rm", "rm.menu_id", "m.menu_id")
      .join("sys_user_role as ur", "ur.role_id", "rm.role_id")
      .join("sys_role as r", "r.role_id", "ur.role_id")
      .where({ "ur.user_id": userId, "m.status": "0", "r.status": "0", "r.del_flag": "0" })
      .whereNotNull("m.perms")
      .whereNot("m.perms", "")
      .distinct("m.perms");
    return permissionList(rows.map((row) => String(row.perms)));
  }

  private async getActiveRoleIds(userId: number): Promise<number[]> {
    if (userId === UserConstants.ADMIN_ID) return [UserConstants.ADMIN_ROLE_ID];
    const rows = await this.deps.db("sys_role as r").join("sys_user_role as ur", "ur.role_id", "r.role_id")
      .where({ "ur.user_id": userId, "r.status": "0", "r.del_flag": "0" }).pluck("r.role_id");
    return rows.map(Number);
  }

  private async getPermissionsByRoleIds(roleIds: number[]): Promise<string[]> {
    if (!roleIds.length) return [];
    const rows = await this.deps.db("sys_menu as m").join("sys_role_menu as rm", "rm.menu_id", "m.menu_id")
      .whereIn("rm.role_id", roleIds).where({ "m.status": "0" }).whereNotNull("m.perms").whereNot("m.perms", "").distinct("m.perms");
    return permissionList(rows.map((item) => String(item.perms)));
  }

  private recordLogin(
    username: string,
    client: ClientInfo,
    status: "0" | "1",
    msg: string,
    location?: string
  ): void {
    this.deps.taskQueue.enqueue("login-audit", async () => {
      await this.deps.db("sys_logininfor").insert({
        user_name: username,
        ipaddr: client.ip,
        login_location: location ?? await resolveIpLocation(this.deps.config, client.ip, this.deps.logger),
        browser: client.browser,
        os: client.os,
        status,
        msg,
        login_time: new Date()
      });
    });
  }
}

function matchesIp(pattern: string, input: string): boolean {
  const ip = input.startsWith("::ffff:") ? input.slice(7) : input;
  const target = ipv4(ip);
  if (!target) return pattern === ip;
  if (pattern.includes("-")) {
    const [from, to] = pattern.split("-", 2).map(ipv4);
    if (!from || !to) return false;
    const value = ipv4Number(target);
    const start = ipv4Number(from);
    const end = ipv4Number(to);
    return Math.min(start, end) <= value && value <= Math.max(start, end);
  }
  const parts = pattern.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part, index) => part === "*" || Number(part) === target[index]);
}

function ipv4(value: string): number[] | null {
  const parts = value.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null;
  return parts.map(Number);
}

function ipv4Number(parts: number[]): number {
  return parts.reduce((result, part) => result * 256 + part, 0);
}

function sameValues(left: string[], right: string[]): boolean {
  return left.length === right.length && new Set(left).size === new Set(right).size && left.every((value) => right.includes(value));
}

export interface ClientInfo {
  ip: string;
  userAgent: string;
  browser: string;
  os: string;
}
