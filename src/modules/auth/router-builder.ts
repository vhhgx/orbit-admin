import type { Knex } from "knex";

export interface MenuRow {
  menu_id: number;
  publish_target?: string | null;
  menu_name: string;
  parent_id: number;
  order_num: number;
  path: string;
  component: string | null;
  query: string | null;
  route_name: string;
  is_frame: number;
  is_cache: number;
  menu_type: string;
  visible: string;
  status: string;
  perms: string | null;
  icon: string;
}

export interface RouterVo {
  name: string;
  path: string;
  hidden: boolean;
  redirect?: string;
  component: string;
  query?: string;
  alwaysShow?: boolean;
  meta: { title: string; icon: string; noCache: boolean; link: string | null };
  children?: RouterVo[];
}

export async function getUserMenus(db: Knex, userId: number, roleIds?: number[]): Promise<MenuRow[]> {
  const base = db<MenuRow>("sys_menu as m")
    .select("m.*")
    .where("m.status", "0")
    .whereIn("m.menu_type", ["M", "C"])
    .orderBy([{ column: "m.parent_id", order: "asc" }, { column: "m.order_num", order: "asc" }]);

  if (userId === 1) return base;
  if (roleIds) base.whereIn("rm.role_id", roleIds);
  return base
    .join("sys_role_menu as rm", "rm.menu_id", "m.menu_id")
    .join("sys_user_role as ur", "ur.role_id", "rm.role_id")
    .join("sys_role as r", "r.role_id", "ur.role_id")
    .where("ur.user_id", userId)
    .where("r.status", "0")
    .where("r.del_flag", "0")
    .distinct("m.*");
}

export function buildRouters(menus: MenuRow[]): RouterVo[] {
  const children = new Map<number, MenuRow[]>();
  for (const menu of menus) {
    const siblings = children.get(Number(menu.parent_id)) ?? [];
    siblings.push(menu);
    children.set(Number(menu.parent_id), siblings);
  }
  return (children.get(0) ?? []).map((menu) => buildRoute(menu, children));
}

function buildRoute(menu: MenuRow, children: Map<number, MenuRow[]>): RouterVo {
  const nested = children.get(Number(menu.menu_id)) ?? [];
  const route: RouterVo = {
    name: menu.route_name || routeName(menu),
    path: routePath(menu),
    hidden: menu.visible === "1",
    component: componentName(menu),
    meta: {
      title: menu.menu_name,
      icon: menu.icon,
      noCache: Number(menu.is_cache) === 1,
      link: isExternal(menu.path) ? menu.path : null
    }
  };
  if (menu.query) route.query = menu.query;
  if (nested.length > 0) {
    route.alwaysShow = true;
    route.redirect = "noRedirect";
    route.children = nested.map((item) => buildRoute(item, children));
  }
  return route;
}

function routeName(menu: MenuRow): string {
  const source = menu.path.replace(/^\//, "").replace(/[^a-zA-Z0-9]+(.)/g, (_, value: string) => value.toUpperCase());
  return source ? source.charAt(0).toUpperCase() + source.slice(1) : `Menu${menu.menu_id}`;
}

function routePath(menu: MenuRow): string {
  if (Number(menu.parent_id) === 0 && menu.menu_type === "M" && Number(menu.is_frame) === 1) {
    return `/${menu.path.replace(/^\//, "")}`;
  }
  return menu.path;
}

function componentName(menu: MenuRow): string {
  if (menu.component) return menu.component;
  if (Number(menu.parent_id) === 0 && menu.menu_type === "M") return "Layout";
  if (menu.menu_type === "M") return "ParentView";
  return "InnerLink";
}

function isExternal(path: string): boolean {
  return /^(https?:|mailto:|tel:)/.test(path);
}
