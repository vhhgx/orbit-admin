import { extensionPages } from "./extension-pages.js";

// Shared by the menu editor, the Koa publication check and Vue Router.
// Values identify compiled pages. Database strings are never imported as source files.
export const pageCatalog: Record<string, string> = {
  "system/user/index": "/system/user",
  "system/role/index": "/system/role",
  "system/menu/index": "/system/menu",
  "system/dept/index": "/system/dept",
  "system/post/index": "/system/post",
  "system/dict/index": "/system/dict",
  "system/config/index": "/system/config",
  "system/notice/index": "/system/notice",
  "monitor/operlog/index": "/system/log/operlog",
  "monitor/logininfor/index": "/system/log/logininfor",
  "monitor/online/index": "/monitor/online",
  "monitor/job/index": "/monitor/job",
  "monitor/druid/index": "/monitor/druid",
  "monitor/server/index": "/monitor/server",
  "monitor/cache/index": "/monitor/cache",
  "monitor/cache/list": "/monitor/cacheList",
  "tool/build/index": "/tool/build",
  "tool/gen/index": "/tool/gen",
  "tool/swagger/index": "/tool/swagger",
  "business/customer/index": "/business/customer",
  ...Object.fromEntries(extensionPages.map(({ id }) => ["extensions/" + id + "/index", "/business/" + id]))
};

export function resolvePage(component: string): string | undefined {
  return Object.hasOwn(pageCatalog, component) ? pageCatalog[component] : undefined;
}

export function publicationIssue(component: string, path: string): string {
  const target = resolvePage(component);
  if (!target) return "组件未注册。请从已安装页面选择，或先将业务模块注册到揽星控制台";
  if (!/^\/[\w-]+(?:\/[\w-]+)*$/.test(path)) return "内部页面路径仅允许字母、数字、下划线、短横线和分隔符";
  if (path === target) return "";
  const reserved = /^\/(?:index|inbox|lock|login|sso|register|401|user|delivery|platform|extensions|workspace)(?:\/|$)|^\/(?:tool\/gen-edit|system\/(?:user-auth|role-auth|dict-data)|monitor\/job-log)\//i;
  if (reserved.test(path) || Object.values(pageCatalog).some((p) => p.toLowerCase() === path.toLowerCase())) {
    return "路径已被系统页面使用，请更换路由地址";
  }
  return "";
}

export function menuPath(node: { path?: unknown; parentId?: unknown; menuId?: unknown }, rows: Array<Record<string, unknown>>): string {
  let path = String(node.path ?? "");
  let parentId = Number(node.parentId);
  const seen = new Set([Number(node.menuId)]);
  while (parentId && !path.startsWith("/")) {
    if (seen.has(parentId)) return "";
    seen.add(parentId);
    const parent = rows.find((row) => Number(row.menuId) === parentId);
    if (!parent) return "";
    path = String(parent.path ?? "") + "/" + path;
    parentId = Number(parent.parentId);
  }
  return ("/" + path).replace(/\/+/g, "/");
}
