import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError } from "../../shared/errors.js";
import { DeptService } from "../system/dept.service.js";
import { RoleService } from "../system/role.service.js";
import { UserService } from "../system/user.service.js";
import { activeModules } from "./modules.js";
import { readSetting, recordChange, writeSetting } from "./shared.js";

export const brandSchema = z.object({
  name: z.string().trim().min(1).max(32),
  subtitle: z.string().trim().max(42),
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(200),
  logo: z.string().max(180000).regex(/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/).or(z.literal("")),
  color: z.string().regex(/^#[a-f0-9]{6}$/i),
  helpUrl: z.url({ protocol: /^https?$/ }).max(300).or(z.literal("")),
  locale: z.enum(["zh-CN", "en"])
});

export const defaultBrand = {
  name: "揽星控制台", subtitle: "Operations Atelier", title: "把复杂运营，\n整理成清晰秩序。",
  description: "查看待办、管理客户和团队，跟进每一项工作。",
  logo: "", color: "#b8322a", helpUrl: "", locale: "zh-CN"
};

const teamSchema = z.object({
  deptName: z.string().trim().min(1).max(30),
  roleName: z.string().trim().min(1).max(30),
  roleKey: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
  nickName: z.string().trim().min(1).max(30),
  userName: z.string().trim().min(3).max(30),
  password: z.string().min(12).max(20),
  moduleIds: z.array(z.string()).max(30)
});

export async function bootstrapTeam(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const data = teamSchema.parse(input);
  return deps.db.transaction(async (db) => {
    const tx = { ...deps, db };
    const prior = await readSetting(db, "onboarding.team", null);
    if (prior.value) throw new AppError("首次建组已完成，后续请在组织管理中维护");
    const root = await db("sys_dept").where({ parent_id: 0, del_flag: "0", status: "0" }).orderBy("dept_id").first();
    if (!root) throw new AppError("请先启用根部门");
    const active = await activeModules(tx);
    const ids = new Set<number>();
    for (const id of new Set(data.moduleIds)) {
      const mod = active.find((item) => item.id === id);
      if (!mod) throw new AppError("选择的模块尚未启用");
      const menus = await db("sys_menu").whereIn("perms", [mod.prefix + ":list", mod.prefix + ":query"]).where("status", "0");
      if (!menus.some((m) => m.menu_type === "C")) throw new AppError("缺少页面菜单，请先修复模块");
      // A query button can be returned before its page, especially in imported projects.
      // Register the permitted page and actions first. Only directories may be added as ancestors.
      for (const item of menus) ids.add(Number(item.menu_id));
      for (const item of menus) {
        let parent = Number(item.parent_id);
        while (parent && !ids.has(parent)) {
          const parentMenu = await db("sys_menu").where({ menu_id: parent, menu_type: "M", status: "0" }).first();
          if (!parentMenu) throw new AppError("菜单上级未启用，请检查菜单配置");
          ids.add(parent);
          parent = Number(parentMenu.parent_id);
        }
      }
    }
    const deptId = await new DeptService(tx).create({ parentId: root.dept_id, deptName: data.deptName, orderNum: 1, email: "" }, actor);
    const roleId = await new RoleService(tx).create({
      roleName: data.roleName, roleKey: data.roleKey, menuIds: [...ids], roleSort: 10, dataScope: "3"
    }, actor);
    const userId = await new UserService(tx).create({
      deptId, userName: data.userName, nickName: data.nickName, password: data.password, roleIds: [roleId]
    }, actor);
    const result = { deptId, roleId, userId, deptName: data.deptName, roleName: data.roleName, userName: data.userName };
    await writeSetting(db, "onboarding.team", result, 0);
    await recordChange(db, actor, "delivery", "team", "初始化团队", data.deptName);
    return result;
  });
}
