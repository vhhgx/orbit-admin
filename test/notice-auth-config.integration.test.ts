import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("notice reads and dynamic authentication configuration", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;

  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    http = request(createApp(deps).callback());
  });
  afterEach(async () => closeTestDependencies(deps));

  async function login(username = "admin", password = "admin123"): Promise<string> {
    const response = await http.post("/login").send({ username, password });
    expect(response.body.code).toBe(200);
    return response.body.token as string;
  }

  it("paginates published personal notices without the announcement management role", async () => {
    await deps.db("sys_role_menu").where({ role_id: 2 }).whereNotIn("menu_id", [2010, 2011]).del();
    const username = (await deps.db("sys_user").where({ user_id: 2 }).first()).user_name;
    const auth = { Authorization: `Bearer ${await login(username)}` };
    await deps.db("sys_notice").insert(Array.from({ length: 5 }, (_, i) => ({
      notice_title: "测试" + i, notice_type: "1", status: i === 4 ? "1" : "0"
    })));
    const hidden = (await deps.db("sys_notice").where("status", "1").first()).notice_id;
    expect((await http.get("/system/notice/list").set(auth)).body.code).toBe(403);
    expect((await http.get("/system/notice/" + hidden).set(auth)).body.data).toBeUndefined();
    const top = (await http.get("/system/notice/listTop").set(auth)).body;
    expect(top.data).toHaveLength(5);
    expect(top.unreadCount).toBe(7);
    const ids = [...top.data.map((n: { noticeId: number }) => n.noticeId), hidden].join(",");
    await Promise.all([1, 2].map(() => http.post("/system/notice/markReadAll").set(auth).send({ ids })));
    expect(await deps.db("sys_notice_read").where({ user_id: 2 })).toHaveLength(5);
    expect((await http.get("/system/notice/inbox?pageNum=2&pageSize=5").set(auth)).body).toMatchObject({
      total: 7, unreadCount: 2, rows: [{ isRead: false }, { isRead: false }]
    });
    expect((await http.get("/system/notice/inbox?unread=true").set(auth)).body.total).toBe(2);
    expect((await http.get("/system/notice/listTop").set({ Authorization: `Bearer ${await login()}` })).body.unreadCount).toBe(7);
  });

  it("tracks unread notices idempotently and removes read records with notices", async () => {
    const token = await login();
    const auth = { Authorization: `Bearer ${token}` };
    const top = await http.get("/system/notice/listTop").set(auth);
    expect(top.body).toMatchObject({ code: 200, unreadCount: 3 });
    expect(top.body.data.every((notice: { isRead: boolean }) => !notice.isRead)).toBe(true);

    await http.post("/system/notice/markRead").set(auth).type("form").send({ noticeId: 1 });
    await http.post("/system/notice/markRead").set(auth).type("form").send({ noticeId: 1 });
    expect(await deps.db("sys_notice_read").where({ user_id: 1, notice_id: 1 })).toHaveLength(1);
    expect((await http.get("/system/notice/listTop").set(auth)).body.unreadCount).toBe(2);

    const readers = await http.get("/system/notice/readUsers/list?noticeId=1").set(auth);
    expect(readers.body).toMatchObject({ code: 200, total: 1 });
    expect(readers.body.rows[0].userName).toBe("admin");

    await http.delete("/system/notice/1").set(auth);
    expect(await deps.db("sys_notice_read").where({ notice_id: 1 })).toHaveLength(0);
  });

  it("supports notice CRUD and explicit batch-read semantics", async () => {
    const token = await login();
    const auth = { Authorization: `Bearer ${token}` };
    await http.post("/system/notice").set(auth).send({
      noticeTitle: "上线通知", noticeType: "1", noticeContent: "<p>Tonight</p>", status: "0"
    });
    const notice = await deps.db("sys_notice").where({ notice_title: "上线通知" }).first();
    const list = await http.get("/system/notice/list?noticeTitle=上线").set(auth);
    expect(list.body).toMatchObject({ code: 200, total: 1 });
    await http.post("/system/notice/markReadAll").set(auth).type("form").send({ ids: "" });
    expect(await deps.db("sys_notice_read").where({ user_id: 1 })).toHaveLength(0);
    await http.post("/system/notice/markReadAll").set(auth).type("form").send({ ids: `1,${notice.notice_id}` });
    expect(await deps.db("sys_notice_read").where({ user_id: 1 })).toHaveLength(2);
    await http.put("/system/notice").set(auth).send({
      noticeId: Number(notice.notice_id), noticeTitle: "上线公告", noticeType: "2", noticeContent: "updated", status: "1"
    });
    expect((await deps.db("sys_notice").where({ notice_id: notice.notice_id }).first()).notice_title).toBe("上线公告");
  });

  it("returns the official compact top payload and visible read users", async () => {
    const token = await login();
    const auth = { Authorization: `Bearer ${token}` };
    await http.post("/system/notice/markRead").set(auth).type("form").send({ noticeId: 1 });
    const top = await http.get("/system/notice/listTop").set(auth);
    expect(top.body.data[0]).toHaveProperty("noticeContent", null);
    expect(top.body.data[0]).not.toHaveProperty("readId");

    const readers = await http.get("/system/notice/readUsers/list?noticeId=1").set(auth);
    expect(readers.body.rows[0]).toMatchObject({ userName: "admin", deptName: "研发部门" });
    const reader = { Authorization: "Bearer " + await login("ry") };
    await http.post("/system/notice/markRead").set(reader).type("form").send({ noticeId: 1 });
    expect((await http.get("/system/notice/readUsers/list?noticeId=1").set(auth)).body.total).toBe(2);
    await deps.db("sys_user").where({ user_id: 2 }).update({ del_flag: "2" });
    const visible = (await http.get("/system/notice/readUsers/list?noticeId=1").set(auth)).body;
    expect(visible.total).toBe(1);
    expect(visible.rows[0].userName).toBe("admin");
    expect((await http.get("/system/notice/inbox").set(reader)).body.code).toBe(401);
  });

  it("rejects markup in notice titles while retaining rich notice content", async () => {
    const auth = { Authorization: `Bearer ${await login()}` };
    const invalid = await http.post("/system/notice").set(auth).send({
      noticeTitle: "<b>标题</b>", noticeType: "1", noticeContent: "<p>允许的正文</p>", status: "0"
    });
    expect(invalid.body).toMatchObject({ code: 500, msg: "公告标题不能包含脚本字符" });
  });

  it("applies database configuration to captcha, registration, and login blacklist immediately", async () => {
    const token = await login();
    const auth = { Authorization: `Bearer ${token}` };
    await http.put("/system/config").set(auth).send({
      configId: 4, configName: "账号自助-验证码开关", configKey: "sys.account.captchaEnabled", configValue: "false", configType: "Y"
    });
    expect((await http.get("/captchaImage")).body).toMatchObject({ code: 200, captchaEnabled: false });

    await http.put("/system/config").set(auth).send({
      configId: 5, configName: "账号自助-是否开启用户注册功能", configKey: "sys.account.registerUser", configValue: "true", configType: "Y"
    });
    await http.put("/system/config").set(auth).send({
      configId: 9, configName: "用户管理-密码字符范围", configKey: "sys.account.chrtype", configValue: "1", configType: "Y"
    });
    const registered = await http.post("/register").send({ username: "newuser", password: "newuser123" });
    expect(registered.body).toMatchObject({ code: 200, msg: "操作成功" });
    const newUser = await deps.db("sys_user").where({ user_name: "newuser" }).first();
    expect(await deps.db("sys_user_role").where({ user_id: newUser.user_id })).toHaveLength(0);
    expect((await http.post("/register").send({ username: "u".repeat(21), password: "valid123" })).body).toMatchObject({ code: 500, msg: "账户长度必须在2到20个字符之间" });
    expect((await http.post("/register").send({ username: "validuser", password: "p".repeat(21) })).body).toMatchObject({ code: 500, msg: "密码长度必须在5到20个字符之间" });

    await http.put("/system/config").set(auth).send({
      configId: 6, configName: "用户登录-黑名单列表", configKey: "sys.login.blackIPList", configValue: "10.0.0.*;127.0.0.1-127.0.0.10", configType: "Y"
    });
    const blocked = await http.post("/login").set("X-Forwarded-For", "127.0.0.1").send({ username: "admin", password: "admin123" });
    expect(blocked.body.msg).toContain("访问IP已被列入系统黑名单");
  });
});
