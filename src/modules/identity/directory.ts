import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Knex } from "knex";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError } from "../../shared/errors.js";
import { digest } from "../delivery/bundle.js";
import { recordChange } from "../atelier/shared.js";
import { configured, subjectKey } from "./oidc.js";
import { assertSeat } from "../hosting/policy.js";

const member = z.strictObject({
  account: z.string().trim().min(2).max(30).regex(/^[\w.-]+$/),
  name: z.string().trim().min(1).max(30), subject: z.string().min(1).max(255).optional(),
  department: z.array(z.string().trim().min(1).max(30).refine(v => !v.includes("/") && [...v].every(c => c.charCodeAt(0) >= 32))).min(1).max(6),
  roles: z.array(z.string().max(64).regex(/^[\w.-]+$/)).min(1).max(30),
  bind: z.boolean().default(false), active: z.boolean().default(true), reactivate: z.boolean().default(false)
});
const schema = z.strictObject({
  format: z.literal("orbit-admin-directory/1"), issuer: z.string().max(512).default(""), members: z.array(z.unknown()).min(1).max(500)
});
type Input = z.infer<typeof member>;
type Action = "create" | "bind" | "update" | "skip" | "issue";
interface Result {
  line: number; account: string; action: Action; reason: string;
  department?: string; roles?: string[]; creates?: string[]; prior?: string
}

async function departments(db: Knex) {
  const data = await db("sys_dept").where("del_flag", "0").select("dept_id", "dept_name", "parent_id", "ancestors", "status");
  const byPath = new Map<string, { id: number; ancestors: string; active: boolean }>();
  for (const dept of data) {
    const parents = String(dept.ancestors).split(",").map(Number).filter(Boolean).map(id => data.find(row => Number(row.dept_id) === id));
    const path = [...parents, dept].map(d => d?.dept_name || "").join("/");
    const active = !byPath.has(path) && [...parents, dept].every(d => d?.status === "0");
    byPath.set(path, { id: Number(dept.dept_id), ancestors: String(dept.ancestors), active });
  }
  return byPath;
}

export async function directoryInfo(deps: AppDependencies) {
  const { db } = deps;
  const paths = await departments(db);
  return {
    enabled: configured(deps), issuer: configured(deps) ? deps.config.OIDC_ISSUER : "",
    departments: [...paths].filter(([, row]) => row.active).map(([path]) => path),
    roles: await db("sys_role").where({ del_flag: "0", status: "0" }).whereNot("role_id", 1).whereNot("role_key", "admin")
      .orderBy("role_sort").select("role_key as code", "role_name as name"),
    members: (await db("sys_user as u").leftJoin("rh_identity as i", "i.user_id", "u.user_id").where("u.del_flag", "0")
      .orderBy("u.user_id").select("u.user_id as id", "u.user_name as account", "u.nick_name as name", "u.status", "i.disabled", "i.subject_key"))
      .map(row => ({ id: row.id, account: row.account, name: row.name, external: !!row.subject_key, active: !row.disabled && row.status === "0", departed: !!row.disabled })),
    issues: await db("rh_sync_issue").whereNull("resolved_at").orderBy("created_at", "desc").limit(500)
      .select("id", "account", "reason", "created_at as createdAt")
  };
}

async function inspect(deps: AppDependencies, input: unknown) {
  const data = schema.parse(input);
  const db = deps.db;
  const paths = await departments(db);
  const roles = new Map<string, number>((await db("sys_role").where({ del_flag: "0", status: "0" })
    .whereNot("role_id", 1).whereNot("role_key", "admin")).map(row => [row.role_key, Number(row.role_id)]));
  const users = await db("sys_user").select("user_id", "user_name", "nick_name", "dept_id", "del_flag", "status");
  const assignments = await db("sys_user_role").select("user_id", "role_id");
  const identities = await db("rh_identity");
  const parsed = data.members.map(raw => member.safeParse(raw));
  const steps: { row: Input; roleIds: number[]; userId?: number; epoch: number }[] = [];
  let free = deps.enterprise ? deps.enterprise.seats - users.filter(u => u.del_flag === "0" && u.status === "0").length : Infinity;
  const rows: Result[] = parsed.map((item, index) => {
    const line = index + 1;
    if (!item.success) return { line, account: "第 " + line + " 行", action: "issue", reason: "字段格式不正确 " + item.error.issues[0]?.path.join(".") };
    const row = item.data;
    const { account, subject } = row;
    const issue = (reason: string): Result => ({ line, account, action: "issue", reason });
    if (parsed.some((r, i) => i !== index && r.success && (r.data.account.toLowerCase() === account.toLowerCase() ||
        (subject && r.data.subject === subject)))) return issue("文件中账号或外部身份重复");
    const local = users.find(u => String(u.user_name).toLowerCase() === account.toLowerCase());
    if (local?.user_id === 1 || local?.del_flag === "2" || (local && local.user_name !== account)) return issue("账号受保护、已删除或大小写冲突");
    if (!row.active) return issue("请到离职交接指定承接人，避免遗留客户和待办");
    const binding = local && identities.find(b => b.user_id === local.user_id);
    if ((binding?.disabled || local?.status === "1") && !row.reactivate) return issue("已停用，确认复职后方可启用");
    if (subject && (!configured(deps) || data.issuer !== deps.config.OIDC_ISSUER)) return issue("身份源未配置或签发方不一致");
    if (!local && !subject) return issue("新成员需要已配置的企业身份，请填写 subject");
    const externalId = subject ? subjectKey(data.issuer, subject) : null;
    if (binding?.subject_key && externalId !== binding.subject_key) return issue("外部身份与现有绑定不符");
    if (externalId && identities.some(b => b.subject_key === externalId && b.user_id !== local?.user_id)) return issue("外部身份已绑定其他成员");
    if (local && externalId && !binding?.subject_key && !row.bind) return issue("绑定现有账号需明确设置 bind 为 true，绑定后停用密码登录");
    if (new Set(row.roles).size !== row.roles.length || row.roles.some(key => !roles.has(key))) return issue("角色重复、不可用或未找到");
    const route = row.department.map((_, i) => row.department.slice(0, i + 1).join("/"));
    if (!paths.has(route[0]!) || route.some(p => paths.get(p)?.active === false)) return issue("需指定唯一有效的根部门且上级不能停用");
    const department = row.department.join("/");
    const creates = route.filter(path => !paths.has(path));
    const roleIds = row.roles.map(k => roles.get(k)!).sort((a, b) => a - b);
    const previous = local ? assignments.filter(link => link.user_id === local.user_id).map(link => Number(link.role_id)).sort((a, b) => a - b) : [];
    const prior = local ? [local.nick_name, [...paths].find(([, p]) => p.id === local.dept_id)?.[0],
      [...roles].filter(([, id]) => previous.includes(id)).map(([key]) => key).join("、")].join(" · ") : "";
    const action = !local ? "create" : externalId && !binding?.subject_key ? "bind" :
      local.status === "0" && !binding?.disabled && local.nick_name === row.name && paths.get(department)?.id === local.dept_id &&
        previous.join() === roleIds.join() ? "skip" : "update";
    if ((!local || local.status !== "0") && free-- <= 0) return issue("套餐剩余席位不足");
    if (action !== "skip") steps.push({ row, roleIds, userId: local?.user_id, epoch: Number(binding?.epoch || 0) });
    return { line, account, prior, action, reason: row.name, department, creates, roles: row.roles };
  });
  const fingerprint = digest([data, rows, steps, [...paths]]);
  return { rows, fingerprint, steps, paths, issuer: data.issuer };
}

