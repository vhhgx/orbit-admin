import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("system user management", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;

  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    http = request(createApp(deps).callback());
  });

  afterEach(async () => {
    await closeTestDependencies(deps);
  });

  async function login(username = "admin"): Promise<string> {
    const response = await http.post("/login").send({ username, password: "admin123" });
    expect(response.body.code).toBe(200);
    return response.body.token as string;
  }

  it("applies custom department data scope for a non-admin role", async () => {
    const token = await login("ry");
    const response = await http.get("/system/user/list").set("Authorization", `Bearer ${token}`).expect(200);
    expect(response.body.code).toBe(200);
    expect(response.body.total).toBe(1);
    expect(response.body.rows.map((user: { userName: string }) => user.userName)).toEqual(["ry"]);
  });

  it("performs transactional user CRUD with role and post assignments", async () => {
    const token = await login();
    const auth = { Authorization: `Bearer ${token}` };
    const created = await http.post("/system/user").set(auth).send({
      deptId: 105,
      userName: "alice",
      nickName: "Alice",
      password: "alice123",
      email: "alice@example.com",
      phonenumber: "13800000000",
      sex: "2",
      status: "0",
      roleIds: [2],
      postIds: [4],
      remark: "integration test"
    }).expect(200);
    expect(created.body.code).toBe(200);

    const row = await deps.db("sys_user").where({ user_name: "alice" }).first();
    const userId = Number(row.user_id);
    expect(row.pwd_update_date).toBeNull();
    expect(await deps.db("sys_user_role").where({ user_id: userId, role_id: 2 }).first()).toBeTruthy();
    expect(await deps.db("sys_user_post").where({ user_id: userId, post_id: 4 }).first()).toBeTruthy();

    const detail = await http.get(`/system/user/${userId}`).set(auth).expect(200);
    expect(detail.body).toMatchObject({ code: 200, roleIds: [2], postIds: [4] });
    expect(detail.body.data).toMatchObject({ userName: "alice", dept: { deptName: "测试部门" } });
    expect(detail.body.data).not.toHaveProperty("password");
    expect(detail.body.roles.map((role: { roleId: number }) => role.roleId)).not.toContain(1);

    const updated = await http.put("/system/user").set(auth).send({
      userId,
      deptId: 103,
      userName: "alice",
      nickName: "Alice Updated",
      email: "alice.updated@example.com",
      phonenumber: "13900000000",
      sex: "1",
      status: "0",
      roleIds: [2],
      postIds: [2]
    });
    expect(updated.body.code).toBe(200);

    const reset = await http.put("/system/user/resetPwd").set(auth).send({ userId, password: "newpass123" });
    expect(reset.body.code).toBe(200);
    const emptyReset = await http.put("/system/user/resetPwd").set(auth).send({ userId, password: "" });
    expect(emptyReset.body.code).toBe(200);
    const disabled = await http.put("/system/user/changeStatus").set(auth).send({ userId, status: "1" });
    expect(disabled.body.code).toBe(200);

    const removed = await http.delete(`/system/user/${userId}`).set(auth);
    expect(removed.body.code).toBe(200);
    expect((await deps.db("sys_user").where({ user_id: userId }).first()).del_flag).toBe("2");
    expect(await deps.db("sys_user_role").where({ user_id: userId }).first()).toBeUndefined();
    expect(await deps.db("sys_user_post").where({ user_id: userId }).first()).toBeUndefined();
  });

  it("enforces uniqueness, administrator protection, and permissions", async () => {
    const adminToken = await login();
    const duplicate = await http.post("/system/user").set("Authorization", `Bearer ${adminToken}`).send({
      userName: "admin",
      nickName: "duplicate",
      password: "admin123"
    });
    expect(duplicate.body.msg).toBe("新增用户'admin'失败，登录账号已存在");

    const missingAuthorization = await http.get("/system/user/authRole/999999").set("Authorization", `Bearer ${adminToken}`);
    expect(missingAuthorization.body.user).toBeNull();
    expect(missingAuthorization.body.roles.map((role: { roleId: number }) => role.roleId)).not.toContain(1);

    const removeSelf = await http.delete("/system/user/1").set("Authorization", `Bearer ${adminToken}`);
    expect(removeSelf.body).toMatchObject({ code: 500, msg: "当前用户不能删除" });

    await deps.db("sys_role_menu").where({ role_id: 2 }).delete();
    const ryToken = await login("ry");
    const forbidden = await http.get("/system/user/list").set("Authorization", `Bearer ${ryToken}`);
    expect(forbidden.body).toMatchObject({ code: 403, msg: "没有权限，请联系管理员授权" });
  });

  it("never allows the built-in administrator account to be mutated", async () => {
    const auth = { Authorization: `Bearer ${await login()}` };
    const original = await deps.db("sys_user").where({ user_id: 1 }).first();
    const edit = await http.put("/system/user").set(auth).send({
      userId: 1, deptId: 103, userName: "admin", nickName: "changed", status: "1", roleIds: [1], postIds: [1]
    });
    const reset = await http.put("/system/user/resetPwd").set(auth).send({ userId: 1, password: "changed123" });
    const disable = await http.put("/system/user/changeStatus").set(auth).send({ userId: 1, status: "1" });
    for (const response of [edit, reset, disable]) {
      expect(response.body).toMatchObject({ code: 500, msg: "不允许操作超级管理员用户" });
    }
    const current = await deps.db("sys_user").where({ user_id: 1 }).first();
    expect(current.nick_name).toBe(original.nick_name);
    expect(current.password).toBe(original.password);
    expect(current.status).toBe(original.status);
  });

  it("rejects out-of-scope departments and roles for non-admin user writes", async () => {
    const now = new Date();
    await deps.db("sys_role").insert({
      role_id: 3, role_name: "外部角色", role_key: "external", role_sort: 3, data_scope: "1",
      menu_check_strictly: 1, dept_check_strictly: 1, status: "0", del_flag: "0", create_time: now
    });
    await deps.db("sys_user").insert({
      user_id: 3, dept_id: 103, user_name: "remote", nick_name: "Remote", password: "", status: "0", del_flag: "0", create_time: now
    });
    await deps.db("sys_user_role").insert({ user_id: 3, role_id: 3 });
    const auth = { Authorization: `Bearer ${await login("ry")}` };

    const createOutside = await http.post("/system/user").set(auth).send({
      deptId: 103, userName: "outside", nickName: "Outside", password: "outside123", roleIds: [2]
    });
    expect(createOutside.body).toMatchObject({ code: 500, msg: "没有权限访问部门数据！" });

    const moveOutside = await http.put("/system/user").set(auth).send({
      userId: 2, deptId: 103, userName: "ry", nickName: "若依", status: "0", roleIds: [2], postIds: [2]
    });
    expect(moveOutside.body).toMatchObject({ code: 500, msg: "没有权限访问部门数据！" });

    const assignOutsideRole = await http.put("/system/user/authRole?userId=2&roleIds=3").set(auth);
    expect(assignOutsideRole.body).toMatchObject({ code: 500, msg: "没有权限访问角色数据！" });
    expect(await deps.db("sys_user_role").where({ user_id: 2, role_id: 2 }).first()).toBeTruthy();
  });
});
