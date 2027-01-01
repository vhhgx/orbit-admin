import { activeModules, modules } from "../atelier/modules.js";
import { menuPath, publicationIssue } from "../../shared/page-catalog.js";
import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError, ValidationError } from "../../shared/errors.js";
import { UserConstants } from "../../shared/constants.js";
import { buildTreeSelect } from "./role.service.js";
import { optionalText, requiredInteger, requiredText } from "../../shared/validation.js";
import { serializeMenu } from "../../shared/domain-serializers.js";

const menuSchema = z.object({
  publishTarget: z.enum(["official", "atelier", "shared"]).optional(),
  menuId: z.coerce.number().int().optional(),
  menuName: requiredText("菜单名称不能为空", 50, "菜单名称长度不能超过50个字符"),
  parentId: z.coerce.number().int().min(0).optional().default(0),
  orderNum: requiredInteger("显示顺序不能为空"),
  path: optionalText(200, "路由地址不能超过200个字符").default(""),
  component: z.string().max(200, "组件路径不能超过255个字符").nullable().optional(),
  query: z.string().max(255).nullable().optional(),
  routeName: z.string().max(50).optional().default(""),
  isFrame: z.coerce.string().optional().default("1"),
  isCache: z.coerce.string().optional().default("0"),
  menuType: z.string({ error: "菜单类型不能为空" }).trim().min(1, "菜单类型不能为空"),
  visible: z.coerce.string().optional().default("0"),
  status: z.coerce.string().optional().default("0"),
  perms: z.string().max(100, "权限标识长度不能超过100个字符").nullable().optional(),
  icon: z.string().max(100).optional().default("#"),
  remark: z.string().max(500).nullable().optional()
});

type MenuInput = z.infer<typeof menuSchema>;

export class MenuService {
  constructor(private readonly deps: AppDependencies) {}

  async list(actor: LoginUser, filters: { menuName?: string | undefined; status?: string | undefined }): Promise<unknown[]> {
    const query = this.deps.db("sys_menu as m").select(...MENU_COLUMNS).orderBy([{ column: "m.parent_id" }, { column: "m.order_num" }]);
    if (actor.userId !== UserConstants.ADMIN_ID) {
      query.join("sys_role_menu as rm", "rm.menu_id", "m.menu_id")
        .join("sys_user_role as ur", "ur.role_id", "rm.role_id")
        .where("ur.user_id", actor.userId)
        .distinct(...MENU_COLUMNS);
    }
    if (filters.menuName) query.where("m.menu_name", "like", `%${filters.menuName}%`);
    if (filters.status) query.where("m.status", filters.status);
    return (await query).map((row) => serializeMenu(row));
  }

  async detail(menuId: number): Promise<Record<string, unknown> | null> {
    const row = await this.deps.db("sys_menu as m").select(...MENU_COLUMNS).where({ "m.menu_id": menuId }).first();
    return row ? serializeMenu(row) : null;
  }

  async tree(actor: LoginUser, filters: { menuName?: string | undefined; status?: string | undefined }): Promise<unknown[]> {
    const rows = await this.rawList(actor, filters);
    return buildTreeSelect(rows, "menu_id", "parent_id", "menu_name");
  }

  async roleTree(roleId: number, actor: LoginUser): Promise<Record<string, unknown>> {
    const rows = await this.rawList(actor, {});
    const [role, checked] = await Promise.all([
      this.deps.db("sys_role").where({ role_id: roleId }).first("menu_check_strictly"),
      this.deps.db("sys_role_menu").where({ role_id: roleId }).pluck("menu_id")
    ]);
    let checkedKeys = checked.map(Number);
    if (role?.menu_check_strictly) {
      const assigned = new Set(checkedKeys);
      const parents = await this.deps.db("sys_menu").whereIn("menu_id", checkedKeys).pluck("parent_id");
      const assignedParents = new Set(parents.map(Number).filter((parentId) => assigned.has(parentId)));
      checkedKeys = checkedKeys.filter((menuId) => !assignedParents.has(menuId));
    }
    return { checkedKeys, menus: buildTreeSelect(rows, "menu_id", "parent_id", "menu_name") };
  }

  async create(input: unknown, actor: LoginUser): Promise<number> {
    const data = menuSchema.parse(input);
    await this.validate(data);
    const ids = await this.deps.db("sys_menu").insert(toRow(data, actor.user.user_name, true));
    return Number(ids[0]);
  }

  async update(input: unknown, actor: LoginUser): Promise<number> {
    const data = menuSchema.parse(input);
    if (data.menuId === undefined) throw new ValidationError("菜单ID不能为空");
    if (data.menuId === data.parentId) throw new AppError(`修改菜单'${data.menuName}'失败，上级菜单不能选择自己`);
    await this.validate(data, data.menuId);
    return Number(await this.deps.db("sys_menu").where({ menu_id: data.menuId }).update(toRow(data, actor.user.user_name, false)));
  }

  async updateSort(menuIds: number[], orderNums: number[]): Promise<void> {
    if (menuIds.length !== orderNums.length) throw new ValidationError("菜单与排序参数数量不一致");
    await this.deps.db.transaction(async (trx) => {
      for (let index = 0; index < menuIds.length; index += 1) {
        await trx("sys_menu").where({ menu_id: menuIds[index] }).update({ order_num: orderNums[index] });
      }
    });
  }