export async function previewDirectory(deps: AppDependencies, input: unknown) {
  const { rows, fingerprint } = await inspect(deps, input);
  return { rows, fingerprint };
}

export async function syncDirectory(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const payload = z.strictObject({ source: schema, fingerprint: z.string().length(64) }).parse(input);
  return deps.db.transaction(async db => {
    if (db.client.config.client === "mysql2") await db("sys_user").forUpdate().select("user_id");
    const { rows, steps, fingerprint, paths, issuer } = await inspect({ ...deps, db }, payload.source);
    if (payload.fingerprint !== fingerprint) throw new AppError("组织或预览内容已发生变化，请重新检查", 409);
    const audit = { create_time: new Date(), create_by: actor.user.user_name };
    const now = Date.now();
    const generatedPassword = steps.some(s => !s.userId) ? await bcrypt.hash(randomBytes(48).toString("hex"), 10) : "";
    for (const { row, userId, roleIds, epoch } of steps) {
      let deptId = 0;
      let ancestors = "0";
      for (const [i, name] of row.department.entries()) {
        const path = row.department.slice(0, i + 1).join("/");
        if (!paths.has(path)) {
          if (ancestors.length > 50) throw new AppError("部门层级过深");
          const [id] = await db("sys_dept").insert({ ...audit, dept_name: name, parent_id: deptId, ancestors, status: "0", del_flag: "0" });
          paths.set(path, { id: Number(id), ancestors, active: true });
        }
        const next = paths.get(path)!;
        deptId = next.id;
        ancestors = next.ancestors + "," + deptId;
      }
      await assertSeat(db, deps.enterprise, "0", userId);
      const info = { nick_name: row.name, dept_id: deptId, status: "0" };
      let id = userId;
      if (id) {
        await db("sys_user").where("user_id", id).update({ ...info, update_time: new Date(), update_by: actor.user.user_name });
        await db("sys_user_role").where("user_id", id).del();
      } else {
        const [inserted] = await db("sys_user").insert({ ...audit, ...info, user_name: row.account, del_flag: "0", password: generatedPassword });
        id = Number(inserted);
      }
      await db("sys_user_role").insert(roleIds.map(role_id => ({ user_id: id, role_id })));
      if (row.subject) {
        await db("rh_identity").insert({
          user_id: id, issuer, subject: row.subject, subject_key: subjectKey(issuer, row.subject),
          epoch: epoch + 1, disabled: false, updated_at: now
        }).onConflict("user_id").merge(["epoch", "subject", "subject_key", "issuer", "disabled", "updated_at"]);
      } else if (epoch) await db("rh_identity").where("user_id", id).whereNull("subject_key").update({ disabled: false, epoch: epoch + 1, updated_at: now });
    }
    for (const item of rows) {
      const current = db("rh_sync_issue").where("account", item.account).whereNull("resolved_at");
      if (item.action !== "issue") await current.update({ resolved_at: now });
      else if (!await current.where("reason", item.reason).first()) await db("rh_sync_issue").insert({
        id: randomUUID(), account: item.account, reason: item.reason, created_at: now
      });
    }
    const issues = rows.filter(r => r.action === "issue").length;
    await recordChange(db, actor, "identity", "directory", "组织同步", "变更 " + steps.length + "，异常 " + issues);
    return { changed: steps.length, issues };
  });
}
