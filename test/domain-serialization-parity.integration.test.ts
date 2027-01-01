import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { AppDependencies } from "../src/types.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";

describe("official domain serialization parity", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let auth: { Authorization: string };

  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    http = request(createApp(deps).callback());
    const login = await http.post("/login").send({ username: "admin", password: "admin123" });
    auth = { Authorization: `Bearer ${login.body.token as string}` };
  });

  afterEach(async () => closeTestDependencies(deps));

  it("serializes session and queried users as SysUser domains", async () => {
    const info = (await http.get("/getInfo").set(auth)).body.user;
    expect(info).not.toHaveProperty("userType");
    expect(info).toMatchObject({
      userId: 1,
      admin: true,
      params: { "@type": "java.util.HashMap" },
      roleIds: null,
      postIds: null,
      roleId: null
    });
    expect(info.dept).toMatchObject({ children: [], params: { "@type": "java.util.HashMap" } });
    expect(info.roles[0]).toMatchObject({ admin: true, flag: false, menuIds: null, deptIds: null, permissions: null });

    const listUser = (await http.get("/system/user/list?pageNum=1&pageSize=1").set(auth)).body.rows[0];
    expect(listUser).toMatchObject({ admin: true, roles: [], roleIds: null, postIds: null, roleId: null, pwdUpdateDate: null });
    expect(listUser).not.toHaveProperty("userType");
    expect(listUser.dept).toMatchObject({ children: [], ancestors: null, orderNum: null, parentId: null, status: null });

    const detail = (await http.get("/system/user/1").set(auth)).body;
    expect(detail.data.roles).toHaveLength(1);
    expect(detail.data.roles[0]).toMatchObject({ roleId: 1, admin: true, flag: false, menuIds: null, deptIds: null });
    expect(detail.posts[0]).toMatchObject({ postId: 1, flag: false });
    expect(detail.roles[0]).toMatchObject({ roleId: 1, admin: true, flag: false, menuIds: null, deptIds: null });

    const missing = await http.get("/system/user/999999").set(auth);
    expect(missing.body).toEqual({
      code: 500,
      msg: 'Cannot invoke "com.ruoyi.common.core.domain.entity.SysUser.getRoles()" because "sysUser" is null'
    });
  });

  it("exposes Java getter defaults for system domains", async () => {
    const role = (await http.get("/system/role/1").set(auth)).body.data;
    expect(role).toMatchObject({
      admin: true,
      createBy: null,
      updateBy: null,
      flag: false,
      menuIds: null,
      deptIds: null,
      permissions: null,
      menuCheckStrictly: true,
      deptCheckStrictly: true
    });

    const dept = (await http.get("/system/dept/100").set(auth)).body.data;
    expect(dept).toMatchObject({ children: [], parentName: null, createBy: null, delFlag: null, remark: null });

    const menu = (await http.get("/system/menu/1").set(auth)).body.data;
    expect(menu).toMatchObject({ children: [], parentName: null, createBy: null, remark: null, isFrame: "1", isCache: "0" });

    const post = (await http.get("/system/post/1").set(auth)).body.data;
    expect(post).toMatchObject({ flag: false, updateBy: null, updateTime: null });

    const dict = (await http.get("/system/dict/data/1").set(auth)).body.data;
    expect(dict).toMatchObject({ default: true, isDefault: "Y", updateBy: null, updateTime: null });
    const dictList = (await http.get("/system/dict/data/list?pageNum=1&pageSize=1").set(auth)).body.rows;
    expect(dictList[0]).toMatchObject({ default: true, isDefault: "Y", updateBy: null, updateTime: null });

    const dictType = (await http.get("/system/dict/type/1").set(auth)).body.data;
    expect(dictType).toMatchObject({ dictId: 1, updateBy: null, updateTime: null });
    const cachedDict = (await http.get("/system/dict/data/type/sys_normal_disable").set(auth)).body.data[0];
    expect(cachedDict.params).toEqual({ "@type": "java.util.HashMap" });

    const allocated = (await http.get("/system/role/authUser/allocatedList?roleId=1").set(auth)).body.rows[0];
    expect(allocated).toMatchObject({
      userId: 1,
      admin: true,
      roles: [],
      roleIds: null,
      postIds: null,
      roleId: null,
      dept: expect.objectContaining({ children: [], deptId: 103 })
    });

    const menuTree = (await http.get("/system/menu/treeselect").set(auth)).body.data;
    expect(menuTree[0]).toHaveProperty("disabled", false);
    const deptTree = (await http.get("/system/user/deptTree").set(auth)).body.data;
    expect(deptTree[0]).toHaveProperty("disabled", false);

    const notice = (await http.get("/system/notice/1").set(auth)).body.data;
    expect(notice).toMatchObject({ isRead: false });

    const jobs = (await http.get("/monitor/job/list?pageNum=1&pageSize=1").set(auth)).body.rows;
    expect(jobs[0].nextValidTime).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it("serializes inherited audit fields on operation, login, and job logs", async () => {
    await deps.db("sys_oper_log").insert({ title: "兼容测试", oper_name: "admin", status: 0, oper_time: new Date() });
    await deps.db("sys_logininfor").insert({ user_name: "parity", status: "0", login_time: new Date() });
    const jobLogIds = await deps.db("sys_job_log").insert({
      job_name: "兼容测试", job_group: "DEFAULT", invoke_target: "ryTask.ryNoParams",
      status: "0", create_time: new Date()
    });

    const oper = (await http.get("/monitor/operlog/list?title=兼容测试").set(auth)).body.rows[0];
    expect(oper).toMatchObject({ createBy: null, createTime: null, updateBy: null, updateTime: null, remark: null, businessTypes: null });

    const login = (await http.get("/monitor/logininfor/list?userName=parity").set(auth)).body.rows[0];
    expect(login).toMatchObject({ createBy: null, createTime: null, updateBy: null, updateTime: null, remark: null });

    const jobLog = (await http.get(`/monitor/jobLog/${Number(jobLogIds[0])}`).set(auth)).body.data;
    expect(jobLog).toMatchObject({ createBy: null, updateBy: null, updateTime: null, remark: null });
  });
});
