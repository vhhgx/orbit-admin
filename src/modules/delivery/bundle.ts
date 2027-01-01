import { createHash } from "node:crypto";
import { z } from "zod";
import type { Knex } from "knex";
import { menuPath } from "../../shared/page-catalog.js";
import { ValidationError } from "../../shared/errors.js";
import { brandSchema, defaultBrand } from "../atelier/setup.js";
import { readSetting } from "../atelier/shared.js";

const state = z.enum(["0", "1"]);
const rank = z.number().int().min(-999999).max(999999);
const key = z.string().trim().min(1).max(100).regex(/^[\w.-]+$/);
const style = z.string().max(100).regex(/^[\w #.-]*$/);
const text = (n: number) => z.string().trim().min(1).max(n).refine(value => [...value].every(c => c.charCodeAt(0) >= 32));
const safeUrl = (value: string) => {
  if (!value) return true;
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return !url.username && !url.password && !url.search && !url.hash;
};
const publicBrand = brandSchema.strict().refine(brand => safeUrl(brand.helpUrl), "帮助地址不可携带身份或查询参数");
const menuKey = z.string().max(600).regex(/^(?:M|C|F):[\w:./-]+$/);
const allowedParameters = ["sys.index.skinName", "sys.index.sideTheme"] as const;
const privateName = /(?:password|passwd|secret|token|credential|private.?key|api.?key|^auth\.)/i;
const dictionary = key.refine(name => !privateName.test(name));
const entry = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("brand"), value: publicBrand }),
  z.strictObject({ kind: z.literal("module"), code: key, version: z.string().max(24).regex(/^\d+\.\d+\.\d+$/), enabled: z.boolean() }),
  z.strictObject({ kind: z.literal("parameter"), code: z.enum(allowedParameters), value: z.string().regex(/^(?:skin|theme)-[a-z-]{2,25}$/) }),
  z.strictObject({ kind: z.literal("menu"), code: menuKey, type: z.enum(["M", "C", "F"]), name: text(50),
    path: z.string().max(200).regex(/^(?:#|\/?[\w-]+(?:\/[\w-]+)*)?$/), component: z.string().max(255).regex(/^[\w/-]*$/),
    parent: menuKey.or(z.literal("")), permission: z.string().max(100).regex(/^(?:[\w-]+(?::[\w-]+)+)?$/),
    status: state, visible: state, sort: rank, target: z.enum(["official", "atelier", ""]), cache: z.boolean(),
    route: z.string().max(50).regex(/^[\w-]*$/), icon: style }),
  z.strictObject({ kind: z.literal("dictionary"), code: dictionary, name: text(100), status: state }),
  z.strictObject({ kind: z.literal("option"), code: dictionary, value: text(100), name: text(100), status: state,
    sort: rank, css: style, list: style, preferred: z.boolean() }),
  z.strictObject({ kind: z.literal("role"), code: key.refine(v => v.toLowerCase() !== "admin"), name: text(30),
    sort: rank, scope: z.enum(["1", "2", "3", "4", "5"]), status: state, menus: z.array(menuKey).max(3000),
    menuStrict: z.boolean(), deptStrict: z.boolean() })
]);
export const bundleSchema = z.strictObject({
  format: z.literal("orbit-admin-config/1"), entries: z.array(entry).max(4000)
});
export type Bundle = z.infer<typeof bundleSchema>;
export type Entry = z.infer<typeof entry>;
export function digest(data: unknown) {
  const encoded = JSON.stringify(data, (_, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return createHash("sha256").update(encoded).digest("hex");
}
export function entryId(item: Entry): string {
  return item.kind === "brand" ? "brand" : item.kind + ":" + item.code + (item.kind === "option" ? ":" + item.value : "");
}
export function indexBundle(bundle: Bundle) {
  const entries = new Map<string, Entry>();
  const seen = new Set<string>();
  for (const row of bundle.entries) {
    const id = entryId(row);
    if (seen.has(id.toLowerCase())) throw new ValidationError("配置标识重复 " + id);
    seen.add(id.toLowerCase());
    entries.set(id, row);
  }
  return entries;
}

// This is an explicit allowlist. No raw database row, user, environment,
// route query, external link, audit note or department binding travels with the bundle.
export async function snapshot(db: Knex) {
  const entries: Entry[] = [];
  const ids = new Map<string, number>();
  const skipped: string[] = [];
  function add(data: unknown, id?: number) {
    const parsed = entry.safeParse(data);
    if (!parsed.success) {
      const draft = data as { kind: string };
      skipped.push(draft.kind + " " + (id ?? "") + " 不符合迁移字段规则");
      return false;
    }
    entries.push(parsed.data);
    if (id !== undefined) ids.set(entryId(parsed.data), Number(id));
    return true;
  }
  const brand = await readSetting(db, "brand", defaultBrand);
  const value = { ...brand.value };
  if (!safeUrl(value.helpUrl)) {
    skipped.push("帮助链接含身份或查询参数，请在目标环境单独填写");
    value.helpUrl = "";
  }
  if (!add({ kind: "brand", value })) throw new ValidationError("品牌配置含不可迁移字段，请检查帮助链接和图片");
  for (const row of await db("rh_module")) add({ kind: "module", code: row.module_key, version: row.version, enabled: !!row.enabled });
  for (const row of await db("sys_config").whereIn("config_key", allowedParameters)) {
    add({ kind: "parameter", code: row.config_key, value: row.config_value }, row.config_id);
  }
  const menus = await db("sys_menu").select("*", "menu_id as menuId", "parent_id as parentId");
  const menuIds = new Map<number, string>();
  const pending = new Set(menus);
  for (let depth = 0; depth < 20 && pending.size; depth++) {
    let progress = false;
    for (const row of pending) {
      if (row.parentId && !menuIds.has(Number(row.parentId))) continue;
      pending.delete(row);
      progress = true;
      if (Number(row.is_frame) === 0 || /^https?:/i.test(row.path) || row.query) {
        skipped.push("菜单 " + row.menuId + " 含外链或环境参数");
        continue;
      }
      const code = row.menu_type + ":" + (row.menu_type === "F" ? row.perms : menuPath(row, menus));
      if (add({
        kind: "menu", type: row.menu_type, code, path: row.path || "", component: row.component || "",
        name: row.menu_name, parent: menuIds.get(Number(row.parentId)) || "", permission: row.perms || "",
        visible: row.visible, status: row.status, sort: row.order_num, cache: !!row.is_cache,
        route: row.route_name || "", target: row.publish_target || "", icon: row.icon || ""
      }, row.menuId)) menuIds.set(Number(row.menuId), code);
    }
    if (!progress) break;
  }
  if (pending.size) skipped.push("有 " + pending.size + " 个菜单缺少可迁移上级");
  const types = new Set<string>();
  for (const row of await db("sys_dict_type")) {
    if (add({ kind: "dictionary", code: row.dict_type, name: row.dict_name, status: row.status }, row.dict_id)) types.add(row.dict_type);
  }
  for (const row of await db("sys_dict_data").whereIn("dict_type", [...types])) add({
    kind: "option", code: row.dict_type, value: row.dict_value, name: row.dict_label, sort: row.dict_sort,
    preferred: row.is_default === "Y", css: row.css_class || "", list: row.list_class || "", status: row.status
  }, row.dict_code);
  const grants = await db("sys_role_menu").select("menu_id", "role_id");
  for (const row of await db("sys_role").where("del_flag", "0").whereNot("role_id", 1)) {
    const codes = grants.filter(g => g.role_id === row.role_id).map(g => menuIds.get(Number(g.menu_id))).filter(Boolean);
    add({ kind: "role", code: row.role_key, name: row.role_name, scope: row.data_scope, sort: row.role_sort,
      status: row.status, menuStrict: !!row.menu_check_strictly, deptStrict: !!row.dept_check_strictly, menus: codes.sort() }, row.role_id);
  }
  entries.sort((a, b) => entryId(a).localeCompare(entryId(b), "en"));
  const bundle: Bundle = { format: "orbit-admin-config/1", entries };
  return { bundle, index: indexBundle(bundle), ids, brandRevision: brand.revision, skipped };
}
export type Snapshot = Awaited<ReturnType<typeof snapshot>>;
