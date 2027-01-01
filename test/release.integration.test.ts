import { mkdtemp, rm, mkdir, writeFile, readFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { create as pack } from "tar";
import { randomUUID } from "node:crypto";
import { it, describe, expect, beforeEach, afterEach } from "vitest";
import { migrateDatabase } from "../src/database/migrate.js";
import { seedDatabase } from "../src/database/seed.js";
import { currentActor } from "../src/modules/auth/authority.js";
import { defaultBrand } from "../src/modules/atelier/setup.js";
import { readSetting, writeSetting } from "../src/modules/atelier/shared.js";
import { setModule } from "../src/modules/atelier/modules.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";
import { openPortable } from "../src/modules/delivery/portable-db.js";
import { backup, listArchives, packArchive, restoreCopy, unpackArchive, verifyArchive } from "../src/modules/delivery/archive.js";
import { checks, ledger } from "../src/modules/delivery/inventory.js";
import { exists } from "../src/modules/delivery/files.js";
import type { AppDependencies } from "../src/types.js";

describe("backup, cutover and recovery", () => {
  let root: string, runtime: AppDependencies;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "rh-recovery-"));
    runtime = await createTestDependencies({ PROFILE_PATH: join(root, "root-files"), RELEASE_ROOT: join(root, "root-store") });
  });
  afterEach(async () => {
    await closeTestDependencies(runtime);
    await rm(root, { force: true, recursive: true });
  });
  async function upgrade(code: string, interrupt = false) {
    const path = (child: string) => join(root, code, child);
    const config = { ...runtime.config, DB_FILENAME: path("before.sqlite"), PROFILE_PATH: path("static"), RELEASE_ROOT: path("backups") };
    const db = openPortable(config, config.DB_FILENAME);
    const deps = { ...runtime, config, db };
    const file = "private/customer/" + code + ".txt";
    const page = "web/src/extensions/equipment/index.vue";
    const owner = "定制项目" + code;
    const fixture = "<template>" + owner + "</template>";
    await mkdir(path("code/web/src/extensions/equipment"), { recursive: true });
    await mkdir(path("static/private/customer"), { recursive: true });
    await writeFile(path("code/" + page), fixture);
    await writeFile(path("static/" + file), code);
    try {
      await migrateDatabase(db, { through: "018_directory" });
      await seedDatabase(db);
      await setModule(deps, "equipment", true, await currentActor(db, 1));
      await writeSetting(db, "brand", { ...defaultBrand, name: owner }, 0);
      await db("biz_customer").where({ customer_id: 1 }).update({ customer_name: owner });
      await db("biz_equipment").insert({ equipment_name: owner, asset_no: code, status: "0", dept_id: 103, create_by_user_id: 1 });
      await db("rh_attachment").insert({ id: randomUUID(), user_id: 1, domain: "customer", ref_id: 1, storage_key: file,
        file_name: "sample.txt", size: Buffer.byteLength(code), created_at: new Date() });
      const preview = await checks(deps);
      expect(preview.schema.pending).toContain("019_subscription_billing");
      const item = await backup(deps, path("code"));
      expect(item.version).toBe("0.5.0");
      expect(item.attachments).toBe(1);
      const source = path("backups/" + item.id);
      const target = path("candidate");
      if (interrupt) {
        await expect(restoreCopy(config, source, target, { upgrade: true, afterMigration: async folder => {
          await writeFile(join(folder, "files", file), "corrupt");
          throw new Error("升级中断");
        } })).rejects.toThrow("升级中断");
        expect(await exists(target)).toBe(false);
        const report = await restoreCopy(config, source, path("recovery"));
        expect(report.pending).toContain("019_subscription_billing");
        expect(await readFile(path("recovery/files/" + file), "utf8")).toBe(code);
        expect(await readFile(path("recovery/project/" + page), "utf8")).toBe(fixture);
        expect(report.permissions).toEqual(item.grants);
        await expect(restoreCopy(config, source, path("recovery"))).rejects.toThrow("独立目录");
      }
      const report = await restoreCopy(config, source, target, { upgrade: true, projectRoot: path("code") });
      expect(report).toMatchObject({ verified: true, pending: [], customChanges: [], attachments: 1, records: { customer: 2, equipment: 1 } });
      expect(report.applied).toContain("019_subscription_billing");
      expect((await ledger(db)).pending).toContain("019_subscription_billing");
      const restored = openPortable(config, path("candidate/workspace.sqlite"));
      try {
        expect((await readSetting(restored, "brand", defaultBrand)).value.name).toBe(owner);
        expect((await restored("biz_customer").where("customer_id", 1).first()).customer_name).toBe(owner);
        expect((await restored("biz_equipment").first()).equipment_name).toBe(owner);
        expect((await currentActor(restored, 2)).permissions).toEqual((await currentActor(db, 2)).permissions);
      } finally { await restored.destroy(); }
      expect(await readFile(path("candidate/files/" + file), "utf8")).toBe(code);
      expect(await readFile(path("candidate/project/" + page), "utf8")).toBe(fixture);
      return source;
    } finally { await db.destroy(); }
  }
  it.each([
    ["010_active_customer_name", "0.1.0", 10], ["011_menu_publish_target", "0.2.0", 9],
    ["014_enterprises", "0.3.0", 6], ["017_business_work", "0.4.0", 3], ["018_directory", "0.5.0", 2]
  ] as const)("upgrades from %s without modifying grant, creator or department assignments", async (through, version, steps) => {
    const config = { ...runtime.config, DB_FILENAME: join(root, "from.sqlite") };
    const db = openPortable(config, config.DB_FILENAME);
    try {
      await migrateDatabase(db, { through });
      await seedDatabase(db, { adminPassword: "fixture-operator" });
      const dept = await db("sys_dept").first();
      const admin = await db("sys_user").first();
      await db("sys_user").insert({ ...admin, user_id: 203, user_name: "field-tech", nick_name: "现场人员" });
      await db("sys_role").insert({ role_id: 204, role_key: "field", role_name: "现场只读", role_sort: 5, data_scope: "3", status: "0" });
      await db("sys_user_role").insert({ user_id: 203, role_id: 204 });
      await db("sys_menu").insert({
        menu_id: 8221, menu_name: "客户清单", path: "customers", component: "business/customer/index",
        menu_type: "C", perms: "business:customer:list", status: "0"
      });
      await db("sys_role_menu").insert({ role_id: 204, menu_id: 8221 });
      if (await db.schema.hasTable("rh_module")) {
        await db("rh_module").insert({ module_key: "customer", enabled: true, version: "0.1.0", updated_by: "field-tech", updated_at: new Date() });
      }
      await db("biz_customer").insert({
        customer_id: 889, customer_name: "客户甲", dept_id: dept.dept_id, create_by_user_id: 203,
        ...(steps <= 3 ? { owner_user_id: 1 } : {})
      });
      // Each historical release owns its own extensions. Never package the developer's working tree here.
      const projectRoot = join(root, "legacy-project");
      const customization = "docs/extensions/accounts.md";
      await mkdir(join(projectRoot, "docs/extensions"), { recursive: true });
      await writeFile(join(projectRoot, customization), version);
      const snapshot = await backup({ ...runtime, db, config }, projectRoot);
      expect(snapshot.version).toBe(version);
      const candidate = join(root, "upgrade");
      await writeFile(join(projectRoot, customization), "本地修订");
      const report = await restoreCopy(config, join(config.RELEASE_ROOT, snapshot.id), candidate, { upgrade: true, projectRoot });
      expect(report.customChanges).toEqual([customization]);
      expect(await readFile(join(candidate, "project", customization), "utf8")).toBe(version);
      expect(await readFile(join(projectRoot, customization), "utf8")).toBe("本地修订");
      expect(report.applied).toHaveLength(steps);
      expect(report.permissions).toBe(snapshot.grants);
      expect(report.pending).toHaveLength(0);
      expect((await ledger(db)).pending).toHaveLength(steps);
      const copy = openPortable(config, join(candidate, "workspace.sqlite"));
      try {
        await migrateDatabase(copy);
        expect(await copy("biz_customer").first()).toMatchObject({ customer_id: 889, customer_name: "客户甲",
          dept_id: dept.dept_id, create_by_user_id: 203, owner_user_id: steps <= 3 ? 1 : 203 });
        expect((await currentActor(copy, 203)).permissions).toEqual(["business:customer:list"]);
        expect(await copy("sys_dept").first()).toEqual(dept);
        expect((await copy("rh_module").where("module_key", "customer").first()).enabled).toBe(1);
      } finally { await copy.destroy(); }
    } finally { await db.destroy(); }
  }, 30000);

  it("upgrades independent 0.5 fixtures, recovering a deliberately interrupted candidate", async () => {
    const [source] = await Promise.all([upgrade("alpha", true), upgrade("beta")]);
    await appendFile(join(source, "files/private/customer/alpha.txt"), "unexpected content");
    await expect(verifyArchive(source)).rejects.toThrow("清单不符");
  }, 30000);

  it("reports incomplete manifests independently, rejects duplicate entries and removes incomplete output", async () => {
    const item = await backup(runtime);
    const source = join(runtime.config.RELEASE_ROOT, item.id);
    const incomplete = randomUUID();
    await mkdir(join(runtime.config.RELEASE_ROOT, incomplete));
    await writeFile(join(runtime.config.RELEASE_ROOT, incomplete, "manifest.json"), '{"records":{}}');
    const rejected: string[] = [];
    expect(await listArchives(runtime, rejected)).toEqual([item]);
    expect(rejected).toEqual([incomplete]);
    const expected = await verifyArchive(source);
    const out = join(root, "candidate");
    await expect(restoreCopy(runtime.config, source, out, { expected: { ...expected, id: incomplete } })).rejects.toThrow("重新预检");
    await writeFile(join(source, "unknown.txt"), "unexpected");
    for (const [index, bad] of ["manifest.json", "unknown.txt"].entries()) {
      const file = join(root, "bad-" + index + ".tar.gz");
      await pack({ cwd: source, gzip: true, file }, ["manifest.json", "workspace.sqlite", bad]);
      await expect(unpackArchive(file, out)).rejects.toThrow("无效条目");
      expect(await exists(out)).toBe(false);
    }
  });

  it("packs the verified archive and checks the entire extracted inventory", async () => {
    const info = await backup(runtime);
    const source = join(runtime.config.RELEASE_ROOT, info.id);
    const file = join(root, "backup.tar.gz");
    await pipeline(await packArchive(source), createWriteStream(file));
    const dest = join(root, "extracted");
    await unpackArchive(file, dest);
    expect((await verifyArchive(dest)).id).toBe(info.id);
  });
});
