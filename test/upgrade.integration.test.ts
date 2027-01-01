import { afterEach, beforeEach, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import type { AppDependencies } from "../src/types.js";
import { loadConfig } from "../src/config/env.js";
import { migrateDatabase, rollbackDatabase } from "../src/database/migrate.js";
import { createDatabase } from "../src/database/database.js";
import { seedDatabase } from "../src/database/seed.js";
import { CustomerRepository } from "../src/modules/business/customer.repository.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";

it("rejects missing, short and example JWT keys in production", () => {
  for (const secret of [undefined, "short", "abcdefghijklmnopqrstuvwxyz", "change-this-secret-before-production", " ".repeat(32)]) {
    expect(() => loadConfig({ NODE_ENV: "production", JWT_SECRET: secret })).toThrow(/JWT_SECRET/);
  }
  expect(loadConfig({ NODE_ENV: "production", JWT_SECRET: "a-long-enough-secret-only-for-the-unit-test" }).NODE_ENV).toBe("production");
});

it("seeds production with a custom administrator and no sample logins or customers", async () => {
  const db = createDatabase(loadConfig({ DB_FILENAME: ":memory:" }));
  try {
    await migrateDatabase(db);
    await expect(seedDatabase(db, { adminPassword: "" })).rejects.toThrow(/INITIAL_ADMIN_PASSWORD/);
    await seedDatabase(db, { adminPassword: "unit-only-pass" });
    const users = await db("sys_user");
    expect(users).toHaveLength(1);
    expect(await bcrypt.compare("unit-only-pass", users[0].password)).toBe(true);
    expect(await db("biz_customer")).toHaveLength(0);
    expect(users[0]).toMatchObject({ dept_id: 100, nick_name: "管理员", email: "", phonenumber: "" });
    expect(await db("sys_dept")).toMatchObject([{ dept_name: "总部", phone: "" }]);
    expect(await db("sys_post")).toHaveLength(0);
    expect(await db("sys_menu").whereIn("menu_name", ["若依官网", "业务示例", "客户管理"])).toHaveLength(0);
    expect((await db("sys_config").where({ config_key: "sys.user.initPassword" }).first()).config_value).not.toBe("123456");
    await seedDatabase(db);
    expect(await db("sys_dept")).toHaveLength(1);
    expect(await db("sys_role_menu").where({ role_id: 2 })).toHaveLength(0);
  } finally { await db.destroy(); }
});

describe("non-destructive upgrades", () => {
  let deps: AppDependencies;
  beforeEach(async () => { deps = await createTestDependencies(); });
  afterEach(async () => closeTestDependencies(deps));

  it("keeps user, menu and department revocations across repeated setup", async () => {
    const tables = ["sys_user_role", "sys_role_menu", "sys_role_dept"];
    for (const name of tables) await deps.db(name).where({ role_id: 2 }).delete();
    for (let i = 0; i < 2; i++) {
      await migrateDatabase(deps.db);
      await seedDatabase(deps.db);
      for (const name of tables) expect(await deps.db(name).where({ role_id: 2 })).toHaveLength(0);
    }
  });

  it("repairs a partial Quartz schema without replacing calendars; rejects missing columns", async () => {
    const db = deps.db;
    const id = "003_quartz_schema";
    await db("QRTZ_CALENDARS").insert({ sched_name: "test", calendar_name: "saved", calendar: Buffer.from("data") });
    await db("app_migrations").where({ id }).delete();
    await db.schema.dropTable("QRTZ_SIMPROP_TRIGGERS");
    await migrateDatabase(db);
    expect(await db.schema.hasTable("QRTZ_SIMPROP_TRIGGERS")).toBe(true);
    expect(await db("QRTZ_CALENDARS").first()).toMatchObject({ calendar_name: "saved" });
    await db("app_migrations").where({ id }).delete();
    await db.schema.alterTable("QRTZ_CALENDARS", (t) => t.renameColumn("calendar", "legacy"));
    await expect(migrateDatabase(db)).rejects.toThrow(/QRTZ_CALENDARS.*calendar/);
    expect(await db("QRTZ_CALENDARS")).toHaveLength(1);
    expect(await db("app_migrations").where({ id })).toHaveLength(0);
  });

  it("repairs early upload installations that only created the session table", async () => {
    const db = deps.db;
    await db("app_migrations").where({ id: "009_file_upload_chunks" }).delete();
    await db.schema.dropTable("sys_file_upload_chunk");
    await migrateDatabase(db);
    await migrateDatabase(db);
    expect(await db.schema.hasColumn("sys_file_upload_chunk", "storage_path")).toBe(true);
  });

  it("only rolls back the latest index and refuses to merge duplicate historical customers", async () => {
    const db = deps.db;
    await expect(rollbackDatabase(db)).rejects.toThrow(/单步回滚/);
    // Reproduce the ledger of a 0.1 installation at migration 010.
    await db("app_migrations").where("id", ">=", "011").delete();
    await rollbackDatabase(db);
    await expect(rollbackDatabase(db)).rejects.toThrow(/单步回滚/);
    await db("biz_customer").where({ customer_id: 2 }).update({ customer_name: "星海科技" });
    await expect(migrateDatabase(db)).rejects.toThrow(/同名有效客户/);
    expect(await db("biz_customer")).toHaveLength(2);
    await db("biz_customer").where({ customer_id: 2 }).update({ del_flag: "2" });
    await migrateDatabase(db);
    expect(await db("sys_user")).toHaveLength(2);
  });

  it("enforces customer names during concurrent writes, renames and repeated soft deletes", async () => {
    const repo = new CustomerRepository(deps.db);
    const scope = { all: true, self: false, departmentIds: [] };
    const create = () => repo.create({ deptId: 103, customerName: "名称测试", status: "0" }, "admin", 1);
    const results = await Promise.allSettled([create(), create()]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    await expect(repo.update({ customerId: 1, customerName: "名称测试" }, "admin", scope, 1)).rejects.toThrow(/已存在/);
    for (let i = 0; i < 2; i++) {
      const row = await deps.db("biz_customer").where({ customer_name: "名称测试", del_flag: "0" }).first();
      await repo.remove([row.customer_id], "admin", scope, 1);
      await create();
    }
    expect(await deps.db("biz_customer").where({ customer_name: "名称测试", del_flag: "0" })).toHaveLength(1);
  });
});
