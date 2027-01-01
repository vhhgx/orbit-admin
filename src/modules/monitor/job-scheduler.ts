import { CronJob, CronTime } from "cron";
import type { AppDependencies } from "../../types.js";
import { AppError } from "../../shared/errors.js";
import { QuartzStore, type FiredExecution } from "./quartz-store.js";

export interface JobRecord {
  job_id: number;
  job_name: string;
  job_group: string;
  invoke_target: string;
  cron_expression: string;
  misfire_policy: string;
  concurrent: string;
  status: string;
}

type Task = (...args: unknown[]) => unknown | Promise<unknown>;

export class JobScheduler {
  private readonly jobs = new Map<number, CronJob>();
  private readonly knownJobs = new Set<number>();
  private readonly running = new Set<number>();
  private readonly tasks = new Map<string, Task>();
  private readonly store: QuartzStore | null;
  private checkInTimer: NodeJS.Timeout | null = null;

  constructor(private readonly deps: AppDependencies) {
    this.store = !deps.config.REHEARSAL_MODE && !deps.enterprise && deps.config.SCHEDULER_STORE === "jdbc" ? new QuartzStore(deps) : null;
    this.register("ryTask.ryNoParams", () => this.deps.logger.info("ryNoParams executed"));
    this.register("ryTask.ryParams", (...args) => this.deps.logger.info({ args }, "ryParams executed"));
    this.register("ryTask.ryMultipleParams", (...args) => this.deps.logger.info({ args }, "ryMultipleParams executed"));
  }

  register(name: string, task: Task): void {
    if (!/^[A-Za-z][\w]*\.[A-Za-z][\w]*$/.test(name)) throw new AppError("任务名称不合法");
    this.tasks.set(name, task);
  }

  validateTarget(target: string): void { this.parseTarget(target); }
  validateCron(expression: string): void {
    const result = CronTime.validateCronExpression(normalizeCron(expression));
    if (!result.valid) throw new AppError(`Cron表达式不正确: ${result.error?.message ?? expression}`);
  }

  nextDate(expression: string): string {
    this.validateCron(expression);
    return new CronTime(normalizeCron(expression), "Asia/Shanghai").sendAt().toFormat("yyyy-MM-dd HH:mm:ss");
  }

  async initialize(): Promise<void> {
    for (const job of this.jobs.values()) await job.stop();
    this.jobs.clear();
    this.knownJobs.clear();
    if (this.deps.config.REHEARSAL_MODE || this.deps.enterprise) return;
    const records = await this.deps.db<JobRecord>("sys_job");
    const previous = this.store
      ? await this.store.initialize(records, (record) => this.nextFireMillis(record.cron_expression))
      : new Map<number, number | null>();
    for (const record of records) await this.schedule(record, false);
    if (this.store) {
      if (this.checkInTimer) clearInterval(this.checkInTimer);
      this.checkInTimer = setInterval(() => {
        void this.store?.checkIn().catch((error: unknown) => this.deps.logger.error({ err: error }, "scheduler check-in failed"));
      }, this.deps.config.SCHEDULER_CLUSTER_CHECKIN_MS);
      this.checkInTimer.unref();
      for (const record of records) await this.recoverMisfires(record, previous.get(Number(record.job_id)) ?? null);
    }
  }

  async schedule(record: JobRecord, persist = true): Promise<void> {
    if (this.deps.config.REHEARSAL_MODE || this.deps.enterprise) throw new AppError("当前环境已禁用定时任务", 403);
    await this.remove(record.job_id, false);
    this.validateTarget(record.invoke_target);
    this.validateCron(record.cron_expression);
    const nextFireTime = this.nextFireMillis(record.cron_expression);
    if (persist && this.store) await this.store.upsert(record, nextFireTime);
    if (nextFireTime === null) return;
    this.knownJobs.add(Number(record.job_id));
    if (record.status !== "0") return;
    const job = CronJob.from({
      cronTime: normalizeCron(record.cron_expression),
      timeZone: "Asia/Shanghai",
      start: true,
      unrefTimeout: true,
      waitForCompletion: record.concurrent === "1",
      onTick: () => this.execute(record, true)
    });
    this.jobs.set(record.job_id, job);
  }

  async remove(jobId: number, persist = true): Promise<void> {
    const job = this.jobs.get(jobId);
    if (job) void job.stop();
    this.jobs.delete(jobId);
    this.knownJobs.delete(jobId);
    if (persist && this.store) await this.store.remove(jobId);
  }

  isScheduled(jobId: number): boolean {
    return this.jobs.has(jobId);
  }

  get instanceId(): string {
    return this.store?.instanceId ?? "";
  }

  async run(record: JobRecord): Promise<void> {
    if (!this.knownJobs.has(Number(record.job_id))) throw new AppError("任务不存在或已过期！");
    await this.execute(record, false);
  }

