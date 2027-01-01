// Executed inside the disposable, disconnected test container with the shipped Node binary.
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const run = promisify(execFile);
const cli = async (...args) => JSON.parse((await run(process.execPath, ["offline.mjs", ...args], { timeout: 90000 })).stdout);
const instance = "/tmp/site";
const candidate = "/tmp/candidate";
const password = randomBytes(10).toString("hex");
const dist = name => import(resolve("dist", name + ".js"));
const dbFile = dir => join(dir, "workspace.sqlite");
assert.equal(process.execPath, "/app/bin/node");
assert(Object.values(networkInterfaces()).flat().every(iface => iface.internal));
const { version } = await cli("verify");
const { createDependencies } = await dist("app");
const { createDatabase } = await dist("database/database");
const { migrateDatabase } = await dist("database/migrate");
const { seedDatabase } = await dist("database/seed");
const { loadConfig } = await dist("config/env");
const { backup } = await dist("modules/delivery/archive");
const { ledger } = await dist("modules/delivery/inventory");
const { currentActor } = await dist("modules/auth/authority");
const { setModule } = await dist("modules/atelier/modules");

process.env.INITIAL_ADMIN_PASSWORD = password;
assert.equal((await cli("install", instance)).ready, true);
delete process.env.INITIAL_ADMIN_PASSWORD;
assert.equal((await stat(join(instance, "instance.json"))).mode & 0o777, 0o600);
await assert.rejects(cli("install", instance), /原数据/);
const env = loadConfig({ DB_FILENAME: dbFile(instance), CACHE_DRIVER: "memory", DB_CLIENT: "better-sqlite3" });
const appDb = createDatabase(env);
try {
  assert.deepEqual(await appDb("sys_user").pluck("user_name"), ["admin"]);
  assert.equal(await appDb("biz_customer").first(), undefined);
  // Only on the disposable fixture, to exercise the real credential and permission flow.
  await appDb("sys_config").where({ config_key: "sys.account.captchaEnabled" }).update({ config_value: "false" });
  await writeFile(join(instance, "files/asset.txt"), "isolated");
} finally { await appDb.destroy(); }
const report = await cli("check", instance);
assert.equal(report.ready, true);
assert.equal(report.version, version);
assert.deepEqual(report.schema.pending, []);

async function exercise(dir, rehearsal = false) {
  const child = spawn(process.execPath, ["offline.mjs", "start", dir], { env: { ...process.env, REHEARSAL_MODE: String(rehearsal) }, stdio: ["ignore", "ignore", "inherit"] });
  const closed = once(child, "exit");
  const api = (path, options) => fetch(new URL(path, "http://127.0.0.1:8080"), options);
  try {
    for (let i = 0; i < 240; i++) {
      if (child.exitCode !== null) throw new Error("程序未启动");
      if (await api("/health").then(r => r.ok).catch(() => false)) break;
      await wait(250);
    }
    const page = await (await api("/delivery/support")).text();
    const asset = page.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
    assert(asset);
    assert.match((await api(asset)).headers.get("content-type"), /javascript/);
    for (const path of ["/bin/node.exe", "/.env", "/instance.json", "/assets/no-file.js", "/dist/server.js"]) {
      assert.equal((await api(path)).status, 404, path);
    }
    const schema = await (await api("/v3/api-docs")).json();
    assert.equal(schema.servers[0].url, "/dev-api");
    const login = await (await api("/dev-api/login", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password })
    })).json();
    assert.equal(login.code, 200, login.msg);
    const headers = { Authorization: "Bearer " + login.token };
    assert.equal((await (await api("/dev-api/getInfo", { headers })).json()).user.userName, "admin");
    const diag = await (await api("/dev-api/atelier/support/diagnostics", { headers })).json();
    assert.equal(diag.data.version, version);
    assert.equal(diag.data.ready, true);
    assert.equal(diag.data.runtime.mode, "standalone");
    assert.equal(diag.data.runtime.rehearsal, rehearsal);
    assert.equal((await (await api("/getInfo", { headers })).json()).user.userName, "admin");
    if (rehearsal) {
      const attempt = await (await api("/dev-api/monitor/job/run", {
        method: "PUT", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: 1, jobGroup: "DEFAULT" })
      })).json();
      assert.equal(attempt.code, 403);
    }
  } finally {
    child.kill("SIGTERM");
    const [exit] = await closed;
    assert.equal(exit, 0);
  }
}
await exercise(instance);
const snapshot = await cli("backup", instance);
const copy = await cli("upgrade", "/tmp/copy", snapshot.directory);
assert.equal(copy.migration.verified, true);
assert.equal(await readFile("/tmp/copy/files/asset.txt", "utf8"), "isolated");
assert.equal(await readFile("/tmp/site/files/asset.txt", "utf8"), "isolated");
const config = loadConfig({
  PROFILE_PATH: "/tmp/legacy-files", DB_FILENAME: "/tmp/old.sqlite", RELEASE_ROOT: "/tmp/old-archives",
  CACHE_DRIVER: "memory", DB_CLIENT: "better-sqlite3", LOG_LEVEL: "silent"
});
const previous = createDependencies(config);
try {
  await migrateDatabase(previous.db, { through: "018_directory" });
  await seedDatabase(previous.db, { adminPassword: password });
  await previous.db("sys_config").where({ config_key: "sys.account.captchaEnabled" }).update({ config_value: "false" });
  await setModule(previous, "equipment", true, await currentActor(previous.db, 1));
  await previous.db("biz_equipment").insert({ equipment_name: "断网验收设备", asset_no: "QA-01", status: "0", dept_id: 100, create_by_user_id: 1 });
  const archive = await backup(previous);
  assert.equal(archive.version, "0.5.0");
  const result = await cli("upgrade", candidate, join(config.RELEASE_ROOT, archive.id));
  assert.equal(result.migration.from, "0.5.0");
  assert.equal(result.migration.target, version);
  assert(result.migration.applied.includes("020_local_support"));
  assert.deepEqual(result.migration.customChanges, []);
  assert.equal((await ledger(previous.db)).applied.at(-1), "018_directory");
  const db = createDatabase({ ...config, DB_FILENAME: dbFile(candidate) });
  try {
    assert.deepEqual((await ledger(db)).pending, []);
    assert.deepEqual(await db("rh_module").where("enabled", 1).pluck("module_key"), ["equipment"]);
    assert.deepEqual(await db("biz_equipment").pluck("asset_no"), ["QA-01"]);
  } finally { await db.destroy(); }
  await exercise(candidate, true);
  console.log(JSON.stringify({ network: "none", version, initial: true, restore: true, login: true,
    from: archive.version, migrations: result.migration.applied, module: "equipment", rehearsal: true, upgraded: true, oldInstanceUnchanged: true }));
} finally {
  await previous.db.destroy();
  await previous.cache.close();
}
