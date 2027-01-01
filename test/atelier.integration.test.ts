import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";

describe("atelier modules and project delivery", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let admin: { Authorization: string };
  async function login(username = "admin", password = "admin123") {
    const res = await http.post("/login").send({ username, password });
    expect(res.body.code).toBe(200);
    return { Authorization: "Bearer " + res.body.token };
  }
  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    http = request(createApp(deps).callback());
    admin = await login();
  });
  afterEach(async () => closeTestDependencies(deps));

  it("resumes branding, handles revisions and atomically provisions an initial read-only team", async () => {
    const brand = (await http.get("/atelier/brand")).body.data;
    brand.value.name = "星海集团";
    expect((await http.put("/atelier/brand").set(admin).send(brand)).body.data.value.name).toBe("星海集团");
    expect((await http.put("/atelier/brand").set(admin).send(brand)).body.code).toBe(409);
    expect((await http.get("/atelier/brand")).body.data.revision).toBe(1);
    const input = { deptName: "客户部", roleKey: "salesreader", roleName: "客户查询", nickName: "某员工",
      userName: "admin", password: "test-first-member", moduleIds: ["customer"] };
    expect((await http.post("/atelier/team").set(admin).send(input)).body.code).not.toBe(200);
    expect(await deps.db("sys_dept").where("dept_name", input.deptName)).toHaveLength(0);
    input.userName = "salesreader";
    // The seeded lookup buttons have smaller IDs than the page. A disabled parent cannot be granted.
    await deps.db("sys_menu").where("menu_id", 2010).update({ status: "1" });
    expect((await http.post("/atelier/team").set(admin).send(input)).body.msg).toContain("上级未启用");
    await deps.db("sys_menu").where("menu_id", 2010).update({ status: "0" });
    const team = (await http.post("/atelier/team").set(admin).send(input)).body;
    expect(team.code, team.msg).toBe(200);
    expect((await http.get("/atelier/team").set(admin)).text).not.toContain(input.password);
    expect((await http.post("/atelier/team").set(admin).send(input)).body.msg).toContain("首次建组已完成");
    expect(await deps.db("sys_role_menu").where("role_id", team.data.roleId).orderBy("menu_id").pluck("menu_id")).toEqual([2000, 2001, 2010, 2011]);
    const user = await login(input.userName, input.password);
    expect((await http.get("/business/customer/list").set(user)).body).toMatchObject({ code: 200, total: 0 });
    expect((await http.post("/business/customer").set(user).send({ customerName: "禁止" })).body.code).toBe(403);
  });

  it("previews role effects and explains real grant sources, revocation and availability", async () => {
    const db = deps.db;
    const user = await login("ry");
    const inspect = async () => (await http.get("/atelier/access?account=ry&permission=business:customer:export").set(admin)).body.data;
    expect((await inspect()).allowed).toBe(false);
    const menuIds = await db("sys_role_menu").where("role_id", 2).pluck("menu_id");
    const preview = await http.post("/atelier/role-preview").set(admin).send({ roleId: 2, menuIds: [...menuIds, 2005], status: "0" });
    expect(preview.body.data).toMatchObject({ added: ["business:customer:export"], affected: 1 });
    await db("sys_role_menu").insert({ role_id: 2, menu_id: 2005 });
    const result = await inspect();
    expect(result).toMatchObject({ allowed: true, sources: [{ label: "普通角色", grants: true }] });
    expect(result.departments).toContain("测试部门");
    expect(result.sources[0].paths).toEqual(["客户导出"]);
    await db("sys_menu").where({ menu_id: 2005 }).update({ menu_name: "客户export" });
    expect((await inspect()).sources[0].paths).toEqual(["客户导出"]);
    await db("sys_menu").where({ menu_id: 2005 }).update({ menu_name: "归档客户报告" });
    expect((await inspect()).sources[0].paths).toEqual(["归档客户报告"]);
    const system = (await http.get("/atelier/access?account=ry&permission=system:user:list").set(admin)).body.data;
    expect(system.pages).not.toContain("客户管理");
    expect((await http.post("/business/customer/export").set(user)).headers["content-type"]).toContain("spreadsheet");
    await db("sys_role_menu").where({ role_id: 2, menu_id: 2005 }).del();
    expect((await http.post("/business/customer/export").set(user)).body.code).toBe(403);
    expect((await http.get("/atelier/access?account=admin&permission=system:user:list").set(user)).body.code).toBe(403);
    await db("sys_user").where({ user_id: 2 }).update({ status: "1" });
    expect((await http.get("/getInfo").set(user)).body.code).toBe(401);
  });

  it("isolates named views and rejects stale tabs", async () => {
    const staff = await login("ry");
    const url = "/atelier/views/customer";
    const payload = { revision: 0, value: [{ name: "每周筛选", filters: { customerName: "星海" },
      layout: { widths: { contactName: 150 }, hidden: [], sort: "customerName", direction: "desc", size: 20, pin: "customerName", compact: true } }] };
    expect((await http.put(url).set(admin).send(payload)).body.data).toEqual({ ...payload, revision: 1 });
    expect((await http.put(url).set(admin).send(payload)).body.code).toBe(409);
    expect((await http.get(url).set(staff)).body.data).toEqual({ value: [], revision: 0 });
    expect((await http.put(url).set(staff).send({ revision: 0, value: [] })).body.code).toBe(200);
    expect((await http.get(url).set(admin)).body.data.value).toEqual(payload.value);
  });

  it("installs and pauses applications, preserving records and gating both navigation and direct API calls", async () => {
    const staff = await login("ry");
    expect((await http.get("/atelier/modules").set(staff)).body.code).toBe(403);
    const toggle = (enabled: boolean) => http.put("/atelier/modules/customer").set(admin).send({ enabled });
    expect((await toggle(false)).body.data.enabled).toBe(false);
    expect((await http.get("/getRouters?client=atelier").set(admin)).text).not.toContain("business/customer/index");
    expect((await http.get("/business/customer/list").set(admin)).body.code).toBe(403);
    expect((await http.post("/business/customer/export").set(admin)).body.code).toBe(403);
    expect((await http.get("/atelier/context").set(staff)).body.data.modules).toHaveLength(0);
    const oldCount = (await deps.db("biz_customer")).length;
    await deps.db("sys_menu").where({ component: "business/customer/index" }).del();
    expect((await toggle(true)).body.code).toBe(200);
    expect((await toggle(true)).body.code).toBe(200);
    expect((await http.get("/business/customer/list").set(admin)).body.total).toBe(oldCount);
    expect(await deps.db("sys_menu").where({ component: "business/customer/index" })).toHaveLength(1);
    expect((await http.get("/getRouters?client=atelier").set(admin)).text).toContain("business/customer/index");
  });
});
