import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("audit and runtime monitoring", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let token: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    http = request(createApp(deps).callback());
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
  });
  afterEach(async () => closeTestDependencies(deps));

  it("records successful and failed operations with sensitive fields removed", async () => {
    await http.post("/system/user").set(auth()).send({ userName: "audituser", nickName: "Audit", password: "secret123", roleIds: [2] });
    await http.post("/system/user").set(auth()).send({ userName: "admin", nickName: "Duplicate", password: "secret123" });
    const list = await http.get("/monitor/operlog/list?pageNum=1&pageSize=20&title=用户管理").set(auth());
    expect(list.body.code).toBe(200);
    expect(list.body.total).toBeGreaterThanOrEqual(2);
    expect(list.body.rows.map((item: { status: number }) => Number(item.status))).toEqual(expect.arrayContaining([0, 1]));
    expect(list.body.rows.every((item: { operParam: string }) => !item.operParam.includes("secret123"))).toBe(true);
    expect(list.body.rows.some((item: { operParam: string }) => item.operParam.includes("******"))).toBe(true);
  });

  it("queries login logs and unlocks password retry counters", async () => {
    await deps.cache.set("pwd_err_cnt:ry", "5", 600);
    const unlocked = await http.get("/monitor/logininfor/unlock/ry").set(auth());
    expect(unlocked.body.code).toBe(200);
    expect(await deps.cache.get("pwd_err_cnt:ry")).toBeNull();
    await deps.taskQueue.drain();
    const logs = await http.get("/monitor/logininfor/list?userName=admin").set(auth());
    expect(logs.body.code).toBe(200);
    expect(logs.body.rows[0]).toMatchObject({ userName: "admin", status: "0", msg: "登录成功", loginLocation: "内网IP" });
  });

  it("clears login and operation logs while auditing the clean operation", async () => {
    await http.post("/system/post").set(auth()).send({ postCode: "clean_probe", postName: "清理探针", postSort: 99, status: "0" });
    await deps.taskQueue.drain();
    expect(Number((await deps.db("sys_logininfor").count<{ total: number | string }>("info_id as total").first())?.total ?? 0)).toBeGreaterThan(0);
    expect(Number((await deps.db("sys_oper_log").count<{ total: number | string }>("oper_id as total").first())?.total ?? 0)).toBeGreaterThan(0);

    expect((await http.delete("/monitor/logininfor/clean").set(auth())).body.code).toBe(200);
    expect(await deps.db("sys_logininfor")).toHaveLength(0);

    expect((await http.delete("/monitor/operlog/clean").set(auth())).body.code).toBe(200);
    await deps.taskQueue.drain();
    const operations = await deps.db("sys_oper_log");
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({ title: "操作日志", business_type: 9, status: 0 });
  });

  it("lists independent online sessions and force logs one out", async () => {
    const ryToken = (await http.post("/login").send({ username: "ry", password: "admin123" })).body.token;
    const list = await http.get("/monitor/online/list?pageNum=1&pageSize=10").set(auth());
    expect(list.body.total).toBe(2);
    const ry = list.body.rows.find((item: { userName: string }) => item.userName === "ry");
    expect(ry.tokenId).toEqual(expect.any(String));
    await http.delete(`/monitor/online/${ry.tokenId}`).set(auth());
    expect((await http.get("/getInfo").set("Authorization", `Bearer ${ryToken}`)).body.code).toBe(401);
    expect((await http.get("/getInfo").set(auth())).body.code).toBe(200);
  });

  it("inspects cache names, keys, values and server resources", async () => {
    await deps.cache.set("sys_config:test.key", "test-value");
    const cache = await http.get("/monitor/cache").set(auth());
    expect(cache.body).toMatchObject({ code: 200, data: { dbSize: expect.any(Number), info: expect.any(Object) } });
    const names = await http.get("/monitor/cache/getNames").set(auth());
    expect(names.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ cacheName: "sys_config:" })]));
    const keys = await http.get("/monitor/cache/getKeys/sys_config%3A").set(auth());
    expect(keys.body.data).toContain("sys_config:test.key");
    const value = await http.get("/monitor/cache/getValue/sys_config%3A/sys_config%3Atest.key").set(auth());
    expect(value.body.data).toMatchObject({ cacheName: "sys_config", cacheKey: "test.key", cacheValue: "test-value" });
    await http.delete("/monitor/cache/clearCacheKey/sys_config%3Atest.key").set(auth());
    expect(await deps.cache.get("sys_config:test.key")).toBeNull();

    const server = await http.get("/monitor/server").set(auth());
    expect(server.body.code).toBe(200);
    expect(server.body.data).toMatchObject({
      cpu: { cpuNum: expect.any(Number) }, mem: { total: expect.any(Number) },
      jvm: { name: "Node.js", used: expect.any(Number), usage: expect.any(Number), startTime: expect.stringMatching(/^\d{4}-\d{2}-\d{2} /), runTime: expect.stringMatching(/^\d+天\d+小时\d+分钟$/) },
      sys: { computerName: expect.any(String), userDir: process.cwd() },
      sysFiles: [expect.objectContaining({ total: expect.stringMatching(/ (GB|MB|KB|B)$/), usage: expect.any(Number) })]
    });
    expect(server.body.data).not.toHaveProperty("server");
    expect(server.body.data.cpu).not.toHaveProperty("cpuModel");
    expect(server.body.data.sys).not.toHaveProperty("userName");
  });

  it("clears every cache entry through the official monitor operation", async () => {
    deps.config.NODE_ENV = "production";
    await deps.cache.set("sys_config:keep", "value");
    const cleared = await http.delete("/monitor/cache/clearCacheAll").set(auth());
    expect(cleared.body.code).toBe(200);
    expect(await deps.cache.keys("*")).toEqual([]);
  });
});
