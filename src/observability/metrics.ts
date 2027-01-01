import type { Knex } from "knex";
import type { Middleware } from "koa";
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from "prom-client";
import type { CacheStore } from "../cache/cache-store.js";
import type { AppConfig } from "../config/env.js";
import type { JobScheduler } from "../modules/monitor/job-scheduler.js";
import type { AsyncTaskQueue } from "../shared/async-task-queue.js";

export class Observability {
  readonly registry = new Registry();
  private readonly httpRequests: Counter;
  private readonly httpDuration: Histogram;
  private readonly httpInFlight: Gauge;
  private readonly databaseQueries: Counter;
  private readonly databaseDuration: Histogram;
  private readonly databasePool: Gauge;
  private readonly cacheUp: Gauge;
  private readonly queueTasks: Gauge;
  private readonly schedulerJobs: Gauge;
  private readonly schedulerRuns: Counter;
  private readonly schedulerDuration: Histogram;
  private readonly queryStarts = new Map<string, number>();
  private scheduler?: JobScheduler;

  constructor(
    private readonly config: AppConfig,
    private readonly db: Knex,
    private readonly cache: CacheStore,
    private readonly queue: AsyncTaskQueue
  ) {
    collectDefaultMetrics({ register: this.registry, prefix: "ruoyi_node_" });
    this.httpRequests = new Counter({ name: "ruoyi_http_requests_total", help: "Total HTTP requests", labelNames: ["method", "route", "status", "business_code"], registers: [this.registry] });
    this.httpDuration = new Histogram({
      name: "ruoyi_http_request_duration_seconds", help: "HTTP request duration in seconds", labelNames: ["method", "route", "status"],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10], registers: [this.registry]
    });
    this.httpInFlight = new Gauge({ name: "ruoyi_http_requests_in_flight", help: "HTTP requests currently being processed", labelNames: ["method"], registers: [this.registry] });
    this.databaseQueries = new Counter({ name: "ruoyi_db_queries_total", help: "Database queries by operation and result", labelNames: ["client", "operation", "result"], registers: [this.registry] });
    this.databaseDuration = new Histogram({
      name: "ruoyi_db_query_duration_seconds", help: "Database query duration in seconds", labelNames: ["client", "operation"],
      buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5], registers: [this.registry]
    });
    this.databasePool = new Gauge({ name: "ruoyi_db_pool_connections", help: "Database pool connections by state", labelNames: ["client", "state"], registers: [this.registry] });
    this.cacheUp = new Gauge({ name: "ruoyi_cache_up", help: "Whether the configured cache is reachable", labelNames: ["driver"], registers: [this.registry] });
    this.queueTasks = new Gauge({ name: "ruoyi_async_queue_tasks", help: "Asynchronous task queue counters by state", labelNames: ["state"], registers: [this.registry] });
    this.schedulerJobs = new Gauge({ name: "ruoyi_scheduler_jobs", help: "Scheduler jobs by state", labelNames: ["state"], registers: [this.registry] });
    this.schedulerRuns = new Counter({ name: "ruoyi_scheduler_runs_total", help: "Scheduler executions by result", labelNames: ["result"], registers: [this.registry] });
    this.schedulerDuration = new Histogram({
      name: "ruoyi_scheduler_run_duration_seconds", help: "Scheduler execution duration in seconds", labelNames: ["result"],
      buckets: [0.01, 0.05, 0.1, 0.5, 1, 5, 15, 30, 60, 300], registers: [this.registry]
    });
    this.observeDatabase();
  }

  middleware(): Middleware {
    return async (ctx, next) => {
      const started = performance.now();
      this.httpInFlight.inc({ method: ctx.method });
      try {
        await next();
      } finally {
        const route = normalizeRoute((ctx as typeof ctx & { _matchedRoute?: string })._matchedRoute ?? ctx.path);
        const status = String(ctx.status);
        const bodyCode = (ctx.body as { code?: unknown } | undefined)?.code;
        const businessCode = typeof bodyCode === "number" ? String(bodyCode) : status;
        const labels = { method: ctx.method, route, status };
        this.httpRequests.inc({ ...labels, business_code: businessCode });
        this.httpDuration.observe(labels, (performance.now() - started) / 1000);
        this.httpInFlight.dec({ method: ctx.method });
      }
    };
  }

  attachScheduler(scheduler: JobScheduler): void { this.scheduler = scheduler; }

  recordSchedulerRun(result: "success" | "failure", durationSeconds: number): void {
    this.schedulerRuns.inc({ result });
    this.schedulerDuration.observe({ result }, durationSeconds);
  }

  async metrics(): Promise<string> {
    this.updatePoolMetrics();
    await this.updateCacheMetric();
    for (const [state, value] of Object.entries(this.queue.snapshot())) this.queueTasks.set({ state }, value);
    const scheduler = this.scheduler?.snapshot() ?? { configured: 0, scheduled: 0, running: 0 };
    for (const [state, value] of Object.entries(scheduler)) this.schedulerJobs.set({ state }, value);
    return this.registry.metrics();
  }

  get contentType(): string { return this.registry.contentType; }

  private observeDatabase(): void {
    const client = String(this.db.client.config.client);
    this.db.on("query", (query: { __knexQueryUid?: string }) => {
      if (query.__knexQueryUid) this.queryStarts.set(query.__knexQueryUid, performance.now());
    });
    const finish = (query: { __knexQueryUid?: string; sql?: string }, result: "success" | "failure") => {
      const operation = sqlOperation(query.sql);
      const uid = query.__knexQueryUid;
      const started = uid ? this.queryStarts.get(uid) : undefined;
      if (uid) this.queryStarts.delete(uid);
      this.databaseQueries.inc({ client, operation, result });
      if (started !== undefined) this.databaseDuration.observe({ client, operation }, (performance.now() - started) / 1000);
    };
    this.db.on("query-response", (_response, query) => finish(query, "success"));
    this.db.on("query-error", (_error, query) => finish(query, "failure"));
  }

  private updatePoolMetrics(): void {
    const client = String(this.db.client.config.client);
    const pool = this.db.client.pool;
    const values = {
      used: pool?.numUsed?.() ?? 0,
      free: pool?.numFree?.() ?? 0,
      pending_acquires: pool?.numPendingAcquires?.() ?? 0,
      pending_creates: pool?.numPendingCreates?.() ?? 0,
      min: pool?.min ?? 0,
      max: pool?.max ?? 0
    };
    for (const [state, value] of Object.entries(values)) this.databasePool.set({ client, state }, value);
  }

  private async updateCacheMetric(): Promise<void> {
    const info = (this.cache as CacheStore & { info?: () => Promise<string> }).info;
    if (!info) {
      this.cacheUp.set({ driver: this.config.CACHE_DRIVER }, 1);
      return;
    }
    try {
      await info.call(this.cache);
      this.cacheUp.set({ driver: this.config.CACHE_DRIVER }, 1);
    } catch {
      this.cacheUp.set({ driver: this.config.CACHE_DRIVER }, 0);
    }
  }
}

function normalizeRoute(route: string): string {
  return route.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ":id").replace(/\/\d+(?=\/|$)/g, "/:id").slice(0, 160);
}

function sqlOperation(sql: string | undefined): string {
  const operation = sql?.trim().match(/^[A-Za-z]+/)?.[0]?.toLowerCase() ?? "unknown";
  return ["select", "insert", "update", "delete", "create", "alter", "drop", "truncate"].includes(operation) ? operation : "other";
}
