import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";

describe("Prometheus metrics", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let token: string;

  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false", METRICS_ENABLED: "true", METRICS_BEARER_TOKEN: "metrics-test-token" });
    http = request(createApp(deps).callback());
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
  });
  afterEach(async () => closeTestDependencies(deps));

  it("protects the endpoint and allows an admin JWT or scrape token", async () => {
    expect((await http.get("/monitor/metrics")).body).toEqual({ code: 401, msg: "用户未登录" });
    expect((await http.get("/monitor/metrics").set("Authorization", "Bearer wrong-token")).body.code).toBe(401);

    await http.get("/system/user/list?pageNum=1&pageSize=10").set("Authorization", `Bearer ${token}`);
    deps.taskQueue.enqueue("metrics-success", async () => undefined);
    deps.taskQueue.enqueue("metrics-failure", async () => { throw new Error("expected metrics probe failure"); });
    await deps.taskQueue.drain();

    const admin = await http.get("/monitor/metrics").set("Authorization", `Bearer ${token}`);
    expect(admin.status).toBe(200);
    expect(admin.headers["content-type"]).toContain("text/plain");
    expect(admin.text).toContain("ruoyi_http_requests_total");
    expect(admin.text).toContain("ruoyi_db_queries_total");
    expect(admin.text).toContain('ruoyi_cache_up{driver="memory"} 1');
    expect(admin.text).toMatch(/ruoyi_async_queue_tasks\{state="completed"\} [1-9]\d*/);
    expect(admin.text).toContain('ruoyi_async_queue_tasks{state="failed"} 1');
    expect(admin.text).toContain("ruoyi_scheduler_jobs");

    const scrape = await http.get("/monitor/metrics").set("Authorization", "Bearer metrics-test-token");
    expect(scrape.status).toBe(200);
    expect(scrape.text).toContain("ruoyi_node_process_cpu_seconds_total");
  });

  it("can disable the metrics route", async () => {
    await closeTestDependencies(deps);
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false", METRICS_ENABLED: "false" });
    http = request(createApp(deps).callback());
    expect((await http.get("/monitor/metrics")).body).toMatchObject({ code: 404 });
  });
});

describe("OpenTelemetry failure isolation", () => {
  let child: ChildProcess | undefined;
  let directory = "";

  afterEach(async () => {
    if (child?.exitCode === null) child.kill("SIGKILL");
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("serves requests and exits cleanly when the OTLP collector is unavailable", async () => {
    const port = await freePort();
    directory = await mkdtemp(join(tmpdir(), "ruoyi-otel-test-"));
    child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: "test", HOST: "127.0.0.1", PORT: String(port), LOG_LEVEL: "silent",
        DB_CLIENT: "better-sqlite3", DB_FILENAME: join(directory, "otel.sqlite"), CACHE_DRIVER: "memory",
        JWT_SECRET: "telemetry-test-secret-is-long-enough", OTEL_ENABLED: "true", OTEL_SAMPLE_RATIO: "1",
        OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:1/v1/traces", OTEL_EXPORT_TIMEOUT_MS: "100"
      },
      stdio: "ignore"
    });
    const response = await waitForHealth(`http://127.0.0.1:${port}/health`);
    expect(response).toMatchObject({ code: 200, status: "UP" });
    child.kill("SIGTERM");
    const exitCode = await new Promise<number | null>((resolveExit, reject) => {
      child!.once("error", reject);
      child!.once("exit", resolveExit);
    });
    expect(exitCode).toBe(0);
  }, 20_000);
});

async function freePort(): Promise<number> {
  return await new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => error ? reject(error) : resolvePort(port));
    });
  });
}

async function waitForHealth(url: string): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json() as Record<string, unknown>;
    } catch { /* process is still starting */ }
    await delay(100);
  }
  throw new Error(`server did not become healthy at ${url}`);
}
