import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("screen unlock and datasource monitoring", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let druid: ReturnType<typeof request.agent>;
  let token: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });
  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    const callback = createApp(deps).callback();
    http = request(callback);
    druid = request.agent(callback);
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
  });
  afterEach(async () => closeTestDependencies(deps));

  it("verifies the current password for screen unlock", async () => {
    expect((await http.post("/unlockscreen").send({ password: "admin123" })).body).toEqual({ code: 401, msg: "用户未登录" });
    expect((await http.post("/unlockscreen").set(auth()).send({})).body).toEqual({ code: 500, msg: "密码不能为空" });
    expect((await http.post("/unlockscreen").set(auth()).send({ password: "wrong" })).body.msg).toContain("密码错误");
    expect((await http.post("/unlockscreen").set(auth()).send({ password: "admin123" })).body).toMatchObject({ code: 200, msg: "解锁成功" });
    expect((await http.get("/")).text).toContain("v3.9.2");
  });

  it("uses an independent Druid session and servlet-compatible statistics APIs", async () => {
    await http.get("/system/user/list").set(auth());
    await http.get("/system/role/list").set(auth());
    const redirected = await http.get("/druid/index.html").set(auth());
    expect(redirected.status).toBe(302);
    expect(redirected.headers.location).toBe("/druid/login.html");
    expect((await druid.get("/druid/login.html")).text).toContain("loginUsername");
    expect((await druid.post("/druid/submitLogin").type("form").send({ loginUsername: "ruoyi", loginPassword: "wrong" })).text).toBe("error");
    const loggedIn = await druid.post("/druid/submitLogin").type("form").send({ loginUsername: "ruoyi", loginPassword: "123456" });
    expect(loggedIn.text).toBe("success");

    const basic = await druid.get("/druid/basic.json");
    expect(basic.body).toMatchObject({ ResultCode: 1, Content: { Version: "1.2.28", JavaVMName: "Node.js", ResetEnable: true } });
    const datasource = await druid.get("/druid/datasource.json");
    expect(datasource.body.Content[0]).toMatchObject({ Identity: 1, DriverClassName: "better-sqlite3", ActiveCount: expect.any(Number) });
    expect(datasource.body.Content[0]).toMatchObject({
      TransactionHistogram: expect.any(Array), ConnectionHoldTimeHistogram: expect.any(Array), RemoveAbandoned: false
    });
    expect((await druid.get("/druid/datasource-1.json")).body.Content).toMatchObject({ Identity: 1, TestWhileIdle: true });
    expect((await druid.get("/druid/datasource-999.json")).body).toEqual({ ResultCode: -1, Content: null });
    expect((await druid.get("/druid/connectionInfo-1.json")).body.Content).toEqual(expect.any(Array));
    expect((await druid.get("/druid/activeConnectionStackTrace-1.json")).body).toEqual({
      ResultCode: -1, Content: "require set removeAbandoned=true"
    });
    const sql = await druid.get("/druid/sql.json");
    expect(sql.body.ResultCode).toBe(1);
    expect(sql.body.Content.some((item: { SQL: string }) => item.SQL.toLowerCase().includes("select"))).toBe(true);
    const sqlDetail = await druid.get(`/druid/sql-${sql.body.Content[0].ID}.json`);
    expect(sqlDetail.body.Content).toMatchObject({
      formattedSql: expect.any(String), parsedTable: expect.any(String), DbType: "better-sqlite3", Histogram: expect.any(Array)
    });
    expect((await druid.get("/druid/index.html")).text).toContain("SQL statistics");
    const web = await druid.get("/druid/weburi.json");
    expect(web.body.Content).toEqual(expect.arrayContaining([expect.objectContaining({ URI: "/system/user/list", RequestCount: expect.any(Number) })]));
    expect((await druid.get("/druid/weburi-/system/user/list.json")).body.Content).toMatchObject({
      URI: "/system/user/list", Histogram: expect.any(Array), JdbcExecutePeak: 0
    });
    expect((await druid.get("/druid/webapp.json")).body.Content[0]).toMatchObject({ ContextPath: "/", SessionCount: 0 });

    expect((await druid.get("/druid/websession.json")).body).toEqual({ ResultCode: 1, Content: null });
    expect((await druid.get("/druid/websession-missing.json")).body).toEqual({ ResultCode: 1, Content: null });
    expect((await druid.get("/druid/spring.json")).body).toEqual({ ResultCode: 1, Content: null });
    expect((await druid.get("/druid/spring-detail.json").query({ class: "x", method: "y" })).body).toEqual({ ResultCode: 1, Content: null });
    const wall = await druid.get("/druid/wall.json");
    expect(wall.body.Content).toMatchObject({
      checkCount: expect.any(Number), hardCheckCount: expect.any(Number), whiteList: expect.any(Array), blackList: expect.any(Array),
      functions: expect.arrayContaining([expect.objectContaining({ name: 'COUNT', invokeCount: expect.any(Number) })])
    });
    expect(wall.body.Content.tables).toEqual(expect.arrayContaining([expect.objectContaining({ name: "sys_user", selectCount: expect.any(Number) })]));
    expect((await druid.get("/druid/wall-1.json")).body.Content.tables).toEqual(expect.any(Array));
    expect((await druid.get("/druid/wall-999.json")).body).toEqual({ ResultCode: 1, Content: {} });

    deps.config.DRUID_RESET_ENABLED = false;
    expect((await druid.post("/druid/reset-all.json")).body.ResultCode).toBe(1);
    expect((await druid.get("/druid/sql.json")).body.Content).toBeNull();
  });

  it("exports audit logs", async () => {

    for (const endpoint of ["/monitor/operlog/export", "/monitor/logininfor/export"]) {
      const exported = await http.post(endpoint).set(auth()).buffer(true).parse(binaryParser);
      expect(exported.headers["content-type"]).toContain("application/vnd.openxmlformats");
      expect((exported.body as Buffer).subarray(0, 2).toString()).toBe("PK");
    }
  });
});

function binaryParser(response: import("superagent").Response, callback: (error: Error | null, body?: Buffer) => void): void {
  const chunks: Buffer[] = [];
  response.on("data", (chunk: Buffer) => chunks.push(chunk));
  response.on("end", () => callback(null, Buffer.concat(chunks)));
  response.on("error", callback);
}
