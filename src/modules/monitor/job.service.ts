import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError, ValidationError } from "../../shared/errors.js";
import { toCamel } from "../../shared/case.js";
import { JobScheduler, type JobRecord } from "./job-scheduler.js";
import { applyOrder, applyPage, type PageQuery } from "../../shared/pagination.js";
import { truncateTable } from "../../shared/database.js";
import { serializeJobLog } from "../../shared/domain-serializers.js";

const schema = z.object({
  jobId: z.coerce.number().int().optional(),
  jobName: z.string().trim().min(1).max(64),
  jobGroup: z.string().trim().min(1).max(64).optional().default("DEFAULT"),
  invokeTarget: z.string().trim().min(1).max(500),
  cronExpression: z.string().trim().min(1).max(255),
  misfirePolicy: z.string().optional().default("3"),
  concurrent: z.string().optional().default("1"),
  status: z.string().optional().default("1"),
  remark: z.string().max(500).nullable().optional()
});

export class JobService {
  readonly scheduler: JobScheduler;
  constructor(private readonly deps: AppDependencies) {
    this.scheduler = deps.jobScheduler ?? new JobScheduler(deps);
    deps.jobScheduler = this.scheduler;
    deps.observability?.attachScheduler(this.scheduler);
  }

  async list(filters: PageQuery & { jobName?: string | undefined; jobGroup?: string | undefined; status?: string | undefined }): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db("sys_job");
    if (filters.jobName) query.where("job_name", "like", `%${filters.jobName}%`);
    if (filters.jobGroup) query.where("job_group", filters.jobGroup);
    if (filters.status) query.where("status", filters.status);
    return paged(query, filters, "job_id", { jobId: "job_id", jobName: "job_name", jobGroup: "job_group", status: "status", createTime: "create_time" },
      (item) => ({ ...toCamel<Record<string, unknown>>(item), nextValidTime: this.scheduler.nextDate(String(item.cron_expression)) }));
  }
  async detail(jobId: number): Promise<Record<string, unknown> | null> {
    const record = await this.deps.db<JobRecord>("sys_job").where({ job_id: jobId }).first();
    return record
      ? { ...toCamel<Record<string, unknown>>(record), nextValidTime: this.scheduler.nextDate(record.cron_expression) }
      : null;
  }
  async create(input: unknown, actor: LoginUser): Promise<number> {
    const data = { ...schema.parse(input), status: "1" as const };
    this.validateInput(data, "新增");
    let jobId = 0;
    let record: JobRecord | undefined;
    await this.deps.db.transaction(async (trx) => {
      const ids = await trx("sys_job").insert({ ...row(data), create_by: actor.user.user_name, create_time: new Date() });
      jobId = Number(ids[0]);
      record = await trx<JobRecord>("sys_job").where({ job_id: jobId }).first();
      if (!record) throw new AppError("任务不存在");
    });
    if (!record) throw new AppError("任务不存在");
    try {
      await this.scheduler.schedule(record);
      return jobId;
    } catch (error) {
      if (jobId) {
        await this.deps.db("sys_job").where({ job_id: jobId }).delete();
        await this.scheduler.remove(jobId);
      }
      throw error;
    }
  }
  async update(input: unknown, actor: LoginUser): Promise<number> {
    const data = schema.parse(input);
    if (data.jobId === undefined) throw new ValidationError("任务ID不能为空");
    const jobId = data.jobId;
    this.validateInput(data, "修改");
    const previous = await this.record(jobId);
    let updated: JobRecord | undefined;
    await this.deps.db.transaction(async (trx) => {
      await trx("sys_job").where({ job_id: jobId }).update({ ...row(data), update_by: actor.user.user_name, update_time: new Date() });
      updated = await trx<JobRecord>("sys_job").where({ job_id: jobId }).first();
      if (!updated) throw new AppError("任务不存在");
    });
    if (!updated) throw new AppError("任务不存在");
    try {
      await this.scheduler.schedule(updated);
      return 1;
    } catch (error) {
      await this.deps.db("sys_job").where({ job_id: jobId }).update(schedulerRow(previous));
      await this.scheduler.schedule(previous);
      throw error;
    }
  }
  async changeStatus(jobId: number, status: string, actor: LoginUser): Promise<number> {
    const previous = await this.record(jobId);
    let updated: JobRecord | undefined;
    await this.deps.db.transaction(async (trx) => {
      await trx("sys_job").where({ job_id: jobId }).update({ status, update_by: actor.user.user_name, update_time: new Date() });
      updated = await trx<JobRecord>("sys_job").where({ job_id: jobId }).first();
      if (!updated) throw new AppError("任务不存在");
    });
    if (!updated) throw new AppError("任务不存在");
    try {
      await this.scheduler.schedule(updated);
      return 1;
    } catch (error) {
      await this.deps.db("sys_job").where({ job_id: jobId }).update(schedulerRow(previous));
      await this.scheduler.schedule(previous);
      throw error;
    }
  }
  async run(jobId: number, jobGroup: string): Promise<void> {
    const record = await this.deps.db<JobRecord>("sys_job").where({ job_id: jobId, job_group: jobGroup }).first();
    if (!record) throw new AppError("任务不存在或已过期！");
    await this.scheduler.run(record);
  }
  async remove(jobIds: number[]): Promise<void> {
    const records = await this.deps.db<JobRecord>("sys_job").whereIn("job_id", jobIds);
    try {
      for (const jobId of jobIds) await this.scheduler.remove(jobId);
      await this.deps.db.transaction(async (trx) => { await trx("sys_job").whereIn("job_id", jobIds).delete(); });
    } catch (error) {
      for (const record of records) await this.scheduler.schedule(record);
      throw error;
    }
  }
  async logs(filters: PageQuery & { jobName?: string | undefined; jobGroup?: string | undefined; status?: string | undefined; beginTime?: string | undefined; endTime?: string | undefined }): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db("sys_job_log");
    if (filters.jobName) query.where("job_name", "like", `%${filters.jobName}%`);
    if (filters.jobGroup) query.where("job_group", filters.jobGroup);
    if (filters.status) query.where("status", filters.status);
    if (filters.beginTime) query.where("create_time", ">=", filters.beginTime);
    if (filters.endTime) query.where("create_time", "<=", filters.endTime);
    return paged(query, filters, "job_log_id", { jobLogId: "job_log_id", jobName: "job_name", jobGroup: "job_group", status: "status", startTime: "start_time", endTime: "end_time", createTime: "create_time" }, serializeJobLog);
  }
  async logDetail(id: number): Promise<Record<string, unknown> | null> {
    const row = await this.deps.db("sys_job_log").where({ job_log_id: id }).first();
    return row ? serializeJobLog(row) : null;
  }
  async removeLogs(ids: number[]): Promise<number> { return Number(await this.deps.db("sys_job_log").whereIn("job_log_id", ids).delete()); }
  async cleanLogs(): Promise<void> { await truncateTable(this.deps.db, "sys_job_log"); }
  private validateInput(data: z.infer<typeof schema>, action: "新增" | "修改"): void {
    try {
      this.scheduler.validateCron(data.cronExpression);
    } catch {
      throw new AppError(`${action}任务'${data.jobName}'失败，Cron表达式不正确`);
    }
    const target = data.invokeTarget.toLowerCase();
    if (target.includes("rmi:")) throw new AppError(`${action}任务'${data.jobName}'失败，目标字符串不允许'rmi'调用`);
    if (target.includes("ldap:") || target.includes("ldaps:")) throw new AppError(`${action}任务'${data.jobName}'失败，目标字符串不允许'ldap(s)'调用`);
    if (target.includes("http:") || target.includes("https:")) throw new AppError(`${action}任务'${data.jobName}'失败，目标字符串不允许'http(s)'调用`);
    const forbidden = ["java.net.url", "javax.naming.initialcontext", "org.yaml.snakeyaml", "org.springframework", "org.apache", "com.ruoyi.common.utils.file", "com.ruoyi.common.config", "com.ruoyi.generator"];
    if (forbidden.some((value) => target.includes(value))) throw new AppError(`${action}任务'${data.jobName}'失败，目标字符串存在违规`);
    try {
      this.scheduler.validateTarget(data.invokeTarget);
    } catch {
      throw new AppError(`${action}任务'${data.jobName}'失败，目标字符串不在白名单内`);
    }
  }
  private async record(jobId: number): Promise<JobRecord> {
    const value = await this.deps.db<JobRecord>("sys_job").where({ job_id: jobId }).first();
    if (!value) throw new AppError("任务不存在");
    return value;
  }
}

function row(data: z.infer<typeof schema>): Record<string, unknown> { return { job_name: data.jobName, job_group: data.jobGroup, invoke_target: data.invokeTarget, cron_expression: data.cronExpression, misfire_policy: data.misfirePolicy, concurrent: data.concurrent, status: data.status, remark: data.remark ?? "" }; }
function schedulerRow(record: JobRecord): Record<string, unknown> { return { job_name: record.job_name, job_group: record.job_group, invoke_target: record.invoke_target, cron_expression: record.cron_expression, misfire_policy: record.misfire_policy, concurrent: record.concurrent, status: record.status }; }
async function paged(query: import("knex").Knex.QueryBuilder, page: PageQuery, id: string, allowed: Record<string, string>, serialize: (item: Record<string, unknown>) => unknown = (item) => toCamel(item)): Promise<{ rows: unknown[]; total: number }> {
  const count = await query.clone().clearSelect().clearOrder().count<{ total: number | string }>(`${id} as total`).first();
  applyOrder(query, page, allowed, id, "desc");
  const total = Number(count?.total ?? 0);
  const rows = await applyPage(query, page, total);
  return { rows: rows.map((item: Record<string, unknown>) => serialize(item)), total };
}
