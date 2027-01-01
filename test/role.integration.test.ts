import request from "supertest";
import type { Response } from "superagent";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";
import { readExcel } from "../src/shared/excel.js";

describe("system role management", () => {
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

  it("creates and updates role menu and department grants transactionally", async () => {
    const created = await http.post("/system/role").set(auth()).send({
      roleName: "审计员",
      roleKey: "auditor",
      roleSort: 3,
      status: "0",
      menuIds: [1, 100, 1000]
    });
    expect(created.body.code).toBe(200);
    const row = await deps.db("sys_role").where({ role_key: "auditor" }).first();
    const roleId = Number(row.role_id);
    expect((await deps.db("sys_role_menu").where({ role_id: roleId })).map((item) => Number(item.menu_id))).toEqual([1, 100, 1000]);

    const updated = await http.put("/system/role").set(auth()).send({
      roleId,
      roleName: "审计专员",
      roleKey: "auditor",
      roleSort: 3,
      status: "0",
      menuIds: [1, 101]
    });
    expect(updated.body.code).toBe(200);
    expect((await deps.db("sys_role_menu").where({ role_id: roleId })).map((item) => Number(item.menu_id))).toEqual([1, 101]);

    const scoped = await http.put("/system/role/dataScope").set(auth()).send({
      roleId,
      dataScope: "2",
      deptIds: [103, 105]
    });
    expect(scoped.body.code).toBe(200);
    expect((await deps.db("sys_role_dept").where({ role_id: roleId })).map((item) => Number(item.dept_id))).toEqual([103, 105]);

    const tree = await http.get(`/system/role/deptTree/${roleId}`).set(auth());
    expect(tree.body.checkedKeys).toEqual([103, 105]);
    expect(tree.body.depts[0]).toMatchObject({ id: 100, label: "若依科技" });
  });

  it("authorizes users without rewriting active sessions and protects assigned roles", async () => {
    await deps.db("sys_menu").insert({
      menu_id: 9000, menu_name: "观察权限", parent_id: 100, order_num: 99, path: "", menu_type: "F", is_frame: 1, is_cache: 0,
      visible: "0", status: "0", perms: "observer:special:view", icon: "#"
    });
    await http.post("/system/role").set(auth()).send({ roleName: "观察员", roleKey: "observer", roleSort: 4, menuIds: [100, 9000] });
    const roleId = Number((await deps.db("sys_role").where({ role_key: "observer" }).first()).role_id);
    const ryToken = (await http.post("/login").send({ username: "ry", password: "admin123" })).body.token;
    const sessions = await Promise.all((await deps.cache.keys("login_tokens:*")).map(async (key) => ({ key, value: await deps.cache.get(key) })));
    const rySessionKey = sessions.find((item) => item.value && Number(JSON.parse(item.value).userId) === 2)?.key;
    const sessionBefore = rySessionKey ? await deps.cache.get(rySessionKey) : null;

    const selected = await http.put(`/system/role/authUser/selectAll?roleId=${roleId}&userIds=2`).set(auth());
    expect(selected.body.code).toBe(200);
    expect(await deps.db("sys_user_role").where({ role_id: roleId, user_id: 2 }).first()).toBeTruthy();
    expect(rySessionKey ? await deps.cache.get(rySessionKey) : null).toBe(sessionBefore);
    const refreshed = await http.get("/getInfo").set("Authorization", `Bearer ${ryToken}`);
    expect(refreshed.body.code).toBe(200);
    expect(refreshed.body.roles).toContain("observer");
    expect(refreshed.body.permissions).not.toContain("observer:special:view");
    const relogged = (await http.post("/login").send({ username: "ry", password: "admin123" })).body.token;
    expect((await http.get("/getInfo").set("Authorization", `Bearer ${relogged}`)).body.permissions).toContain("observer:special:view");

    const allocated = await http.get(`/system/role/authUser/allocatedList?roleId=${roleId}`).set(auth());
    expect(allocated.body).toMatchObject({ code: 200, total: 1 });
    expect(allocated.body.rows[0].userName).toBe("ry");

    const blocked = await http.delete(`/system/role/${roleId}`).set(auth());
    expect(blocked.body.msg).toContain("已分配,不能删除");
    await http.put(`/system/role/authUser/cancelAll?roleId=${roleId}&userIds=2`).set(auth());
    const removed = await http.delete(`/system/role/${roleId}`).set(auth());
    expect(removed.body.code).toBe(200);
    expect((await deps.db("sys_role").where({ role_id: roleId }).first()).del_flag).toBe("2");
  });

  it("rejects duplicate and protected administrator roles", async () => {
    const duplicate = await http.post("/system/role").set(auth()).send({ roleName: "普通角色", roleKey: "another", roleSort: 5 });
    expect(duplicate.body.msg).toBe("新增角色'普通角色'失败，角色名称已存在");
    const protectedRole = await http.put("/system/role/changeStatus").set(auth()).send({ roleId: 1, status: "1" });
    expect(protectedRole.body).toMatchObject({ code: 500, msg: "不允许操作超级管理员角色" });
  });

  it("applies permission-aware department scope to role lists and exports", async () => {
    const now = new Date();
    await deps.db("sys_role").insert([
      { role_id: 3, role_name: "异地角色", role_key: "remote", role_sort: 3, data_scope: "1", status: "0", del_flag: "0", create_time: now },
      { role_id: 4, role_name: "列表全量角色", role_key: "list_all", role_sort: 4, data_scope: "1", status: "0", del_flag: "0", create_time: now }
    ]);
    await deps.db("sys_user").insert({
      user_id: 3, dept_id: 103, user_name: "remoteuser", nick_name: "Remote", password: "", status: "0", del_flag: "0", create_time: now
    });
    await deps.db("sys_user_role").insert([{ user_id: 3, role_id: 3 }, { user_id: 2, role_id: 4 }]);
    await deps.db("sys_role_menu").insert({ role_id: 4, menu_id: 101 });

    const ryToken = (await http.post("/login").send({ username: "ry", password: "admin123" })).body.token as string;
    const ryAuth = { Authorization: `Bearer ${ryToken}` };
    const listed = await http.get("/system/role/list").set(ryAuth);
    expect(listed.body.total).toBe(4);

    const exported = await http.post("/system/role/export").set(ryAuth).buffer(true).parse(binaryParser);
    const rows = await readExcel(exported.body as Buffer);
    expect(rows.map((row) => row["角色权限"]).sort()).toEqual(["common", "list_all"]);

    await deps.db("sys_role").whereIn("role_id", [2, 4]).update({ data_scope: "5" });
    const selfOnly = await http.get("/system/role/list").set(ryAuth);
    expect(selfOnly.body).toMatchObject({ code: 200, total: 0, rows: [] });
  });
});

function binaryParser(response: Response, callback: (error: Error | null, body?: Buffer) => void): void {
  const chunks: Buffer[] = [];
  response.on("data", (chunk: Buffer) => chunks.push(chunk));
  response.on("end", () => callback(null, Buffer.concat(chunks)));
  response.on("error", callback);
}
