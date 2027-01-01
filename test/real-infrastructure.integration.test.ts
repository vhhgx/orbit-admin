import { join } from "node:path";
import { createDatabase } from "../src/database/database.js";
import { backup, restoreCopy } from "../src/modules/delivery/archive.js";
import { copyTables, openPortable } from "../src/modules/delivery/portable-db.js";
import { currentActor } from "../src/modules/auth/authority.js";
import { setModule } from "../src/modules/atelier/modules.js";
import { productTables } from "../src/database/product.js";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import type { AppDependencies } from "../src/types.js";
import { createApp, createDependencies } from "../src/app.js";
import { RedisCache } from "../src/cache/redis-cache.js";
import { loadConfig } from "../src/config/env.js";
import { migrateDatabase } from "../src/database/migrate.js";
import { seedDatabase } from "../src/database/seed.js";
import { Redis } from "ioredis";

const real = process.env.RUN_REAL_INFRA === "true" ? describe : describe.skip;

real("real MySQL and Redis infrastructure", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    const config = loadConfig({
      ...process.env,
      NODE_ENV: "test",
      DB_CLIENT: "mysql2",
      DB_HOST: process.env.DB_HOST ?? "127.0.0.1",
      DB_PORT: process.env.DB_PORT ?? "3307",
      DB_NAME: process.env.DB_NAME ?? "ry_vue",
      DB_USER: process.env.DB_USER ?? "ruoyi",
      DB_PASSWORD: process.env.DB_PASSWORD ?? "ruoyi",
      CACHE_DRIVER: "redis",
      REDIS_HOST: process.env.REDIS_HOST ?? "127.0.0.1",
      REDIS_PORT: process.env.REDIS_PORT ?? "6379",
      REDIS_DB: process.env.TEST_REDIS_DB ?? "15",
      JWT_SECRET: process.env.JWT_SECRET ?? "real-infrastructure-test-secret",
      SCHEDULER_STORE: "jdbc",
      LOG_LEVEL: "silent"
    });
    deps = createDependencies(config);
    await (deps.cache as RedisCache).connect();
    await migrateDatabase(deps.db);
    await seedDatabase(deps.db);
    http = request(createApp(deps).callback());
    await deps.jobScheduler?.initialize();
  }, 30_000);

  afterAll(async () => {
    if (!deps) return;
    await deps.jobScheduler?.close();
    const keys = await deps.cache.keys("*");
    if (keys.length) await deps.cache.delete(...keys);
    await deps.taskQueue.close();
    await Promise.all([deps.db.destroy(), deps.cache.close()]);
  });

  it("migrates official tables and persists JWT sessions in Redis", async () => {
    const tableRows = await deps.db("information_schema.tables").where({ table_schema: deps.config.DB_NAME, table_type: "BASE TABLE" }).select("TABLE_NAME");
    const tables = tableRows.map((row) => String(row.TABLE_NAME ?? row.table_name));
    expect(tables).toEqual(expect.arrayContaining([
      "sys_user", "sys_role", "sys_menu", "sys_job", "gen_table", "sys_data_task", "sys_data_task_item", "biz_customer", "sys_file_upload", "sys_file_upload_chunk",
      "QRTZ_JOB_DETAILS", "QRTZ_TRIGGERS", "QRTZ_CRON_TRIGGERS", "QRTZ_SCHEDULER_STATE", "QRTZ_LOCKS"
    ]));
    expect(tables.filter((name) => name !== "app_migrations")).toHaveLength(36 + productTables.length);
    expect(await deps.db("QRTZ_JOB_DETAILS")).toHaveLength(3);
    expect(await deps.db("QRTZ_CRON_TRIGGERS")).toHaveLength(3);
    expect(await deps.db("QRTZ_SCHEDULER_STATE")).toHaveLength(1);

    const captcha = await http.get("/captchaImage");
    const answer = await deps.cache.get(`captcha_codes:${captcha.body.uuid}`);
    expect(answer).toMatch(/^\d+$/);
    const login = await http.post("/login").send({ username: "admin", password: "admin123", code: answer, uuid: captcha.body.uuid });
    expect(login.body.token).toEqual(expect.any(String));
    const sessionKeys = await deps.cache.keys("login_tokens:*");
    expect(sessionKeys).toHaveLength(1);
    const rawSession = await deps.cache.get(sessionKeys[0]!);
    expect(JSON.parse(rawSession!)).toMatchObject({ userId: 1, user: { user_name: "admin" } });
    const list = await http.get("/system/user/list?pageNum=1&pageSize=10").set("Authorization", `Bearer ${login.body.token}`);
    expect(list.body).toMatchObject({ code: 200, total: expect.any(Number) });
    expect(list.body.rows[0]).toHaveProperty("userName");
    const filteredPosts = await http.get("/system/post/list?postName=董事").set("Authorization", `Bearer ${login.body.token}`);
    expect(filteredPosts.body).toMatchObject({ code: 200, total: 1, rows: [expect.objectContaining({ postName: "董事长" })] });
    const databaseTables = await http.get("/tool/gen/db/list?pageNum=1&pageSize=100").set("Authorization", `Bearer ${login.body.token}`);
    expect(databaseTables.body.rows.map((row: { tableName: string }) => row.tableName)).toContain("sys_user");
    expect(databaseTables.body.rows.every((row: { tableName: string }) => row.tableName !== "undefined")).toBe(true);

    expect(jwt.verify(login.body.token, deps.config.JWT_SECRET)).toMatchObject({ sub: "admin", login_user_key: expect.any(String) });
    const adminInfo = await http.get("/getInfo").set("Authorization", `Bearer ${login.body.token}`);
    expect(adminInfo.body).toMatchObject({ code: 200, pwdChrtype: "0", isDefaultModifyPwd: false });

    const ryCaptcha = await http.get("/captchaImage");
    const ryAnswer = await deps.cache.get(`captcha_codes:${ryCaptcha.body.uuid}`);
    const ryLogin = await http.post("/login").send({ username: "ry", password: "admin123", code: ryAnswer, uuid: ryCaptcha.body.uuid });
    const roles = await http.get("/system/role/list").set("Authorization", `Bearer ${ryLogin.body.token}`);
    expect(roles.body).toMatchObject({ code: 200, total: 1 });
    expect(roles.body.rows.map((role: { roleKey: string }) => role.roleKey)).toEqual(["common"]);
  });

  it.runIf(!!process.env.TEST_RESTORE_DB)("recovers a portable snapshot into a second isolated MySQL database", async () => {
    const { db, config } = deps;
    await setModule(deps, "equipment", true, await currentActor(db, 1));
    await db("biz_equipment").insert({ equipment_name: "企业压缩机", asset_no: "B-100", dept_id: 103, create_by_user_id: 1, status: "0" });
    const item = await backup(deps);
    const target = join(config.RELEASE_ROOT, "candidate");
    const check = await restoreCopy(config, join(config.RELEASE_ROOT, item.id), target, { upgrade: true });
    expect(check.records).toMatchObject({ customer: 2, equipment: 1 });
    const copy = openPortable(config, join(target, "workspace.sqlite"));
    const destination = createDatabase({ ...config, DB_NAME: process.env.TEST_RESTORE_DB! });
    try {
      await copyTables(copy, destination);
      expect((await destination("biz_equipment").first()).equipment_name).toBe("企业压缩机");
      expect((await destination("biz_customer").where({ customer_id: 2 }).first()).customer_name).toBe("远山制造");
      expect(new Set((await currentActor(destination, 2)).permissions)).toEqual(new Set((await currentActor(db, 2)).permissions));
      await expect(copyTables(copy, destination)).rejects.toThrow("空库");
    } finally { await Promise.all([copy.destroy(), destination.destroy()]); }
  }, 60000);

  it.runIf(!!process.env.TEST_LEGACY_DB)("preserves a previous MySQL schema in the backup then upgrades only its copy", async () => {
    const config = { ...deps.config, DB_NAME: process.env.TEST_LEGACY_DB! };
    const db = createDatabase(config);
    try {
      await migrateDatabase(db, { through: "018_directory" });
      await seedDatabase(db);
      const old = await db("biz_customer").where("customer_id", 2).first();
      for (let i = 0; i < 117; i++) {
        await db("biz_customer").insert({ ...old, customer_id: 800 + i, customer_name: "历史样本" + i, owner_user_id: 2 });
      }
      const item = await backup({ ...deps, config, db });
      expect(item.version).toBe("0.5.0");
      const target = join(config.RELEASE_ROOT, "migrated-legacy");
      const report = await restoreCopy(config, join(config.RELEASE_ROOT, item.id), target, { upgrade: true });
      expect(report.applied).toEqual(["019_subscription_billing", "020_local_support"]);
      expect(report.records.customer).toBe(119);
      const copy = openPortable(config, join(target, "workspace.sqlite"));
      try {
        const fields = ["customer_id", "customer_name", "dept_id", "owner_user_id", "create_by_user_id"];
        expect(await copy("biz_customer").select(fields).orderBy("customer_id")).toEqual(await db("biz_customer").select(fields).orderBy("customer_id"));
        expect(new Set((await currentActor(copy, 2)).permissions)).toEqual(new Set((await currentActor(db, 2)).permissions));
        expect(await db("app_migrations").orderBy("id", "desc").first("id")).toEqual({ id: "018_directory" });
      } finally { await copy.destroy(); }
    } finally { await db.destroy(); }
  }, 60000);

  it("round trips the safe FastJSON2 mode through real Redis wire values", async () => {
    const fastConfig = loadConfig({
      ...process.env,
      NODE_ENV: "test",
      DB_CLIENT: "mysql2",
      CACHE_DRIVER: "redis",
      REDIS_HOST: process.env.REDIS_HOST ?? "127.0.0.1",
      REDIS_PORT: process.env.REDIS_PORT ?? "6379",
      REDIS_DB: process.env.FASTJSON_TEST_REDIS_DB ?? "14",
      REDIS_FASTJSON2_COMPAT_ENABLED: "true",
      REDIS_SERIALIZATION_MODE: "fastjson2",
      JWT_SECRET: "fastjson-real-redis-test-secret"
    });
    const cache = new RedisCache(fastConfig);
    const raw = new Redis({ host: fastConfig.REDIS_HOST, port: fastConfig.REDIS_PORT, db: fastConfig.REDIS_DB, password: fastConfig.REDIS_PASSWORD || undefined });
    await cache.connect();
    try {
      await raw.flushdb();
      await cache.set("sys_config:probe", "false");
      await cache.set("pwd_err_cnt:probe", "3");
      expect(await raw.get("sys_config:probe")).toBe('"false"');
      expect(await raw.get("pwd_err_cnt:probe")).toBe("3");
      expect(await cache.get("sys_config:probe")).toBe("false");

      const session = {
        userId: 2, deptId: 105, token: "real-token", loginTime: 1787380000000, expireTime: 1787381800000,
        ipaddr: "127.0.0.1", loginLocation: "内网IP", browser: "Chrome", os: "Linux",
        permissions: ["system:user:list"], roles: ["common"], roleIds: [2],
        user: { user_id: 2, dept_id: 105, user_name: "ry", nick_name: "若依", user_type: "00", email: "", phonenumber: "", sex: "1", avatar: "", password: "hash", status: "0", del_flag: "0", login_ip: "", login_date: null, pwd_update_date: null, create_by: "admin", create_time: null, update_by: "", update_time: null, remark: null }
      };
      await cache.set("login_tokens:real-token", JSON.stringify(session), 60);
      const wire = await raw.get("login_tokens:real-token");
      expect(wire).toContain("com.ruoyi.common.core.domain.model.LoginUser");
      expect(wire).toContain("Set[");
      expect(wire).toContain("2L");
      expect(JSON.parse((await cache.get("login_tokens:real-token"))!)).toMatchObject({ userId: 2, roles: ["common"], roleIds: [2], user: { user_name: "ry" } });
      await raw.set("login_tokens:unsafe", '{"@type":"java.lang.Runtime"}');
      await expect(cache.get("login_tokens:unsafe")).rejects.toThrow("类型不在白名单");
    } finally {
      await raw.flushdb();
      await Promise.all([cache.close(), raw.quit()]);
    }
  });
});
