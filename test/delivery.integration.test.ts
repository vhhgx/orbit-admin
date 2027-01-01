import { afterEach, beforeEach, describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { migrateDatabase, resetDatabase } from "../src/database/migrate.js";
import { seedDatabase } from "../src/database/seed.js";
import { currentActor } from "../src/modules/auth/authority.js";
import { setModule } from "../src/modules/atelier/modules.js";
import { defaultBrand } from "../src/modules/atelier/setup.js";
import { writeSetting } from "../src/modules/atelier/shared.js";
import { snapshot, type Bundle } from "../src/modules/delivery/bundle.js";
import type { AppDependencies } from "../src/types.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";

describe("configuration delivery between isolated installations", () => {
  let source: AppDependencies, target: AppDependencies, api: ReturnType<typeof request>;
  let auth: { Authorization: string };
  let bundle: Bundle;
  const base = "/atelier/settings";
  const post = async (action: string, body: object) => (await api.post(base + "/" + action).set(auth).send(body)).body;
  const preview = async () => (await post("preview", bundle)).data;
  beforeEach(async () => {
    source = await createTestDependencies();
    target = await createTestDependencies();
    const db = source.db;
    const admin = await currentActor(db, 1);
    await setModule(source, "equipment", true, admin);
    await writeSetting(db, "brand", { ...defaultBrand, name: "华东演示站" }, 0);
    await db("sys_config").where("config_key", "sys.user.initPassword").update({ config_value: "DO_NOT_EXPORT_ME" });
    await db("sys_config").where("config_key", "sys.index.skinName").update({ config_value: "skin-red" });
    await db("sys_config").insert({ config_key: "api.token", config_value: "DO_NOT_EXPORT_ME" });
    await db("sys_role").insert({ role_id: 991, role_name: "派工经理", role_key: "dispatch", role_sort: 3, data_scope: "3", status: "0" });
    const menu = await db("sys_menu").where("perms", "business:equipment:dispatch").first();
    await db("sys_role_menu").insert({ role_id: 991, menu_id: menu.menu_id });
    await db("sys_dict_type").insert({ dict_type: "unit_kind", dict_name: "计量单位" });
    await db("sys_dict_data").insert({ dict_type: "unit_kind", dict_value: "KG", dict_label: "千克" });
    await resetDatabase(target.db);
    await migrateDatabase(target.db);
    const password = "demo-first-install";
    await seedDatabase(target.db, { adminPassword: password });
    await target.db("sys_config").where("config_key", "sys.account.captchaEnabled").update({ config_value: "false" });
    api = request(createApp(target).callback());
    const { token } = (await api.post("/login").send({ username: "admin", password })).body;
    auth = { Authorization: "Bearer " + token };
    bundle = (await snapshot(db)).bundle;
  });
  afterEach(async () => { await closeTestDependencies(source); await closeTestDependencies(target); });

  it("omits private help links from configuration handover and warns without removing other branding", async () => {
    await writeSetting(source.db, "brand", { ...defaultBrand, name: "安全迁移", helpUrl: "https://example.test/doc?token=DO_NOT_EXPORT_ME" }, 1);
    const preview = await snapshot(source.db);
    expect(JSON.stringify(preview.bundle)).not.toContain("DO_NOT_EXPORT_ME");
    expect(preview.bundle.entries.find(row => row.kind === "brand")).toMatchObject({ value: { name: "安全迁移", helpUrl: "" } });
    expect(preview.skipped.join(" ")).toContain("帮助链接");
  });

  it("reconciles stable references, skips duplicates and restores the previous state", async () => {
    const db = target.db;
    const before = (await snapshot(db)).bundle;
    expect(JSON.stringify(bundle)).not.toMatch(/DO_NOT_EXPORT_ME|星海科技|13800000001|initPassword|admin123|user_id|ruoyi.vip|role_id/);
    const plan = await preview();
    expect(plan.rows.filter((row: { status: string }) => row.status === "conflict")).toEqual([]);
    expect(plan.stats.create).toBeGreaterThan(10);
    const apply = await post("apply", { bundle, fingerprint: plan.fingerprint });
    expect(apply).toMatchObject({ code: 200 });
    expect((await db("sys_user")).length).toBe(1);
    expect(await db("biz_customer")).toHaveLength(0);
    expect((await db("sys_role as r").join("sys_role_menu as rm", "rm.role_id", "r.role_id").join("sys_menu as m", "m.menu_id", "rm.menu_id")
      .where("r.role_key", "dispatch").first()).perms).toBe("business:equipment:dispatch");
    expect((await db("sys_dict_data").where("dict_type", "unit_kind").first()).dict_label).toBe("千克");
    const repeat = await preview();
    expect(repeat.stats).toMatchObject({ conflict: 0, create: 0, update: 0 });
    expect((await post("apply", { bundle, fingerprint: repeat.fingerprint })).data.changed).toBe(0);
    const rollback = (await api.get(base).set(auth)).body.data.rollback;
    expect(rollback.available).toBe(true);
    expect(await post("undo", { at: rollback.at })).toMatchObject({ code: 200 });
    expect((await snapshot(db)).bundle).toEqual(before);
    expect(await db.schema.hasTable("biz_equipment")).toBe(true);
  });

  it("blocks incompatible code, altered previews and failed writes without partial activation", async () => {
    const db = target.db;
    const initial = (await snapshot(db)).bundle;
    const app = bundle.entries.find(entry => entry.kind === "module")!;
    const version = app.version;
    app.version = "9.9.9";
    const conflict = await preview();
    expect(conflict.stats.conflict).toBeGreaterThan(0);
    expect((await post("apply", { bundle, fingerprint: conflict.fingerprint })).code).toBe(409);
    app.version = version;
    const { fingerprint } = await preview();
    const brand = bundle.entries.find(entry => entry.kind === "brand")!;
    brand.value.name = "篡改预览";
    expect((await post("apply", { bundle, fingerprint })).code).toBe(409);
    await db.raw(db.client.config.client === "mysql2"
      ? "CREATE TRIGGER fail_publish BEFORE INSERT ON sys_role FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Interruption'"
      : "CREATE TRIGGER fail_publish BEFORE INSERT ON sys_role BEGIN SELECT RAISE(ABORT, 'Interruption'); END");
    const failure = await post("apply", { bundle, fingerprint: (await preview()).fingerprint });
    expect(failure.code).not.toBe(200);
    expect((await snapshot(db)).bundle).toEqual(initial);
    expect(await db("rh_module")).toHaveLength(0);
  });
});
