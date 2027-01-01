import request from "supertest";
import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("RuoYi authentication contract", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;

  beforeEach(async () => {
    deps = await createTestDependencies();
    http = request(createApp(deps).callback());
  });

  afterEach(async () => {
    await closeTestDependencies(deps);
  });

  it("reports database health in AjaxResult format", async () => {
    const response = await http.get("/health").expect(200);
    expect(response.body).toMatchObject({ code: 200, msg: "操作成功", status: "UP" });
  });

  it("creates a JPEG captcha with a one-time Redis-compatible key", async () => {
    const response = await http.get("/captchaImage").expect(200);
    expect(response.body).toMatchObject({ code: 200, captchaEnabled: true });
    expect(response.body.uuid).toMatch(/^[a-f0-9]{32}$/);
    expect(Buffer.from(response.body.img, "base64").subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(await deps.cache.get(`captcha_codes:${response.body.uuid}`)).not.toBeNull();
  });

  it("authenticates admin, returns identity and dynamic routers, then invalidates logout", async () => {
    const captcha = await http.get("/captchaImage");
    const answer = await deps.cache.get(`captcha_codes:${captcha.body.uuid}`);
    const login = await http.post("/login").send({
      username: "admin",
      password: "admin123",
      code: answer,
      uuid: captcha.body.uuid
    }).expect(200);

    expect(login.body.code).toBe(200);
    expect(login.body.token).toEqual(expect.any(String));
    expect(jwt.verify(login.body.token, deps.config.JWT_SECRET)).toMatchObject({
      login_user_key: expect.any(String),
      sub: "admin"
    });
    expect(await deps.cache.keys("login_tokens:*")).toHaveLength(1);
    expect(await deps.cache.get(`captcha_codes:${captcha.body.uuid}`)).toBeNull();

    const info = await http.get("/getInfo").set("Authorization", `Bearer ${login.body.token}`).expect(200);
    expect(info.body.code).toBe(200);
    expect(info.body.roles).toEqual(["admin"]);
    expect(info.body.permissions).toEqual(["*:*:*"]);
    expect(info.body).toMatchObject({ pwdChrtype: "0", isDefaultModifyPwd: false, isPasswordExpired: false });
    expect(info.body.user).toMatchObject({ userId: 1, userName: "admin", nickName: "若依" });
    expect(info.body.user).not.toHaveProperty("password");

    const routers = await http.get("/getRouters").set("Authorization", `Bearer ${login.body.token}`).expect(200);
    expect(routers.body.code).toBe(200);
    expect(routers.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "System", path: "/system", component: "Layout" })
    ]));

    await http.post("/logout").set("Authorization", `Bearer ${login.body.token}`).expect(200);
    const expired = await http.get("/getInfo").set("Authorization", `Bearer ${login.body.token}`).expect(200);
    expect(expired.body).toMatchObject({ code: 401, msg: "登录状态已过期" });
  });

  it("rejects reused captcha and requests without authentication", async () => {
    const captcha = await http.get("/captchaImage");
    const answer = await deps.cache.get(`captcha_codes:${captcha.body.uuid}`);
    await http.post("/login").send({ username: "admin", password: "wrong", code: answer, uuid: captcha.body.uuid });
    const reused = await http.post("/login").send({ username: "admin", password: "admin123", code: answer, uuid: captcha.body.uuid });
    expect(reused.body).toMatchObject({ code: 500, msg: "验证码已失效" });
    await deps.taskQueue.drain();
    expect(await deps.db("sys_logininfor").where({ user_name: "admin", status: "1", msg: "验证码已失效" }).first()).toBeTruthy();

    const anonymous = await http.get("/getInfo").expect(200);
    expect(anonymous.body).toMatchObject({ code: 401, msg: "用户未登录" });
  });

  it("uses Chinese messages by default and negotiates English error resources", async () => {
    const chinese = await http.get("/getInfo");
    expect(chinese.body).toMatchObject({ code: 401, msg: "用户未登录" });

    const english = await http.get("/getInfo").set("Accept-Language", "en-US,en;q=0.9");
    expect(english.body).toMatchObject({ code: 401, msg: "You are not logged in" });

    const missing = await http.get("/missing/path").set("Accept-Language", "en");
    expect(missing.body).toMatchObject({ code: 404, msg: "Request path not found: GET /missing/path" });
  });

  it("locks an account after the configured number of password failures", async () => {
    deps.config.CAPTCHA_ENABLED = false;
    await deps.db("sys_config").where({ config_key: "sys.account.captchaEnabled" }).update({ config_value: "false" });
    await deps.cache.delete("sys_config:sys.account.captchaEnabled");
    for (let attempt = 1; attempt <= deps.config.PASSWORD_MAX_RETRY; attempt += 1) {
      const failed = await http.post("/login").send({ username: "admin", password: "wrong" });
      expect(failed.body).toMatchObject({ code: 500, msg: "用户不存在/密码错误" });
    }
    const locked = await http.post("/login").send({ username: "admin", password: "admin123" });
    expect(locked.body.code).toBe(500);
    expect(locked.body.msg).toContain("帐户锁定10分钟");
  });

  it("uses password update date for the initial-password reminder", async () => {
    deps.config.CAPTCHA_ENABLED = false;
    await deps.db("sys_config").where({ config_key: "sys.account.captchaEnabled" }).update({ config_value: "false" });
    await deps.db("sys_config").where({ config_key: "sys.account.initPasswordModify" }).update({ config_value: "1" });
    await deps.db("sys_config").where({ config_key: "sys.account.chrtype" }).update({ config_value: "4" });
    await deps.db("sys_user").where({ user_name: "admin" }).update({ pwd_update_date: null });
    await deps.cache.delete("sys_config:sys.account.captchaEnabled");

    const login = await http.post("/login").send({ username: "admin", password: "admin123" });
    const info = await http.get("/getInfo").set("Authorization", `Bearer ${login.body.token}`);
    expect(info.body).toMatchObject({ code: 200, pwdChrtype: "4", isDefaultModifyPwd: true });
  });

  it("rejects login credentials outside the official length bounds", async () => {
    deps.config.CAPTCHA_ENABLED = false;
    await deps.db("sys_config").where({ config_key: "sys.account.captchaEnabled" }).update({ config_value: "false" });
    await deps.cache.delete("sys_config:sys.account.captchaEnabled");

    expect((await http.post("/login").send({ username: "a", password: "admin123" })).body).toMatchObject({ code: 500, msg: "用户不存在/密码错误" });
    expect((await http.post("/login").send({ username: "admin", password: "x".repeat(21) })).body).toMatchObject({ code: 500, msg: "用户不存在/密码错误" });
  });

  it("allows login with a disabled role but excludes that role's grants", async () => {
    deps.config.CAPTCHA_ENABLED = false;
    await deps.db("sys_config").where({ config_key: "sys.account.captchaEnabled" }).update({ config_value: "false" });
    await deps.db("sys_role").where({ role_id: 2 }).update({ status: "1" });
    await deps.cache.delete("sys_config:sys.account.captchaEnabled");

    const login = await http.post("/login").send({ username: "ry", password: "admin123" });
    expect(login.body.code).toBe(200);
    const info = await http.get("/getInfo").set("Authorization", `Bearer ${login.body.token}`);
    expect(info.body).toMatchObject({ code: 200, roles: ["common"], permissions: [] });
  });
});
