import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("menu and department trees", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let token: string;

  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    http = request(createApp(deps).callback());
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
  });

  afterEach(async () => closeTestDependencies(deps));
  const auth = () => ({ Authorization: `Bearer ${token}` });

  it("checks registered pages and separates front-end publication targets", async () => {
    const menu = { menuName: "客户台账", parentId: 2010, orderNum: 2, path: "ledger", menuType: "C", publishTarget: "atelier" };
    const post = (component: string, overrides = {}) => http.post("/system/menu").set(auth()).send({ ...menu, component, ...overrides });
    expect((await post("unknown")).body.msg).toContain("未注册");
    expect((await post("business/customer/index", { path: "/inbox" })).body.msg).toContain("系统页面");
    expect((await post("business/customer/index")).body.code).toBe(200);
    expect((await post("legacy", { path: "legacy", menuName: "旧台账", publishTarget: "official" })).body.code).toBe(200);
    const atelier = (await http.get("/getRouters?client=atelier").set(auth())).text;
    const official = (await http.get("/getRouters").set(auth())).text;
    expect(atelier).toContain("客户台账");
    expect(atelier).not.toContain("旧台账");
    expect(official).toContain("旧台账");
    expect(official).not.toContain("客户台账");
  });

  it("validates menu routes and maintains tree and sort operations", async () => {
    const root = await http.post("/system/menu").set(auth()).send({
      menuName: "报表中心", parentId: 0, orderNum: 8, path: "reports", menuType: "M", icon: "chart"
    });
    expect(root.body.code).toBe(200);
    const rootId = Number((await deps.db("sys_menu").where({ path: "reports" }).first()).menu_id);

    const child = await http.post("/system/menu").set(auth()).send({
      menuName: "销售报表", parentId: rootId, orderNum: 1, path: "sales", component: "report/sales/index",
      routeName: "SalesReport", menuType: "C", perms: "report:sales:list", icon: "table"
    });
    expect(child.body.code).toBe(200);
    const childId = Number((await deps.db("sys_menu").where({ route_name: "SalesReport" }).first()).menu_id);

    const tree = await http.get("/system/menu/treeselect").set(auth());
    const reports = findNode(tree.body.data, rootId);
    expect(reports).toMatchObject({ label: "报表中心", children: [expect.objectContaining({ id: childId, label: "销售报表" })] });

    const invalidExternal = await http.post("/system/menu").set(auth()).send({
      menuName: "错误外链", parentId: 0, orderNum: 9, path: "not-a-url", menuType: "M", isFrame: 0
    });
    expect(invalidExternal.body.msg).toContain("地址必须以http(s)://开头");

    const sorted = await http.put("/system/menu/updateSort").set(auth()).send({ menuIds: `${rootId},${childId}`, orderNums: "2,3" });
    expect(sorted.body.code).toBe(200);
    expect(Number((await deps.db("sys_menu").where({ menu_id: childId }).first()).order_num)).toBe(3);

    const parentBlocked = await http.delete(`/system/menu/${rootId}`).set(auth());
    expect(parentBlocked.body.msg).toContain("存在子菜单");
    await deps.db("sys_role_menu").insert({ role_id: 2, menu_id: childId });
    const assignedBlocked = await http.delete(`/system/menu/${childId}`).set(auth());
    expect(assignedBlocked.body.msg).toContain("菜单已分配");
    await deps.db("sys_role_menu").where({ menu_id: childId }).delete();
    expect((await http.delete(`/system/menu/${childId}`).set(auth())).body.code).toBe(200);
    expect((await http.delete(`/system/menu/${rootId}`).set(auth())).body.code).toBe(200);
  });

  it("rewrites descendant ancestors and enforces department lifecycle constraints", async () => {
    await http.post("/system/dept").set(auth()).send({
      parentId: 101, deptName: "数据中心", orderNum: 9, leader: "Alice", status: "0"
    });
    const parentId = Number((await deps.db("sys_dept").where({ dept_name: "数据中心" }).first()).dept_id);
    await http.post("/system/dept").set(auth()).send({
      parentId, deptName: "分析小组", orderNum: 1, status: "0"
    });
    const childId = Number((await deps.db("sys_dept").where({ dept_name: "分析小组" }).first()).dept_id);

    const moved = await http.put("/system/dept").set(auth()).send({
      deptId: parentId, parentId: 100, deptName: "数据中心", orderNum: 9, leader: "Alice", status: "0"
    });
    expect(moved.body.code).toBe(200);
    expect((await deps.db("sys_dept").where({ dept_id: parentId }).first()).ancestors).toBe("0,100");
    expect((await deps.db("sys_dept").where({ dept_id: childId }).first()).ancestors).toBe(`0,100,${parentId}`);

    const disabled = await http.put("/system/dept").set(auth()).send({
      deptId: parentId, parentId: 100, deptName: "数据中心", orderNum: 9, status: "1"
    });
    expect(disabled.body.msg).toContain("包含未停用的子部门");
    const parentBlocked = await http.delete(`/system/dept/${parentId}`).set(auth());
    expect(parentBlocked.body.msg).toContain("存在下级部门");

    const excluded = await http.get(`/system/dept/list/exclude/${parentId}`).set(auth());
    expect(excluded.body.data.map((dept: { deptId: number }) => dept.deptId)).not.toContain(childId);

    expect((await http.delete(`/system/dept/${childId}`).set(auth())).body.code).toBe(200);
    expect((await http.delete(`/system/dept/${parentId}`).set(auth())).body.code).toBe(200);
  });

  it("applies role department scope to department tree", async () => {
    const ryToken = (await http.post("/login").send({ username: "ry", password: "admin123" })).body.token;
    const response = await http.get("/system/user/deptTree").set("Authorization", `Bearer ${ryToken}`);
    expect(response.body.code).toBe(200);
    expect(response.body.data).toEqual([
      expect.objectContaining({
        id: 100,
        children: [expect.objectContaining({ id: 101, children: [expect.objectContaining({ id: 105, label: "测试部门" })] })]
      })
    ]);
  });

  it("returns no department rows for a self-only role", async () => {
    await deps.db("sys_role").where({ role_id: 2 }).update({ data_scope: "5" });
    const ryToken = (await http.post("/login").send({ username: "ry", password: "admin123" })).body.token;
    const response = await http.get("/system/dept/list").set("Authorization", `Bearer ${ryToken}`);
    expect(response.body).toMatchObject({ code: 200, data: [] });
  });

  it("re-enables ancestors and rejects creation below a disabled department", async () => {
    await deps.db("sys_dept").whereIn("dept_id", [100, 101]).update({ status: "1" });
    const enabled = await http.put("/system/dept").set(auth()).send({
      deptId: 105, parentId: 101, deptName: "测试部门", orderNum: 2, status: "0"
    });
    expect(enabled.body.code).toBe(200);
    expect((await deps.db("sys_dept").where({ dept_id: 100 }).first()).status).toBe("0");
    expect((await deps.db("sys_dept").where({ dept_id: 101 }).first()).status).toBe("0");

    await deps.db("sys_dept").where({ dept_id: 101 }).update({ status: "1" });
    const rejected = await http.post("/system/dept").set(auth()).send({
      parentId: 101, deptName: "禁用下级", orderNum: 10, status: "0"
    });
    expect(rejected.body).toMatchObject({ code: 500, msg: "部门停用，不允许新增" });
    expect(await deps.db("sys_dept").where({ dept_name: "禁用下级" }).first()).toBeUndefined();
  });

  it("matches official route uniqueness and strict role-menu selections", async () => {
    await deps.db("sys_menu").insert([
      { menu_id: 3000, menu_name: "父一", parent_id: 0, order_num: 50, path: "one", route_name: "One", menu_type: "M", is_frame: 1, is_cache: 0, visible: "0", status: "0", icon: "#" },
      { menu_id: 3001, menu_name: "父二", parent_id: 0, order_num: 51, path: "two", route_name: "Two", menu_type: "M", is_frame: 1, is_cache: 0, visible: "0", status: "0", icon: "#" },
      { menu_id: 3002, menu_name: "同路径一", parent_id: 3000, order_num: 1, path: "shared", route_name: "SharedOne", menu_type: "C", is_frame: 1, is_cache: 0, visible: "0", status: "0", icon: "#" }
    ]);
    const allowed = await http.post("/system/menu").set(auth()).send({
      menuName: "同路径二", parentId: 3001, orderNum: 1, path: "SHARED", routeName: "SharedTwo", menuType: "C"
    });
    expect(allowed.body.code).toBe(200);
    const sameParent = await http.post("/system/menu").set(auth()).send({
      menuName: "同级冲突", parentId: 3000, orderNum: 2, path: "Shared", routeName: "Other", menuType: "C"
    });
    expect(sameParent.body.msg).toContain("路由名称或地址已存在");
    const routeConflict = await http.post("/system/menu").set(auth()).send({
      menuName: "名称冲突", parentId: 3001, orderNum: 2, path: "other", routeName: "sharedone", menuType: "C"
    });
    expect(routeConflict.body.msg).toContain("路由名称或地址已存在");

    await deps.db("sys_role").where({ role_id: 2 }).update({ menu_check_strictly: 1 });
    await deps.db("sys_role_menu").where({ role_id: 2 }).delete();
    await deps.db("sys_role_menu").insert([{ role_id: 2, menu_id: 3000 }, { role_id: 2, menu_id: 3002 }]);
    const strict = await http.get("/system/menu/roleMenuTreeselect/2").set(auth());
    expect(strict.body.checkedKeys).toEqual([3002]);
    await deps.db("sys_role").where({ role_id: 2 }).update({ menu_check_strictly: 0 });
    const loose = await http.get("/system/menu/roleMenuTreeselect/2").set(auth());
    expect(loose.body.checkedKeys).toEqual([3000, 3002]);
  });
});

function findNode(nodes: Array<Record<string, unknown>>, id: number): Record<string, unknown> | undefined {
  for (const node of nodes) {
    if (Number(node.id) === id) return node;
    if (Array.isArray(node.children)) {
      const found = findNode(node.children as Array<Record<string, unknown>>, id);
      if (found) return found;
    }
  }
  return undefined;
}
