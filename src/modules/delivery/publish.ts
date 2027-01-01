import type { Knex } from "knex";
import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError } from "../../shared/errors.js";
import { CacheKeys } from "../../shared/constants.js";
import { findModule } from "../atelier/modules.js";
import { readSetting, recordChange, writeSetting } from "../atelier/shared.js";
import { bundleSchema, digest, entryId, indexBundle, snapshot, type Entry, type Bundle, type Snapshot } from "./bundle.js";
import { buildPlan } from "./plan.js";

const rollbackKey = "delivery.latest";
interface Undo { before: Bundle; after: string; at: number; created: string[] }
const readUndo = (db: Knex) => readSetting<Undo | null>(db, rollbackKey, null);
type Context = { db: Knex; actor: LoginUser; state: Snapshot };

async function write({ db, actor, state }: Context, item: Entry) {
  const key = entryId(item);
  const current = state.ids.get(key);
  const now = new Date();
  async function save(table: string, pk: string, fields: Record<string, unknown>) {
    if (current !== undefined) {
      await db(table).where(pk, current).update({ ...fields, update_by: actor.user.user_name, update_time: now });
      return current;
    }
    const [id] = await db(table).insert({ ...fields, create_by: actor.user.user_name, create_time: now });
    state.ids.set(key, Number(id));
    return Number(id);
  }
  switch (item.kind) {
    case "brand":
      await writeSetting(db, "brand", item.value, state.brandRevision);
      break;
    case "module":
      await db("rh_module").insert({
        module_key: item.code, enabled: item.enabled, version: item.version,
        updated_at: now, updated_by: actor.user.user_name
      }).onConflict("module_key").merge();
      break;
    case "parameter":
      await save("sys_config", "config_id", {
        config_key: item.code, config_value: item.value,
        ...(!current ? { config_name: item.code, config_type: "Y" } : {})
      });
      break;
    case "menu": {
      const parent = item.parent ? state.ids.get("menu:" + item.parent) : 0;
      if (parent === undefined) throw new AppError("上级菜单未匹配");
      await save("sys_menu", "menu_id", {
        parent_id: parent, path: item.path, menu_type: item.type, component: item.component || null, perms: item.permission,
        status: item.status, visible: item.visible, order_num: item.sort, menu_name: item.name, route_name: item.route,
        icon: item.icon, is_frame: 1, is_cache: Number(item.cache), publish_target: item.target || null
      });
      break;
    }
    case "dictionary":
      await save("sys_dict_type", "dict_id", { dict_type: item.code, dict_name: item.name, status: item.status });
      break;
    case "option":
      await save("sys_dict_data", "dict_code", {
        dict_type: item.code, dict_label: item.name, dict_value: item.value, status: item.status,
        dict_sort: item.sort, list_class: item.list, css_class: item.css, is_default: item.preferred ? "Y" : "N"
      });
      break;
    case "role": {
      const roleId = await save("sys_role", "role_id", {
        role_key: item.code, role_name: item.name, role_sort: item.sort, status: item.status, data_scope: item.scope,
        menu_check_strictly: item.menuStrict, dept_check_strictly: item.deptStrict
      });
      const portable = new Set([...state.ids].filter(([id]) => id.startsWith("menu:")).map(([, value]) => value));
      const grants = await db("sys_role_menu").where({ role_id: roleId }).pluck("menu_id");
      const target = new Set(item.menus.map(code => {
        const id = state.ids.get("menu:" + code);
        if (!id) throw new AppError("角色引用的菜单不存在 " + code);
        return id;
      }));
      const removed = grants.filter(id => portable.has(id) && !target.has(id));
      for (let i = 0; i < removed.length; i += 200) {
        await db("sys_role_menu").where("role_id", roleId).whereIn("menu_id", removed.slice(i, i + 200)).del();
      }
      const added = [...target].filter(id => !grants.includes(id)).map(id => ({ role_id: roleId, menu_id: id }));
      for (let i = 0; i < added.length; i += 200) await db("sys_role_menu").insert(added.slice(i, i + 200));
      break;
    }
  }
}

async function writeAll(ctx: Context, changed: Entry[]) {
  const pending = new Set(changed.filter(row => row.kind === "menu"));
  while (pending.size) {
    const prior = pending.size;
    for (const row of pending) {
      if (row.parent && !ctx.state.ids.has("menu:" + row.parent)) continue;
      await write(ctx, row);
      pending.delete(row);
    }
    if (pending.size === prior) throw new AppError("菜单引用关系错误，发布已取消");
  }
  for (const item of changed) if (item.kind !== "menu") await write(ctx, item);
}

async function lockSnapshot(db: Knex) {
  if (db.client.config.client === "mysql2") {
    for (const table of ["rh_setting", "rh_module", "sys_menu", "sys_role", "sys_role_menu", "sys_user_role", "sys_dict_type", "sys_dict_data", "sys_config"]) {
      await db(table).forUpdate().select(db.raw("1"));
    }
  }
  return snapshot(db);
}

