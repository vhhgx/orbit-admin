import { randomBytes } from "node:crypto";
import pino from "pino";
import type { AppDependencies } from "../src/types.js";
import { loadConfig } from "../src/config/env.js";
import { createDatabase } from "../src/database/database.js";
import { migrateDatabase } from "../src/database/migrate.js";
import { seedDatabase } from "../src/database/seed.js";
import { MemoryCache } from "../src/cache/memory-cache.js";
import { AsyncTaskQueue } from "../src/shared/async-task-queue.js";

export async function createTestDependencies(overrides: Record<string, string> = {}): Promise<AppDependencies> {
  const config = loadConfig({
    NODE_ENV: "test",
    DB_CLIENT: "better-sqlite3",
    DB_FILENAME: ":memory:",
    CACHE_DRIVER: "memory",
    CAPTCHA_ENABLED: "true",
    JWT_SECRET: "test-secret-that-is-long-enough",
    LOG_LEVEL: "silent",
    ...overrides
  });
  // Opt in only for scripts/run-infra-integration.mjs --product. No reuse or resetting of a database.
  const scope = process.env.RH_PRODUCT_MYSQL;
  if (scope) {
    if (!/^rhproduct[a-f0-9]{16}$/.test(scope) || process.env.RUN_REAL_INFRA !== "true" || process.env.DB_NAME !== "rh_test") {
      throw new Error("无效的隔离测试环境");
    }
    const server = loadConfig({
      NODE_ENV: "test", DB_CLIENT: "mysql2", DB_NAME: "rh_test", DB_USER: "rh_test",
      DB_HOST: "127.0.0.1", DB_PORT: process.env.DB_PORT, DB_PASSWORD: process.env.DB_PASSWORD,
      DB_SERVER_PUBLIC_KEY_FILE: process.env.DB_SERVER_PUBLIC_KEY_FILE
    });
    const db = createDatabase(server);
    const name = scope + randomBytes(8).toString("hex");
    try { await db.raw("CREATE DATABASE ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci", [name]); }
    finally { await db.destroy(); }
    Object.assign(config, {
      DB_CLIENT: "mysql2", DB_NAME: name, DB_USER: server.DB_USER, DB_HOST: server.DB_HOST, DB_PASSWORD: server.DB_PASSWORD,
      DB_PORT: server.DB_PORT, DB_SERVER_PUBLIC_KEY_FILE: server.DB_SERVER_PUBLIC_KEY_FILE, DB_POOL_MIN: 0
    });
  }
  const logger = pino({ level: "silent" });
  const deps: AppDependencies = {
    config,
    db: createDatabase(config),
    cache: new MemoryCache(),
    logger,
    taskQueue: new AsyncTaskQueue(logger)
  };
  await migrateDatabase(deps.db);
  await seedDatabase(deps.db);
  if (overrides.CAPTCHA_ENABLED !== undefined) {
    await deps.db("sys_config").where({ config_key: "sys.account.captchaEnabled" }).update({ config_value: overrides.CAPTCHA_ENABLED });
  }
  if (overrides.REGISTER_ENABLED !== undefined) {
    await deps.db("sys_config").where({ config_key: "sys.account.registerUser" }).update({ config_value: overrides.REGISTER_ENABLED });
  }
  return deps;
}

export async function closeTestDependencies(deps: AppDependencies): Promise<void> {
  await deps.dataTaskService?.close();
  clearInterval(deps.eventTimer);
  await deps.jobScheduler?.close();
  await deps.taskQueue.close();
  const closing = [deps.db.destroy(), deps.cache.close()];
  if (deps.slaveDb && deps.slaveDb !== deps.db) closing.push(deps.slaveDb.destroy());
  await Promise.all(closing);
}
