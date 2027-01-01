import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import knex, { type Knex } from "knex";
import type { AppConfig } from "../config/env.js";

export function createDatabase(config: AppConfig): Knex {
  if (config.DB_CLIENT === "better-sqlite3") {
    const filename = config.DB_FILENAME === ":memory:" ? ":memory:" : resolve(config.DB_FILENAME);
    if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true });
    return knex({
      client: "better-sqlite3",
      connection: { filename },
      useNullAsDefault: true,
      pool: { min: 1, max: 1 }
    });
  }

  return knex({
    client: "mysql2",
    connection: {
      host: config.DB_HOST,
      port: config.DB_PORT,
      database: config.DB_NAME,
      user: config.DB_USER,
      password: config.DB_PASSWORD,
      ...(config.DB_SERVER_PUBLIC_KEY_FILE ? { serverPublicKey: readFileSync(config.DB_SERVER_PUBLIC_KEY_FILE, "utf8") } : {}),
      ...(config.DB_SSL_CA_FILE ? { ssl: { ca: readFileSync(config.DB_SSL_CA_FILE), rejectUnauthorized: true, verifyIdentity: true } } : {}),
      timezone: "+08:00",
      charset: "utf8mb4"
    },
    pool: { min: config.DB_POOL_MIN, max: config.DB_POOL_MAX }
  });
}
