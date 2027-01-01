import { mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import request from "supertest";
import { it, describe, expect, beforeEach, afterEach } from "vitest";
import { createRuntime } from "../src/modules/hosting/hub.js";
import { relocate } from "../src/modules/hosting/relocation.js";
import { backup } from "../src/modules/delivery/archive.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";
import type { AppDependencies } from "../src/types.js";

describe("standalone transfer into an isolated enterprise", () => {
  let folder: string, source: AppDependencies, control: AppDependencies, archive: string;
  const plan = { id: "east", name: "东区", plan: "team", modules: ["customer"], seats: 2, storageMb: 5, expiresAt: Date.now() + 86400000 };
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "rh-migration-"));
    source = await createTestDependencies({ PROFILE_PATH: join(folder, "src"), RELEASE_ROOT: join(folder, "source-archives"), CAPTCHA_ENABLED: "false" });
    control = await createTestDependencies({ PROFILE_PATH: join(folder, "ops"), RELEASE_ROOT: join(folder, "ops-archives"),
      HOSTED_ROOT: join(folder, "accounts"), HOSTED_ENABLED: "true", CAPTCHA_ENABLED: "false" });
    await source.db("biz_customer").where("customer_id", 1).update({ customer_name: "仅东区可见", owner_user_id: 2 });
    const before = await backup(source);
    archive = join(source.config.RELEASE_ROOT, before.id);
  });
  afterEach(async () => {
    await control.platform?.close();
    await closeTestDependencies(source);
    await closeTestDependencies(control);
    await rm(folder, { recursive: true, force: true });
  });

  it("checks before importing, preserves ownership and grants, and starts only with a new scoped session", async () => {
    const preview = await relocate(control.config, control.db, archive, plan);
    expect(preview).toMatchObject({ imported: false, ready: true, seats: 2, enabled: ["customer"] });
    expect(await control.db("rh_tenant")).toHaveLength(0);
    expect(await readdir(control.config.HOSTED_ROOT)).toEqual([]);
    await expect(relocate(control.config, control.db, archive, { ...plan, seats: 3 }, preview.fingerprint)).rejects.toThrow("变更");
    const result = await relocate(control.config, control.db, archive, plan, preview.fingerprint);
    expect(result.imported).toBe(true);
    await expect(relocate(control.config, control.db, archive, plan, preview.fingerprint)).rejects.toThrow("占用");
    const api = request(await createRuntime(control));
    const tenant = control.platform!.instance("east").deps;
    for (const table of ["sys_user_role", "sys_role_menu", "sys_role_dept"]) {
      expect(await tenant.db(table)).toEqual(await source.db(table));
    }
    const fields = ["customer_id", "create_by_user_id", "owner_user_id", "dept_id"];
    expect(await tenant.db("biz_customer").select(fields)).toEqual(await source.db("biz_customer").select(fields));
    const login = (url: string) => api.post(url + "/login").send({ username: "admin", password: "admin123" });
    const oldToken = (await login("")).body.token;
    const newToken = (await login("/t/east")).body.token;
    expect((await api.get("/t/east/getInfo").set("authorization", "Bearer " + oldToken)).body.code).toBe(401);
    const detail = (await api.get("/t/east/business/customer/1").set("authorization", "Bearer " + newToken)).body;
    expect(detail.data.customerName).toBe("仅东区可见");
    expect(await control.db("biz_customer").where("customer_name", "仅东区可见")).toHaveLength(0);
  });
  it("blocks plan capacity and module conflicts, and removes unpublished copies", async () => {
    const bad = { ...plan, seats: 1, modules: [] };
    const result = await relocate(control.config, control.db, archive, bad);
    expect(result.ready).toBe(false);
    expect(result.reasons).toHaveLength(2);
    await expect(relocate(control.config, control.db, archive, bad, result.fingerprint)).rejects.toThrow("席位不足");
    expect(await readdir(control.config.HOSTED_ROOT)).toEqual([]);
    expect(await control.db("rh_tenant")).toHaveLength(0);
    await expect(relocate({ ...control.config, HOSTED_ROOT: control.config.PROFILE_PATH }, control.db, archive, plan)).rejects.toThrow("独立");
  });
});
