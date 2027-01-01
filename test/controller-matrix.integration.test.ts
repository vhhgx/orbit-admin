import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("controller authorization and error matrix", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let admin: Record<string, string>;
  let unprivileged: Record<string, string>;

  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    http = request(createApp(deps).callback());
    const adminToken = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
    await deps.db("sys_role_menu").where({ role_id: 2 }).delete();
    const userToken = (await http.post("/login").send({ username: "ry", password: "admin123" })).body.token;
    admin = { Authorization: `Bearer ${adminToken}` };
    unprivileged = { Authorization: `Bearer ${userToken}` };
  });

  afterEach(async () => closeTestDependencies(deps));

  it("checks success, unauthenticated, and forbidden responses for every permission controller", async () => {
    const endpoints = [
      "/system/user/list", "/system/role/list", "/system/menu/list", "/system/dept/list", "/system/post/list",
      "/system/dict/type/list", "/system/dict/data/list", "/system/config/list", "/system/notice/list",
      "/monitor/operlog/list", "/monitor/logininfor/list", "/monitor/online/list", "/monitor/cache",
      "/monitor/server", "/monitor/job/list", "/monitor/jobLog/list", "/tool/gen/list"
    ];
    for (const endpoint of endpoints) {
      expect((await http.get(endpoint).set(admin)).body.code, endpoint).toBe(200);
      expect((await http.get(endpoint)).body.code, endpoint).toBe(401);
      expect((await http.get(endpoint).set(unprivileged)).body.code, endpoint).toBe(403);
    }
  });

  it("returns the official unsupported-request-method exception response", async () => {
    expect((await http.post("/monitor/server").set(admin)).body).toEqual({ code: 500, msg: "Request method 'POST' is not supported" });
    expect((await http.post("/monitor/server")).body.code).toBe(401);
  });

  it("checks unauthenticated and forbidden responses for permission-protected writes", async () => {
    const endpoints: Array<["post" | "put" | "delete", string]> = [
      ["post", "/system/user"], ["put", "/system/user"], ["delete", "/system/user/999999"],
      ["put", "/system/user/resetPwd"], ["put", "/system/user/changeStatus"], ["put", "/system/user/authRole"],
      ["post", "/system/role"], ["put", "/system/role"], ["delete", "/system/role/999999"],
      ["put", "/system/role/dataScope"], ["put", "/system/role/changeStatus"], ["put", "/system/role/authUser/cancel"],
      ["put", "/system/role/authUser/cancelAll"], ["put", "/system/role/authUser/selectAll"],
      ["post", "/system/menu"], ["put", "/system/menu"], ["delete", "/system/menu/999999"], ["put", "/system/menu/updateSort"],
      ["post", "/system/dept"], ["put", "/system/dept"], ["delete", "/system/dept/999999"], ["put", "/system/dept/updateSort"],
      ["post", "/system/post"], ["put", "/system/post"], ["delete", "/system/post/999999"],
      ["post", "/system/dict/type"], ["put", "/system/dict/type"], ["delete", "/system/dict/type/999999"], ["delete", "/system/dict/type/refreshCache"],
      ["post", "/system/dict/data"], ["put", "/system/dict/data"], ["delete", "/system/dict/data/999999"],
      ["post", "/system/config"], ["put", "/system/config"], ["delete", "/system/config/999999"], ["delete", "/system/config/refreshCache"],
      ["post", "/system/notice"], ["put", "/system/notice"], ["delete", "/system/notice/999999"],
      ["delete", "/monitor/operlog/999999"], ["delete", "/monitor/operlog/clean"],
      ["delete", "/monitor/logininfor/999999"], ["delete", "/monitor/logininfor/clean"],
      ["delete", "/monitor/online/missing-token"],
      ["delete", "/monitor/cache/clearCacheName/sys_config"], ["delete", "/monitor/cache/clearCacheKey/sys_config:test"], ["delete", "/monitor/cache/clearCacheAll"],
      ["post", "/monitor/job"], ["put", "/monitor/job"], ["delete", "/monitor/job/999999"], ["put", "/monitor/job/changeStatus"], ["put", "/monitor/job/run"],
      ["delete", "/monitor/jobLog/999999"], ["delete", "/monitor/jobLog/clean"],
      ["post", "/tool/gen/importTable"], ["post", "/tool/gen/createTable"], ["put", "/tool/gen"], ["delete", "/tool/gen/999999"]
    ];
    for (const [method, endpoint] of endpoints) {
      expect((await http[method](endpoint)).body.code, `${method} ${endpoint} unauthenticated`).toBe(401);
      expect((await http[method](endpoint).set(unprivileged)).body.code, `${method} ${endpoint} forbidden`).toBe(403);
    }
  });

  it("returns stable validation errors for every mutable business controller", async () => {
    const endpoints: Array<["post" | "put", string]> = [
      ["post", "/system/user"], ["post", "/system/role"], ["post", "/system/menu"], ["post", "/system/dept"],
      ["post", "/system/post"], ["post", "/system/dict/type"], ["post", "/system/dict/data"],
      ["post", "/system/config"], ["post", "/system/notice"], ["post", "/monitor/job"], ["put", "/tool/gen"]
    ];
    for (const [method, endpoint] of endpoints) {
      const response = await http[method](endpoint).set(admin).send({});
      expect(response.body.code, `${method} ${endpoint}`).toBe(500);
      expect(response.body.msg, `${method} ${endpoint}`).toEqual(expect.any(String));
      expect(response.body.msg.length, `${method} ${endpoint}`).toBeGreaterThan(0);
    }
  });

  it("checks validation errors across structured controller inputs", async () => {
    const gets = {
      "/system/user/not-a-number": "userId", "/system/role/not-a-number": "roleId", "/system/menu/not-a-number": "menuId",
      "/system/dept/not-a-number": "deptId", "/system/post/not-a-number": "postId", "/system/dict/type/not-a-number": "dictId",
      "/system/dict/data/not-a-number": "dictCode", "/system/config/not-a-number": "configId", "/system/notice/not-a-number": "noticeId",
      "/monitor/job/not-a-number": "jobId", "/monitor/jobLog/not-a-number": "jobLogId", "/tool/gen/not-a-number": "tableId"
    };
    for (const [endpoint, name] of Object.entries(gets)) {
      expect((await http.get(endpoint).set(admin)).body, endpoint).toEqual({
        code: 500,
        msg: `请求参数类型不匹配，参数[${name}]要求类型为：'java.lang.Long'，但输入值为：'not-a-number'`
      });
    }
    for (const [endpoint, name] of [["/monitor/operlog/not-a-number", "operIds"], ["/monitor/logininfor/not-a-number", "infoIds"]] as const) {
      expect((await http.delete(endpoint).set(admin)).body, endpoint).toEqual({
        code: 500,
        msg: `请求参数类型不匹配，参数[${name}]要求类型为：'[Ljava.lang.Long;'，但输入值为：'not-a-number'`
      });
    }
    expect((await http.post("/login").send({ username: "", password: "" })).body.code).toBe(500);
    expect((await http.post("/system/user/profile/avatar").set(admin)).body.code).toBe(500);
    expect((await http.get("/common/download").set(admin)).status).toBe(200);
    expect((await http.post("/test/user/save").set(admin).send({ username: "" })).body.code).toBe(500);
  });

  it("omits data for missing rows returned by plain detail selectors", async () => {
    const endpoints = [
      "/system/post/999999", "/system/menu/999999", "/system/dict/type/999999",
      "/system/dict/data/999999", "/system/config/999999", "/system/notice/999999",
      "/system/dept/999999", "/system/role/999999", "/monitor/job/999999",
      "/monitor/jobLog/999999"
    ];
    for (const endpoint of endpoints) {
      expect((await http.get(endpoint).set(admin)).body, endpoint).toEqual({ code: 200, msg: "操作成功" });
    }
  });

  it("matches Bean Validation messages without exposing validator internals", async () => {
    const missingCode = await http.post("/system/post").set(admin).send({ postCode: "", postName: "测试", postSort: 1, status: "0" });
    expect(missingCode.body).toEqual({ code: 500, msg: "岗位编码不能为空" });

    const missingSort = await http.post("/system/post").set(admin).send({ postCode: "probe", postName: "测试", status: "0" });
    expect(missingSort.body).toEqual({ code: 500, msg: "显示顺序不能为空" });

    const longName = await http.post("/system/notice").set(admin).send({ noticeTitle: "x".repeat(51), noticeType: "1", status: "0" });
    expect(longName.body).toEqual({ code: 500, msg: "公告标题不能超过50个字符" });
  });

  it("uses affected-row results for controllers backed by BaseController.toAjax", async () => {
    const endpoints = [
      ["delete", "/system/user/999999"], ["delete", "/system/role/999999"],
      ["delete", "/system/menu/999999"], ["delete", "/system/dept/999999"],
      ["delete", "/system/post/999999"], ["delete", "/system/notice/999999"],
      ["delete", "/monitor/operlog/999999"], ["delete", "/monitor/logininfor/999999"],
      ["delete", "/monitor/jobLog/999999"]
    ] as const;
    for (const [method, endpoint] of endpoints) {
      expect((await http[method](endpoint).set(admin)).body, endpoint).toEqual({ code: 500, msg: "操作失败" });
    }

    const notice = await http.put("/system/notice").set(admin).send({ noticeId: 999999, noticeTitle: "不存在", noticeType: "1", status: "0" });
    expect(notice.body).toEqual({ code: 500, msg: "操作失败" });
    const dict = await http.put("/system/dict/data").set(admin).send({ dictCode: 999999, dictSort: 1, dictLabel: "不存在", dictValue: "x", dictType: "sys_missing", isDefault: "N", status: "0" });
    expect(dict.body).toEqual({ code: 500, msg: "操作失败" });
  });

  it("checks the key business conflicts enforced by mutable controllers", async () => {
    expect((await http.delete("/system/user/1").set(admin)).body.msg).toContain("当前用户不能删除");
    expect((await http.put("/system/role/changeStatus").set(admin).send({ roleId: 1, status: "1" })).body.msg).toContain("不允许操作超级管理员角色");
    expect((await http.delete("/system/menu/1").set(admin)).body.msg).toContain("存在子菜单");
    expect((await http.delete("/system/dept/100").set(admin)).body.msg).toContain("存在下级部门");
    expect((await http.delete("/system/post/1").set(admin)).body.msg).toContain("已分配,不能删除");
    expect((await http.delete("/system/dict/type/1").set(admin)).body.msg).toContain("已分配,不能删除");
    expect((await http.delete("/system/config/1").set(admin)).body.msg).toContain("内置参数");
    expect((await http.put("/system/notice").set(admin).send({ noticeTitle: "missing", noticeType: "1", noticeContent: "", status: "0" })).body.msg).toContain("公告ID不能为空");

    const duplicateJob = await http.post("/monitor/job").set(admin).send({
      jobName: "系统默认（无参）", jobGroup: "DEFAULT", invokeTarget: "ryTask.ryNoParams", cronExpression: "0/10 * * * * ?", status: "1"
    });
    expect(duplicateJob.body.code).toBe(200);
    expect(await deps.db("sys_job").where({ job_name: "系统默认（无参）", job_group: "DEFAULT" })).toHaveLength(2);
    expect((await http.post("/tool/gen/importTable?tables=sys_post&tplWebType=element-ui").set(admin)).body.code).toBe(200);
    expect((await http.post("/tool/gen/importTable?tables=sys_post&tplWebType=element-ui").set(admin)).body.msg).toContain("已经存在");

    expect((await http.get("/system/user/profile").set(admin)).body.code).toBe(200);
    expect((await http.get("/system/user/profile")).body.code).toBe(401);
    expect((await http.get("/test/user/list").set(admin)).body.code).toBe(200);
  });
});