  async remove(menuId: number): Promise<number> {
    if (await this.deps.db("sys_menu").where({ parent_id: menuId }).first()) throw new AppError("存在子菜单,不允许删除");
    if (await this.deps.db("sys_role_menu").where({ menu_id: menuId }).first()) throw new AppError("菜单已分配,不允许删除");
    return Number(await this.deps.db("sys_menu").where({ menu_id: menuId }).delete());
  }

  private async rawList(actor: LoginUser, filters: { menuName?: string | undefined; status?: string | undefined }): Promise<Array<Record<string, unknown>>> {
    const query = this.deps.db("sys_menu as m").select("m.*").orderBy([{ column: "m.parent_id" }, { column: "m.order_num" }]);
    if (actor.userId !== UserConstants.ADMIN_ID) {
      query.join("sys_role_menu as rm", "rm.menu_id", "m.menu_id")
        .join("sys_user_role as ur", "ur.role_id", "rm.role_id")
        .where("ur.user_id", actor.userId)
        .distinct("m.*");
    }
    if (filters.menuName) query.where("m.menu_name", "like", `%${filters.menuName}%`);
    if (filters.status) query.where("m.status", filters.status);
    return query;
  }

  private async validate(data: MenuInput, ignoreId?: number): Promise<void> {
    const name = this.deps.db("sys_menu").where({ parent_id: data.parentId, menu_name: data.menuName });
    if (ignoreId) name.whereNot("menu_id", ignoreId);
    if (await name.first()) throw new AppError(`${ignoreId ? "修改" : "新增"}菜单'${data.menuName}'失败，菜单名称已存在`);
    if (data.isFrame === "0" && !/^https?:\/\//i.test(data.path)) {
      throw new AppError(`${ignoreId ? "修改" : "新增"}菜单'${data.menuName}'失败，地址必须以http(s)://开头`);
    }
    if (data.menuType !== "F" && await this.hasRouteConflict(data, ignoreId)) {
      throw new AppError(`${ignoreId ? "修改" : "新增"}菜单'${data.menuName}'失败，路由名称或地址已存在`);
    }
    const rows = await this.deps.db("sys_menu").select("menu_id as menuId", "parent_id as parentId", "menu_type as menuType", "path");
    let parentId = data.parentId;
    const seen = new Set([ignoreId]);
    while (parentId) {
      if (seen.has(parentId)) throw new AppError("上级菜单不能形成循环");
      seen.add(parentId);
      const parent = rows.find((item) => Number(item.menuId) === parentId);
      if (!parent) throw new AppError("上级菜单不存在");
      parentId = Number(parent.parentId);
    }
    if (data.menuType === "C" && data.isFrame !== "0" && data.publishTarget && data.publishTarget !== "official") {
      const mod = modules.find((item) => item.component === data.component);
      if (mod && !(await activeModules(this.deps)).includes(mod)) throw new ValidationError("请先在模块管理中启用" + mod.title);
      const path = menuPath(data, rows);
      const issue = publicationIssue(data.component ?? "", path);
      if (issue) throw new ValidationError(issue);
      if (rows.some((row) => row.menuType === "C" && Number(row.menuId) !== ignoreId && menuPath(row, rows).toLowerCase() === path.toLowerCase())) {
        throw new ValidationError("页面完整路径已被其他菜单使用");
      }
    }
  }

  private async hasRouteConflict(data: MenuInput, ignoreId?: number): Promise<boolean> {
    const path = data.path.toLowerCase();
    const routeName = (data.routeName || data.path).toLowerCase();
    const candidates = await this.deps.db("sys_menu")
      .whereIn("menu_type", ["M", "C"])
      .where((query) => {
        query.whereRaw("lower(path) in (?, ?)", [path, routeName])
          .orWhereRaw("lower(route_name) in (?, ?)", [path, routeName]);
      });
    for (const menu of candidates) {
      if (ignoreId && Number(menu.menu_id) === ignoreId) continue;
      const dbPath = String(menu.path ?? "").toLowerCase();
      const dbRouteName = String(menu.route_name || menu.path || "").toLowerCase();
      if (path === dbPath && Number(menu.parent_id) === data.parentId) return true;
      if (path === dbPath && data.parentId === UserConstants.MENU_ROOT_ID) return true;
      if (routeName === dbRouteName) return true;
    }
    return false;
  }

}

const MENU_COLUMNS = [
  "m.menu_id", "m.menu_name", "m.parent_id", "m.order_num", "m.path", "m.component", "m.query",
  "m.route_name", "m.is_frame", "m.is_cache", "m.menu_type", "m.visible", "m.status", "m.perms",
  "m.icon", "m.create_time", "m.publish_target"
];

function toRow(data: MenuInput, username: string, create: boolean): Record<string, unknown> {
  return {
    ...(data.publishTarget ? { publish_target: data.publishTarget === "shared" ? null : data.publishTarget } : {}),
    menu_name: data.menuName,
    parent_id: data.parentId,
    order_num: data.orderNum,
    path: data.path,
    component: data.component ?? null,
    query: data.query ?? null,
    route_name: data.routeName,
    is_frame: data.isFrame,
    is_cache: data.isCache,
    menu_type: data.menuType,
    visible: data.visible,
    status: data.status,
    perms: data.perms ?? null,
    icon: data.icon,
    remark: data.remark ?? "",
    ...(create ? { create_by: username, create_time: new Date() } : { update_by: username, update_time: new Date() })
  };
}
