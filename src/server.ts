import { createServer } from "node:http";
import pino from "pino";
import { loadConfig } from "./config/env.js";
import { startTelemetry } from "./observability/telemetry.js";

const config = loadConfig();
const telemetry = await startTelemetry(config, pino({ level: config.LOG_LEVEL }));
const [{ createDependencies }, { migrateDatabase }, { seedDatabase }, { RedisCache }] = await Promise.all([
  import("./app.js"),
  import("./database/migrate.js"),
  import("./database/seed.js"),
  import("./cache/redis-cache.js")
]);

const deps = createDependencies(config);
await migrateDatabase(deps.db);
if (config.NODE_ENV === "test") await seedDatabase(deps.db);
if (deps.cache instanceof RedisCache) await deps.cache.connect();

const { createRuntime } = await import("./modules/hosting/hub.js");
const { serveConsole } = await import("./modules/delivery/console.js");
const app = await serveConsole(await createRuntime(deps), config.STATIC_WEB_ROOT);
await deps.chunkUploadService?.initialize();
await deps.dataTaskService?.initialize();
await deps.jobScheduler?.initialize();
const server = createServer(app).listen(deps.config.PORT, deps.config.HOST, () => {
  deps.logger.info({ host: deps.config.HOST, port: deps.config.PORT }, "RuoYi Koa server started");
});

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  deps.logger.info({ signal }, "shutting down");
  server.close(async () => {
    await deps.platform?.close();
    clearInterval(deps.eventTimer);
    await deps.jobScheduler?.close();
    await deps.dataTaskService?.close();
    await deps.taskQueue.close();
    await telemetry.shutdown();
    const closing = [deps.db.destroy(), deps.cache.close()];
    if (deps.slaveDb && deps.slaveDb !== deps.db) closing.push(deps.slaveDb.destroy());
    await Promise.all(closing);
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