async function refresh(deps: AppDependencies, bundle: Bundle) {
  const keys = bundle.entries.flatMap(row => row.kind === "parameter" ? [CacheKeys.config(row.code)] :
    row.kind === "dictionary" || row.kind === "option" ? [CacheKeys.dict(row.code)] : []);
  try {
    if (keys.length) await deps.cache.delete(...new Set(keys));
    return "";
  } catch {
    return "配置已保存，缓存清理失败，请从字典和参数页面刷新缓存";
  }
}
export async function exportSettings(deps: AppDependencies) {
  const { bundle, skipped } = await snapshot(deps.db);
  const undo = (await readUndo(deps.db)).value;
  return { bundle, skipped, rollback: undo ? { at: undo.at, available: digest(bundle) === undo.after } : null };
}

export async function previewSettings(deps: AppDependencies, input: unknown) {
  return buildPlan(deps, await snapshot(deps.db), bundleSchema.parse(input));
}

export async function publishSettings(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const { bundle, fingerprint } = z.strictObject({ bundle: bundleSchema, fingerprint: z.string().length(64) }).parse(input);
  const check = async (db: Knex, state: Snapshot) => {
    const plan = await buildPlan({ ...deps, db }, state, bundle);
    if (plan.stats.conflict || plan.fingerprint !== fingerprint) throw new AppError("存在配置冲突或预览已过期，请重新比对", 409);
    return plan;
  };
  const plan = await check(deps.db, await snapshot(deps.db));
  // Portable DDL is resumable. Only activation and business settings are committed together.
  for (const row of plan.rows) if (row.after.kind === "module" && row.status !== "skip") {
    await findModule(row.after.code).install?.(deps.db);
  }
  const changed = await deps.db.transaction(async db => {
    const state = await lockSnapshot(db);
    const { rows } = await check(db, state);
    const changes = rows.filter(row => row.status !== "skip");
    if (!changes.length) return 0;
    await writeAll({ db, actor, state }, changes.map(row => row.after));
    const next = await snapshot(db);
    if (bundle.entries.some(row => digest(next.index.get(entryId(row)) ?? null) !== digest(row))) {
      throw new AppError("配置回读不一致，已取消发布", 409);
    }
    const undo: Undo = {
      at: Date.now(), before: state.bundle, after: digest(next.bundle), created: changes.filter(c => c.status === "create").map(c => c.key)
    };
    await writeSetting(db, rollbackKey, undo, (await readUndo(db)).revision);
    await recordChange(db, actor, "delivery", "settings", "发布配置", "共 " + changes.length + " 项");
    return changes.length;
  });
  return { changed, warning: await refresh(deps, bundle) };
}
export async function undoSettings(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const { at } = z.strictObject({ at: z.number().int().positive() }).parse(input);
  const beforeUndo = await deps.db.transaction(async db => {
    const state = await lockSnapshot(db);
    const { value, revision } = await readUndo(db);
    if (!value || value.at !== at || value.after !== digest(state.bundle)) throw new AppError("当前配置已变更，请勿覆盖后续修改", 409);
    const previous = indexBundle(value.before);
    for (const current of state.bundle.entries) {
      if (current.kind !== "module" || !current.enabled) continue;
      const prior = previous.get(entryId(current));
      if (prior?.kind === "module" && prior.enabled) continue;
      const app = findModule(current.code);
      if (await app.inFlight?.(db)) throw new AppError("存在未完成事项，请先处理再撤回配置", 409);
    }
    await writeAll({ db, actor, state }, value.before.entries.filter(row =>
      digest(row) !== digest(state.index.get(entryId(row)) ?? null)));
    const added = value.created.map(key => state.index.get(key)).filter((item): item is Entry => !!item);
    for (const row of added) {
      if (row.kind !== "role") continue;
      const id = state.ids.get(entryId(row))!;
      if (await db("sys_user_role").where("role_id", id).first() || await db("sys_role_dept").where("role_id", id).first()) {
        throw new AppError("新增角色已绑定本地人员或部门，无法直接撤销", 409);
      }
      await db("sys_role_menu").where("role_id", id).del();
      await db("sys_role").where("role_id", id).del();
    }
    for (const row of added) {
      const id = state.ids.get(entryId(row))!;
      if (row.kind === "module") await db("rh_module").where("module_key", row.code).del();
      if (row.kind === "menu") {
        if (await db("sys_role_menu").where("menu_id", id).first()) throw new AppError("新增菜单仍被引用，无法撤销", 409);
        await db("sys_menu").where("menu_id", id).del();
      }
      if (row.kind === "parameter") await db("sys_config").where("config_id", id).del();
      if (row.kind === "dictionary") await db("sys_dict_type").where("dict_id", id).del();
      if (row.kind === "option") await db("sys_dict_data").where("dict_code", id).del();
    }
    if (digest((await snapshot(db)).bundle) !== digest(value.before)) throw new AppError("恢复后校验不一致，操作已回滚", 409);
    await writeSetting(db, rollbackKey, null, revision);
    await recordChange(db, actor, "delivery", "settings", "撤销配置发布");
    return state.bundle;
  });
  return { warning: await refresh(deps, beforeUndo) };
}
