import type { AppDependencies } from "../../types.js";
import { publicationIssue } from "../../shared/page-catalog.js";
import { modulePreview, modules } from "../atelier/modules.js";
import { digest, indexBundle, entryId, type Entry, type Snapshot, type Bundle } from "./bundle.js";

type Menu = Extract<Entry, { kind: "menu" }>;
type Status = "create" | "update" | "skip" | "conflict";
function menuIssue(item: Menu, all: Map<string, Entry>) {
  let node = item;
  const seen = new Set<string>();
  while (node.parent) {
    if (seen.has(node.parent) || seen.size > 18) return "菜单层级循环或过深";
    seen.add(node.parent);
    const parent = all.get("menu:" + node.parent);
    if (parent?.kind !== "menu" || parent.type === "F" || (parent.type === "C" && node.type !== "F")) return "上级菜单缺失或类型不匹配";
    node = parent;
  }
  if (item.type === "F") return !item.permission || item.code !== "F:" + item.permission || item.component ? "操作权限标识不匹配" : "";
  const parent = item.parent.slice(2);
  const path = (item.path.startsWith("/") ? item.path : parent + "/" + item.path).replace(/\/+/g, "/");
  if (!item.path || item.path === "#" || item.code !== item.type + ":" + path) return "菜单的稳定路径不匹配";
  if (all.has("menu:" + (item.type === "M" ? "C" : "M") + ":" + path)) return "目录和页面占用同一路径";
  if (item.type === "M") return item.component || item.permission ? "目录不能携带组件或权限" : "";
  return publicationIssue(item.component, path);
}

export async function buildPlan(deps: AppDependencies, current: Snapshot, bundle: Bundle) {
  const incoming = indexBundle(bundle);
  const merged = new Map([...current.index, ...incoming]);
  const aliases = new Map([...current.index.keys()].map(k => [k.toLowerCase(), k]));
  const protectedRoles = await deps.db("sys_role").where("del_flag", "!=", "0").orWhere("role_id", 1).select("role_key", "role_name");
  const counts = await deps.db("sys_user_role").groupBy("role_id").select("role_id").count("* as n");
  const rows = [];
  const stats = { create: 0, update: 0, conflict: 0, skip: 0 };
  for (const item of bundle.entries) {
    const key = entryId(item);
    const prior = current.index.get(key);
    let status: Status = prior ? digest(prior) === digest(item) ? "skip" : "update" : "create";
    const note: string[] = [];
    const issues: string[] = [];
    if (!prior && aliases.has(key.toLowerCase())) issues.push("与目标配置仅大小写不同");
    switch (item.kind) {
      case "module": {
        const app = modules.find(m => m.id === item.code);
        if (!app || app.version !== item.version) issues.push("请先安装匹配的模块版本 " + item.version);
        else {
          const state = await modulePreview(deps, app);
          if (!state.entitled) issues.push("当前企业未开通该模块");
          if (!item.enabled && (state.inFlight || state.dependents.length)) issues.push("存在未结事项或依赖应用，不能停用");
          if (item.enabled || !prior) {
            for (const conflict of state.conflicts) {
              const dict = conflict.startsWith("请先配置字典 ") && conflict.split(" ").at(-1);
              if (!dict || !bundle.entries.some(e => e.kind === "option" && e.code === dict && e.status === "0")) issues.push(conflict);
            }
          }
          if (status === "create" && app.install) note.push("首次安装将创建数据表，撤销时保留空表");
        }
        break;
      }
      case "menu": {
        const issue = menuIssue(item, merged);
        if (issue) issues.push(issue);
        if (prior?.kind === "menu" && (prior.component !== item.component || prior.permission !== item.permission)) issues.push("目标路径已指向不同组件或权限");
        if (item.type === "C") {
          const app = modules.find(mod => mod.component === item.component);
          if (app && !merged.has("module:" + app.id)) issues.push("缺少对应应用 " + app.title);
        }
        break;
      }
      case "option": if (!merged.has("dictionary:" + item.code)) issues.push("缺少字典类型"); break;
      case "role": {
        if (item.menus.some(code => !merged.has("menu:" + code))) issues.push("授权中存在未知菜单");
        if (new Set(item.menus).size !== item.menus.length) issues.push("存在重复授权项");
        if (protectedRoles.some(role => role.role_key === item.code || role.role_name === item.name) ||
          [...merged.values()].some(v => v.kind === "role" && v.code !== item.code && v.name === item.name)) issues.push("角色名称或标识已被保留");
        const count = Number(counts.find(row => Number(row.role_id) === current.ids.get(key))?.n || 0);
        if (item.scope === "2") note.push("自定义部门范围仅使用本地绑定，新角色需分配部门");
        if (count && status === "update") note.push("将影响本地 " + count + " 名成员");
        break;
      }
    }
    if (issues.length) status = "conflict";
    stats[status]++;
    const fields = status === "update" && prior ? Object.keys(item).filter(field =>
      JSON.stringify(Reflect.get(prior, field)) !== JSON.stringify(Reflect.get(item, field))) : [];
    rows.push({ key, kind: item.kind, status, fields, detail: [...issues, ...note].join("，"),
      before: prior ?? null, after: item });
  }
  const fingerprint = digest([current.bundle, bundle, rows.map(row => [row.status, row.detail])]);
  return { fingerprint, stats, rows };
}