  async execute(record: JobRecord, scheduled = false): Promise<void> {
    if (this.deps.config.REHEARSAL_MODE || this.deps.enterprise) throw new AppError("当前环境已禁用定时任务", 403);
    if (record.concurrent === "1" && this.running.has(record.job_id)) return;
    let fired: FiredExecution | null = null;
    if (this.store) {
      fired = await this.store.acquire(record, this.nextFireMillis(record.cron_expression), scheduled);
      if (!fired) return;
    }
    const started = new Date();
    let result: "success" | "failure" = "success";
    if (record.concurrent === "1") this.running.add(record.job_id);
    try {
      const { task, args } = this.parseTarget(record.invoke_target);
      await task(...args);
      await this.log(record, started, "0", `${record.job_name} 总共耗时：${Date.now() - started.getTime()}毫秒`, "");
    } catch (error) {
      result = "failure";
      await this.log(record, started, "1", `${record.job_name} 执行失败`, error instanceof Error ? error.stack ?? error.message : String(error));
      this.deps.logger.error({ err: error, jobId: record.job_id }, "scheduled job failed");
    } finally {
      this.deps.observability?.recordSchedulerRun(result, (Date.now() - started.getTime()) / 1000);
      this.running.delete(record.job_id);
      if (this.store && fired) await this.store.complete(record, fired);
    }
  }

  snapshot(): Record<"configured" | "scheduled" | "running", number> {
    return { configured: this.knownJobs.size, scheduled: this.jobs.size, running: this.running.size };
  }

  async close(): Promise<void> {
    if (this.checkInTimer) clearInterval(this.checkInTimer);
    this.checkInTimer = null;
    for (const job of this.jobs.values()) await job.stop();
    this.jobs.clear();
    this.knownJobs.clear();
    await this.store?.close();
  }

  private nextFireMillis(expression: string): number | null {
    try {
      return new CronTime(normalizeCron(expression), "Asia/Shanghai").sendAt().toMillis();
    } catch {
      return null;
    }
  }

  private async recoverMisfires(record: JobRecord, previousFireTime: number | null): Promise<void> {
    if (record.status !== "0" || previousFireTime === null) return;
    const now = Date.now();
    if (previousFireTime >= now - this.deps.config.SCHEDULER_MISFIRE_THRESHOLD_MS) return;
    if (record.misfire_policy === "3") return;
    if (record.misfire_policy !== "1") {
      await this.execute(record, false);
      return;
    }
    let due = previousFireTime;
    let handled = 0;
    const cronTime = new CronTime(normalizeCron(record.cron_expression), "Asia/Shanghai");
    while (due <= now && handled < this.deps.config.SCHEDULER_MAX_MISFIRES) {
      await this.execute(record, false);
      due = cronTime.getNextDateFrom(new Date(due), "Asia/Shanghai").toMillis();
      handled += 1;
    }
  }

  private parseTarget(target: string): { task: Task; args: unknown[] } {
    if (target.includes("rmi:") || target.includes("ldap:") || target.includes("http:") || target.includes("https:") || target.includes("..")) {
      throw new AppError("新增任务失败，目标字符串不允许远程调用或路径访问");
    }
    const match = target.trim().match(/^([A-Za-z][\w]*\.[A-Za-z][\w]*)(?:\((.*)\))?$/);
    if (!match?.[1]) throw new AppError("调用目标字符串格式不正确");
    const task = this.tasks.get(match[1]);
    if (!task) throw new AppError(`未注册的调用目标: ${match[1]}`);
    return { task, args: parseArgs(match[2] ?? "") };
  }

  private async log(record: JobRecord, startTime: Date, status: "0" | "1", message: string, exception: string): Promise<void> {
    await this.deps.db("sys_job_log").insert({
      job_name: record.job_name, job_group: record.job_group, invoke_target: record.invoke_target,
      job_message: message.slice(0, 500), status, exception_info: exception.slice(0, 2000),
      start_time: startTime, end_time: new Date(), create_time: new Date()
    });
  }
}

function normalizeCron(expression: string): string {
  const fields = expression.trim().split(/\s+/);
  if (fields.length === 7) fields.pop();
  if (fields.length !== 6) throw new AppError("Cron表达式必须包含6个字段");
  return fields.map((field) => field.replaceAll("?", "*").replace(/^(\d+)\/(\d+)$/, "*/$2")).join(" ");
}

function parseArgs(source: string): unknown[] {
  if (!source.trim()) return [];
  const parts = source.match(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[^,]+/g) ?? [];
  return parts.map((part) => {
    const value = part.trim();
    if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith('"') && value.endsWith('"'))) return value.slice(1, -1);
    if (value === "true") return true;
    if (value === "false") return false;
    if (value === "null") return null;
    if (/^-?\d+(?:\.\d+)?[LD]?$/i.test(value)) return Number(value.replace(/[LD]$/i, ""));
    throw new AppError(`任务参数不合法: ${value}`);
  });
}
