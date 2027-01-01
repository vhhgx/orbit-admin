import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const run = promisify(execFile);
const product = process.argv.includes("--product");
const suite = [
  "atelier", "customer-business", "customer-governance", "customer-tasks", "data-task", "delivery",
  "hosting", "identity", "native", "support", "work"
];
const scope = "rhproduct" + randomBytes(8).toString("hex");
const tag = "rh-infra-" + randomUUID().slice(0, 8);
const containers = [];
const folder = await mkdtemp(join(tmpdir(), "rh-mysql-"));
const password = randomBytes(22).toString("hex");
const docker = async (...args) => (await run("docker", args, { timeout: 90000 })).stdout.trim();
const start = async (name, image, port, env = {}) => {
  const args = Object.entries(env).flatMap(([k, v]) => ["--env", k + "=" + v]);
  const id = await docker("run", "--name", tag + "-" + name, "--rm", "-d", ...args, "-p", "127.0.0.1::" + port, image);
  containers.push(id);
  const binding = await docker("port", id, String(port) + "/tcp");
  return { id, port: binding.split(":").at(-1) };
};
async function cleanup() {
  await Promise.all(containers.splice(0).map(id => docker("rm", "-f", id).catch(() => undefined)));
  await rm(folder, { recursive: true, force: true });
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => void cleanup().then(() => process.exit(130)));

try {
  const mysql = await start("db", "mysql:8.0", 3306, {
    MYSQL_ROOT_PASSWORD: randomBytes(22).toString("hex"), MYSQL_DATABASE: "rh_test", MYSQL_USER: "rh_test", MYSQL_PASSWORD: password
  });
  const redis = await start("cache", "redis:7-alpine", 6379);
  const sql = command => docker("exec", mysql.id, "sh", "-c", 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -h127.0.0.1 -Nse "$1"', "sh", command);
  for (let i = 0; ; i++) {
    if (await sql("SELECT 1").catch(() => "") === "1") break;
    if (i >= 90) throw new Error("MySQL 测试实例启动超时");
    await wait(1000);
  }
  await sql("CREATE DATABASE rh_legacy; GRANT ALL ON rh_legacy.* TO 'rh_test'@'%'; CREATE DATABASE rh_restore; GRANT ALL ON rh_restore.* TO 'rh_test'@'%'");
  if (product) {
    // Permissions cover only this run's random database prefix in this disposable container.
    await sql("GRANT ALL ON `" + scope + "%`.* TO 'rh_test'@'%'; SET GLOBAL log_bin_trust_function_creators=1");
  }
  await docker("cp", mysql.id + ":/var/lib/mysql/public_key.pem", join(folder, "server.pem"));
  const files = product ? suite.map(file => "test/" + file + ".integration.test.ts") : ["test/real-infrastructure.integration.test.ts"];
  const test = spawn(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--hookTimeout=60000", "--testTimeout=60000", ...files], {
    stdio: "inherit", env: {
      ...process.env, RH_PRODUCT_MYSQL: product ? scope : "", DB_HOST: "127.0.0.1", DB_NAME: "rh_test", DB_USER: "rh_test", DB_PASSWORD: password,
      DB_SERVER_PUBLIC_KEY_FILE: join(folder, "server.pem"), DB_SSL_CA_FILE: "",
      REDIS_HOST: "127.0.0.1", REDIS_PASSWORD: "", REDIS_PORT: redis.port, TEST_REDIS_DB: "15", FASTJSON_TEST_REDIS_DB: "14",
      DB_PORT: mysql.port, RUN_REAL_INFRA: "true", TEST_RESTORE_DB: "rh_restore", TEST_LEGACY_DB: "rh_legacy", DB_SLAVE_ENABLED: "false",
      PROFILE_PATH: join(folder, "files"), RELEASE_ROOT: join(folder, "backups"), HOSTED_ENABLED: "false", FILE_STORAGE_DRIVER: "local"
    }
  });
  process.exitCode = await new Promise((resolve, reject) => {
    test.once("error", reject);
    test.once("exit", code => resolve(code ?? 1));
  });
} finally { await cleanup(); }
