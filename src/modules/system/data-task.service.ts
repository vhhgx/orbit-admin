import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import bcrypt from "bcryptjs";
import type { File as FormidableFile } from "formidable";
import type { Knex } from "knex";
import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { AppError, ForbiddenError, NotFoundError, ValidationError } from "../../shared/errors.js";
import { countExcelRows, readExcelChunks, writeExcelFile } from "../../shared/excel.js";
import { applyOrder, applyPage, type PageQuery } from "../../shared/pagination.js";
import { toCamel } from "../../shared/case.js";
import { UserConstants } from "../../shared/constants.js";
import { matchesAny } from "../../middleware/permission.js";
import { resolveDataScope, type DataScopeResult } from "../auth/data-scope.js";
import { FileService } from "../common/file.service.js";
import { userColumns } from "./user.routes.js";
import { UserService, type UserListQuery } from "./user.service.js";

import { currentActor } from "../auth/authority.js";
import { assertModule } from "../atelier/modules.js";
import { assertSeat, readonlyMode } from "../hosting/policy.js";
import { CustomerService, exportGuard } from "../business/customer.service.js";
import { customerQuerySchema } from "../business/customer.schema.js";
import { importErrors, importOne, type ImportPlan } from "../business/customer.import.js";
import { phonePolicy } from "../business/customer.policy.js";

const taskPermissions = {
  USER_IMPORT: "system:user:import", USER_EXPORT: "system:user:export",
  CUSTOMER_IMPORT: "business:customer:import", CUSTOMER_EXPORT: "business:customer:export"
};
export type DataTaskType = keyof typeof taskPermissions;
export type DataTaskStatus = "PENDING" | "RUNNING" | "SUCCEEDED" | "PARTIAL" | "FAILED" | "CANCELLED";

interface DataTaskRow {
  task_id: string;
  task_type: DataTaskType;
  status: DataTaskStatus;
  owner_user_id: number;
  owner_name: string;
  idempotency_key: string | null;
  request_payload: string;
  actor_json: string;
  download_guard: string | null;
  skipped_count: number;
  input_file: string | null;
  output_file: string | null;
  error_file: string | null;
  progress: number;
  total_count: number;
  processed_count: number;
  success_count: number;
  failure_count: number;
  cancel_requested: boolean | number;
  worker_id: string | null;
  error_message: string | null;
  started_at: Date | string | null;
  finished_at: Date | string | null;
  expires_at: Date | string | null;
  files_cleaned_at: Date | string | null;
  create_time: Date | string;
  update_time: Date | string;
}

interface ImportPayload {
  updateSupport: boolean;
}

const exportFiltersSchema = z.object({
  userName: z.string().optional(),
  phonenumber: z.string().optional(),
  status: z.string().optional(),
  deptId: z.coerce.number().int().positive().optional(),
  beginTime: z.string().optional(),
  endTime: z.string().optional(),
  orderByColumn: z.string().optional(),
  isAsc: z.enum(["asc", "desc"]).optional()
});

class TaskCancelledError extends Error {}
class TaskAccessChanged extends ForbiddenError {}

const heartbeatMs = 20_000;
const leaseMs = 120_000;
const terminalStatuses = ["SUCCEEDED", "PARTIAL", "FAILED", "CANCELLED"];

export class DataTaskService {
  private readonly scheduled = new Set<string>();
  private cleanupTimer: NodeJS.Timeout | null = null;
  private recoveryTimer: NodeJS.Timeout | null = null;
  private readonly workerId = `${hostname()}:${process.pid}:${randomUUID()}`;

  constructor(
    private readonly deps: AppDependencies,
    private readonly files: FileService,
    private readonly users: UserService
  ) {}

  async initialize(): Promise<void> {
    await this.close();
    // Backfill only tasks that predate the shared terminal state transition.
    const legacy = await this.deps.db("sys_data_task").whereIn("status", terminalStatuses)
      .whereNull("expires_at").whereNull("files_cleaned_at").select("task_id", "finished_at", "update_time");
    for (const task of legacy) {
      const finished = new Date(task.finished_at ?? task.update_time);
      await this.deps.db("sys_data_task").where({ task_id: task.task_id }).whereNull("expires_at")
        .update({ expires_at: this.expiry(finished) });
    }
    if (this.deps.config.DATA_TASK_WORKERS_ENABLED) {
      await this.recoverPending();
      this.recoveryTimer = setInterval(() => {
        void this.recoverPending().catch((err: unknown) => this.deps.logger.error({ err }, "task recovery failed"));
      }, heartbeatMs);
      this.recoveryTimer.unref();
    }
    await this.cleanupExpired();
    this.cleanupTimer = setInterval(() => {
      void this.cleanupExpired().catch((error: unknown) => this.deps.logger.error({ err: error }, "data task cleanup failed"));
    }, this.deps.config.DATA_TASK_CLEANUP_INTERVAL_MINUTES * 60_000);
    this.cleanupTimer.unref();
  }

  // update_time is renewed by both progress writes and the independent heartbeat.
  private async recoverPending(): Promise<void> {
    const now = new Date();
    const stale = this.deps.db("sys_data_task").where({ status: "RUNNING" })
      .where("update_time", "<", new Date(now.getTime() - leaseMs));
    await stale.clone().where({ cancel_requested: true }).update(this.terminal("CANCELLED", "任务已取消"));
    await stale.where({ cancel_requested: false }).update({ status: "PENDING", worker_id: null, update_time: now });
    await this.deps.db("sys_data_task").where({ status: "PENDING", cancel_requested: true })
      .update(this.terminal("CANCELLED", "任务已取消"));
    const pending = await this.deps.db("sys_data_task").where({ status: "PENDING", cancel_requested: false }).pluck("task_id");
    for (const id of pending) this.enqueue(String(id));
  }

  async close(): Promise<void> {
    if (this.recoveryTimer) clearInterval(this.recoveryTimer);
    this.recoveryTimer = null;
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
  }

  async createImport(file: FormidableFile, updateSupport: boolean, idempotencyKey: string | undefined, actor: LoginUser): Promise<Record<string, unknown>> {
    const existing = await this.findIdempotent("USER_IMPORT", idempotencyKey, actor.userId);
    if (existing) {
      await rm(file.filepath, { force: true });
      return serializeTask(existing);
    }
    const stored = await this.files.store(file, "task-input", true);
    try {
      return await this.createTask("USER_IMPORT", { updateSupport }, idempotencyKey, actor, `/profile/${stored.relativePath}`);
    } catch (error) {
      await this.files.removeResource(stored.relativePath).catch(() => undefined);
      throw error;
    }
  }

  async createExport(input: unknown, idempotencyKey: string | undefined, actor: LoginUser): Promise<Record<string, unknown>> {
    const filters = exportFiltersSchema.parse(input ?? {});
    const existing = await this.findIdempotent("USER_EXPORT", idempotencyKey, actor.userId);
    if (existing) return serializeTask(existing);
    return this.createTask("USER_EXPORT", filters, idempotencyKey, actor, null);
  }


  async createCustomerImport(input: unknown, actor: LoginUser) {
    const id = z.uuid().parse(input);
    const existing = await this.findIdempotent("CUSTOMER_IMPORT", id, actor.userId);
    if (existing) return serializeTask(existing);
    const key = { id, domain: "customer.import", user_id: actor.userId };
    const row = await this.deps.db("rh_batch").where(key).where("expires_at", ">", Date.now()).first();
    if (!row) throw new AppError("试算已失效，请重新上传", 409);
    const stored = await this.storeData(Buffer.from(row.payload), "导入计划.txt", "task-input");
    try {
      const task = await this.createTask("CUSTOMER_IMPORT", { id }, id, actor, stored);
      const saved = await this.task(String(task.taskId));
      if (saved?.input_file !== stored) await this.files.removeResource(stored);
      await this.deps.db("rh_batch").where(key).delete();
      return task;
    } catch (err) {
      if (!await this.findIdempotent("CUSTOMER_IMPORT", id, actor.userId)) await this.files.removeResource(stored);
      throw err;
    }
  }

  async createCustomerExport(input: unknown, requestId: string | undefined, actor: LoginUser) {
    const data = customerQuerySchema.parse(input);
    const existing = await this.findIdempotent("CUSTOMER_EXPORT", requestId, actor.userId);
    if (existing) return serializeTask(existing);
    return this.createTask("CUSTOMER_EXPORT", data, requestId, actor, null);
  }

  async list(page: PageQuery, actor: LoginUser, status?: string, taskType?: string): Promise<{ rows: unknown[]; total: number }> {
    const query = this.deps.db<DataTaskRow>("sys_data_task").where({ owner_user_id: actor.userId });
    if (status) query.where("status", status);
    if (taskType) query.where("task_type", taskType);
    const count = await query.clone().clearSelect().count<{ total: number | string }>("task_id as total").first();
    const total = Number(count?.total ?? 0);
    applyOrder(query, page, { createTime: "create_time", status: "status", taskType: "task_type" }, "create_time", "desc");
    const rows = await applyPage(query, page, total);
    return { rows: rows.map(serializeTask), total };
  }

  async detail(taskId: string, actor: LoginUser): Promise<Record<string, unknown>> {
    return serializeTask(await this.ownedTask(taskId, actor));
  }

  async cancel(taskId: string, actor: LoginUser): Promise<Record<string, unknown>> {
    await this.ownedTask(taskId, actor);
    const task = this.deps.db("sys_data_task").where({ task_id: taskId, owner_user_id: actor.userId });
    // A worker may have claimed the task since the initial read.
    await task.clone().whereIn("status", ["PENDING", "RUNNING"]).update({ cancel_requested: true });
    await task.where({ status: "PENDING", cancel_requested: true }).update(this.terminal("CANCELLED", "任务已取消"));
    return serializeTask(await this.ownedTask(taskId, actor));
  }

  async download(taskId: string, kind: "output" | "error", actor: LoginUser): Promise<{ stream: NodeJS.ReadableStream; size: number; name: string }> {
    const task = await this.ownedTask(taskId, actor);
    const permission = taskPermissions[task.task_type];
    if (!permission || !matchesAny(actor.permissions, permission)) throw new ForbiddenError();
    if (task.task_type.startsWith("CUSTOMER")) await assertModule(this.deps, "customer");
    if (task.expires_at && new Date(task.expires_at).getTime() <= Date.now()) throw new NotFoundError("任务文件已过期");
    if (task.download_guard) {
      const guard = task.task_type === "CUSTOMER_EXPORT"
        ? exportGuard(await new CustomerService(this.deps).list({ ...customerQuerySchema.parse(JSON.parse(task.request_payload)),
          pageNum: undefined, pageSize: undefined }, actor, "export"))
        : await this.accessGuard(actor, permission);
      if (guard !== task.download_guard) throw new ForbiddenError("数据或授权范围已变化，请重新生成文件");
    }
    const resource = kind === "output" ? task.output_file : task.error_file;
    if (!resource) throw new NotFoundError("任务文件不存在或已过期");
    return this.files.resolveExisting(resource);
  }

  async cleanupExpired(now = new Date()): Promise<number> {
    await this.deps.db("rh_batch").where("expires_at", "<=", now.getTime()).delete();
    const tasks = await this.deps.db<DataTaskRow>("sys_data_task")
      .whereIn("status", terminalStatuses)
      .whereNotNull("expires_at").where("expires_at", "<=", now).whereNull("files_cleaned_at");
    let cleaned = 0;
    for (const task of tasks) {
      let retry = false;
      const updates: Partial<DataTaskRow> = { update_time: now };
      for (const field of ["input_file", "output_file", "error_file"] as const) {
        const resource = task[field];
        if (!resource) continue;
        try {
          await this.files.removeResource(resource);
          updates[field] = null;
        } catch (err) {
          retry = true;
          this.deps.logger.warn({ err, resource }, "expired task file cleanup failed");
        }
      }
      if (!retry) updates.files_cleaned_at = now;
      const changed = await this.deps.db("sys_data_task").where({ task_id: task.task_id }).whereNull("files_cleaned_at").update(updates);
      if (!retry && changed) cleaned++;
    }
    return cleaned;
  }

  private async createTask(type: DataTaskType, payload: object, idempotencyKey: string | undefined, actor: LoginUser, inputFile: string | null): Promise<Record<string, unknown>> {
    const now = new Date();
    const taskId = randomUUID();
    const row = {
      task_id: taskId, task_type: type, status: "PENDING", owner_user_id: actor.userId, owner_name: actor.user.user_name,
      idempotency_key: idempotencyKey || null, request_payload: JSON.stringify(payload), actor_json: JSON.stringify(safeActor(actor)), input_file: inputFile,
      progress: 0, total_count: 0, processed_count: 0, success_count: 0, failure_count: 0, cancel_requested: false,
      create_time: now, update_time: now
    };
    try {
      await this.deps.db("sys_data_task").insert(row);
    } catch (error) {
      const existing = await this.findIdempotent(type, idempotencyKey, actor.userId);
      if (existing) return serializeTask(existing);
      throw error;
    }
    if (this.deps.config.DATA_TASK_WORKERS_ENABLED) this.enqueue(taskId);
    return serializeTask((await this.task(taskId))!);
  }

  private enqueue(taskId: string): void {
    if (this.scheduled.has(taskId)) return;
    this.scheduled.add(taskId);
    this.deps.taskQueue.enqueue(`data-task:${taskId}`, async () => {
      try { await this.execute(taskId); } finally { this.scheduled.delete(taskId); }
    });
  }

  private async execute(taskId: string): Promise<void> {
    const claimed = await this.deps.db("sys_data_task").where({ task_id: taskId, status: "PENDING", cancel_requested: false }).update({
      status: "RUNNING", worker_id: this.workerId, started_at: new Date(), error_message: null, update_time: new Date()
    });
    if (!claimed) return;
    const heartbeat = setInterval(() => {
      void this.running(taskId).update({ update_time: new Date() })
        .catch((err: unknown) => this.deps.logger.warn({ err, taskId }, "task heartbeat failed"));
    }, heartbeatMs);
    heartbeat.unref();
    try {
      const task = (await this.task(taskId))!;
      const actor = await this.currentActor(task);
      const permission = taskPermissions[task.task_type];
      if (!permission || !matchesAny(actor.permissions, permission)) throw new ForbiddenError();
      if (task.task_type.startsWith("CUSTOMER")) await assertModule(this.deps, "customer");
      if (task.task_type.endsWith("IMPORT") && this.deps.enterprise && readonlyMode(this.deps.enterprise)) throw new ForbiddenError("企业已只读，导入停止");
      if (task.task_type === "CUSTOMER_IMPORT") await this.runCustomerImport(task, actor);
      else if (task.task_type === "CUSTOMER_EXPORT") await this.runCustomerExport(task, actor);
      else if (task.task_type === "USER_IMPORT") await this.runUserImport(task, actor);
      else await this.runUserExport(task, actor);
    } catch (error) {
      if (error instanceof TaskCancelledError) {
        await this.finish(taskId, "CANCELLED", "任务已取消");
      } else {
        await this.finish(taskId, "FAILED", error instanceof AppError ? error.message : "处理任务时发生错误，请联系管理员核对任务编号");
        this.deps.logger.error({ err: error, taskId }, "data task failed");
      }
    } finally {
      clearInterval(heartbeat);
    }
  }


  private async storeData(buffer: Buffer, name: string, folder: string) {
    const dir = await mkdtemp(join(tmpdir(), "rh-job-"));
    const file = join(dir, "content");
    try {
      await writeFile(file, buffer, { mode: 0o600 });
      const stored = await this.files.store(await generatedFile(file, name), folder, true);
      return "/profile/" + stored.relativePath;
    } finally { await rm(dir, { recursive: true, force: true }); }
  }

  private async runCustomerExport(task: DataTaskRow, actor: LoginUser) {
    const filters = customerQuerySchema.parse(JSON.parse(task.request_payload));
    const result = await new CustomerService(this.deps).export(filters, actor);
    await this.assertNotCancelled(task.task_id);
    await assertModule(this.deps, "customer");
    const output = await this.storeData(result.data, result.fileName, "task-output");
    await this.finish(task.task_id, "SUCCEEDED", null, {
      output_file: output, download_guard: result.guard, total_count: result.total,
      processed_count: result.total, success_count: result.total
    });
  }

  private async runCustomerImport(task: DataTaskRow, actor: LoginUser) {
    if (!task.input_file) throw new AppError("缺少试算清单");
    const stored = await this.files.resolveExisting(task.input_file);
    const raw: Buffer[] = [];
    for await (const chunk of stored.stream) raw.push(Buffer.from(chunk));
    const plan = JSON.parse(Buffer.concat(raw).toString("utf8")) as ImportPlan;
    const id = task.task_id;
    await this.running(id).update({ total_count: plan.rows.length, update_time: new Date() });
    for (const row of plan.rows) {
      if (this.deps.enterprise && readonlyMode(this.deps.enterprise)) throw new ForbiddenError("企业已只读，导入停止");
      await this.deps.db.transaction(async db => {
        await this.assertNotCancelled(id, db);
        if (await db("sys_data_task_item").where({ task_id: id, row_number: row.row }).first()) return;
        const ctx = { ...this.deps, db };
        await assertModule(ctx, "customer");
        const current = await currentActor(db, actor.userId, actor.roleIds);
        if (!matchesAny(current.permissions, taskPermissions.CUSTOMER_IMPORT)) throw new ForbiddenError("导入授权已失效");
        let status = row.kind === "skip" ? "SKIPPED" : "SUCCESS";
        let message = row.reason || (row.kind === "add" ? "已新增" : "已更新");
        try { await importOne(ctx, current, row); }
        catch (e) {
          status = "FAILURE";
          message = e instanceof AppError ? e.message : "写入失败，请核对字段";
        }
        await db("sys_data_task_item").insert({
          task_id: id, row_number: row.row, source_key: row.raw.customerName?.slice(0, 100) || "", status, message, create_time: new Date()
        });
        await incrementTask(db, id, plan.rows.length, status === "SUCCESS", status === "SKIPPED");
      });
    }
    const failures = await this.deps.db("sys_data_task_item").where({ task_id: id, status: "FAILURE" });
    const failed = new Map<number, string>(failures.map(row => [Number(row.row_number), String(row.message)]));
    let errorFile = null;
    const current = await this.currentActor(task);
    const guard = await this.accessGuard(current, taskPermissions.CUSTOMER_IMPORT);
    if (failed.size) {
      const rights = await phonePolicy(this.deps.db, current);
      const data = await importErrors(plan, failed, !!(rights.read?.all && rights.send?.all));
      errorFile = await this.storeData(data, "客户导入错误.xlsx", "task-error");
    }
    await this.finish(id, failed.size ? "PARTIAL" : "SUCCEEDED", failed.size ? "请下载错误文件并仅重试失败行" : null, {
      error_file: errorFile, download_guard: guard
    });
  }

  private async runUserImport(task: DataTaskRow, actor: LoginUser): Promise<void> {
    if (!task.input_file) throw new AppError("导入任务缺少输入文件");
    const directory = await mkdtemp(join(tmpdir(), "ruoyi-import-task-"));
    const input = join(directory, "input.xlsx");
    try {
      const stored = await this.files.resolveExisting(task.input_file);
      await pipeline(stored.stream, createWriteStream(input));
      const total = await countExcelRows(input);
      await this.running(task.task_id).update({ total_count: total, update_time: new Date() });
      const payload = JSON.parse(task.request_payload) as ImportPayload;
      const initial = await this.deps.db("sys_config").where({ config_key: "sys.user.initPassword" }).first("config_value");
      const passwordHash = await bcrypt.hash(String(initial?.config_value ?? "123456"), 10);
      const guard = await this.accessGuard(actor, taskPermissions.USER_IMPORT);
      await readExcelChunks(input, this.deps.config.DATA_TASK_CHUNK_SIZE, async (rows) => {
        for (const row of rows) {
          await this.assertNotCancelled(task.task_id);
          await this.importUserRow(task.task_id, row.rowNumber, row.value, payload.updateSupport, actor, passwordHash, total);
        }
      });
      const updated = (await this.task(task.task_id))!;
      let errorFile: string | null = null;
      if (updated.failure_count > 0) {
        await this.assertUserAccess(actor, taskPermissions.USER_IMPORT, guard);
        errorFile = await this.writeImportErrors(task.task_id);
      }
      await this.finish(task.task_id, updated.failure_count > 0 ? "PARTIAL" : "SUCCEEDED", updated.failure_count > 0 ? "导入完成，部分数据失败" : null, { error_file: errorFile, download_guard: guard });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  private async importUserRow(
    taskId: string, rowNumber: number, source: Record<string, string>, updateSupport: boolean,
    actor: LoginUser, passwordHash: string, total: number
  ): Promise<void> {
    if (await this.deps.db("sys_data_task_item").where({ task_id: taskId, row_number: rowNumber }).first()) return;
    let input: ReturnType<typeof parseImportUser> | undefined;
    try {
      const parsed = parseImportUser(source);
      input = parsed;
      await this.deps.db.transaction(async (trx) => {
        await this.assertNotCancelled(taskId, trx);
        if (await trx("sys_data_task_item").where({ task_id: taskId, row_number: rowNumber }).first()) return;
        if (this.deps.enterprise && readonlyMode(this.deps.enterprise)) throw new TaskAccessChanged("企业已只读，导入停止");
        const current = await currentActor(trx, actor.userId, actor.roleIds);
        if (!matchesAny(current.permissions, taskPermissions.USER_IMPORT)) throw new TaskAccessChanged("导入授权已失效");
        const scope = await resolveDataScope(trx, current, taskPermissions.USER_IMPORT);
        const existing = await trx("sys_user").where({ user_name: parsed.userName, del_flag: "0" }).first();
        assertImportScope(existing, parsed.deptId, current, scope);
        let message: string;
        if (!existing) {
          await assertSeat(trx, this.deps.enterprise, parsed.status);
          await assertImportUnique(trx, parsed);
          await trx("sys_user").insert({
            dept_id: parsed.deptId ?? null, user_name: parsed.userName, nick_name: parsed.nickName, email: parsed.email,
            phonenumber: parsed.phonenumber, sex: parsed.sex, avatar: "", password: passwordHash, status: parsed.status,
            del_flag: "0", create_by: actor.user.user_name, create_time: new Date(), remark: null
          });
          message = `账号 ${parsed.userName} 导入成功`;
        } else if (updateSupport) {
          if (Number(existing.user_id) === UserConstants.ADMIN_ID) throw new AppError("不允许操作超级管理员用户");
          await assertSeat(trx, this.deps.enterprise, parsed.status, existing.user_id);
          await trx("sys_user").where({ user_id: existing.user_id }).update({
            dept_id: existing.dept_id, nick_name: parsed.nickName, email: parsed.email, phonenumber: parsed.phonenumber,
            sex: parsed.sex, status: parsed.status, update_by: actor.user.user_name, update_time: new Date()
          });
          message = `账号 ${parsed.userName} 更新成功`;
        } else {
          throw new AppError(`账号 ${parsed.userName} 已存在`);
        }
        await trx("sys_data_task_item").insert({ task_id: taskId, row_number: rowNumber, source_key: parsed.userName, status: "SUCCESS", message, create_time: new Date() });
        await incrementTask(trx, taskId, total, true);
      });
    } catch (error) {
      if (error instanceof TaskCancelledError || error instanceof TaskAccessChanged || (error instanceof AppError && error.code === 401)) throw error;
      const message = error instanceof AppError ? error.message : "导入失败";
      const sourceKey = input?.userName ?? source["登录名称"] ?? source["用户账号"] ?? source.userName ?? `第${rowNumber}行`;
      await this.deps.db.transaction(async (trx) => {
        await this.assertNotCancelled(taskId, trx);
        if (await trx("sys_data_task_item").where({ task_id: taskId, row_number: rowNumber }).first()) return;
        await trx("sys_data_task_item").insert({ task_id: taskId, row_number: rowNumber, source_key: sourceKey, status: "FAILURE", message, create_time: new Date() });
        await incrementTask(trx, taskId, total, false);
      });
    }
  }

  private async runUserExport(task: DataTaskRow, actor: LoginUser): Promise<void> {
    const directory = await mkdtemp(join(tmpdir(), "ruoyi-export-task-"));
    const output = join(directory, "user-export.xlsx");
    const filters = exportFiltersSchema.parse(JSON.parse(task.request_payload));
    let processed = Number(task.processed_count);
    let total = 0;
    const guard = await this.accessGuard(actor, taskPermissions.USER_EXPORT);
    const rows = this.exportUserRows(task.task_id, actor, guard, filters, (value, count) => { processed = value; total = count; });
    try {
      await writeExcelFile(output, "用户数据", userColumns, rows);
      await this.assertNotCancelled(task.task_id);
      await this.assertUserAccess(actor, taskPermissions.USER_EXPORT, guard);
      const stored = await this.files.store(await generatedFile(output, "用户数据.xlsx"), "task-output", true);
      await this.finish(task.task_id, "SUCCEEDED", null, {
        download_guard: guard,
        output_file: `/profile/${stored.relativePath}`, total_count: total, processed_count: processed, success_count: processed
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  private async *exportUserRows(
    taskId: string,
    actor: LoginUser,
    guard: string,
    filters: z.infer<typeof exportFiltersSchema>,
    progress: (processed: number, total: number) => void
  ): AsyncGenerator<Record<string, unknown>> {
    const size = this.deps.config.DATA_TASK_CHUNK_SIZE;
    let pageNum = 1;
    let processed = 0;
    let total: number;
    do {
      await this.assertNotCancelled(taskId);
      const query: UserListQuery = { ...filters, pageNum, pageSize: size, reasonable: false };
      const current = await this.assertUserAccess(actor, taskPermissions.USER_EXPORT, guard);
      const result = await this.users.list(query, current, taskPermissions.USER_EXPORT);
      total = result.total;
      if (pageNum === 1) await this.running(taskId).update({ total_count: total, update_time: new Date() });
      for (const value of result.rows as Array<Record<string, unknown>>) {
        yield {
          ...value,
          deptName: (value.dept as Record<string, unknown> | undefined)?.deptName ?? "",
          deptLeader: (value.dept as Record<string, unknown> | undefined)?.leader ?? ""
        };
      }
      processed += result.rows.length;
      progress(processed, total);
      await this.running(taskId).update({
        processed_count: processed, success_count: processed, progress: taskProgress(processed, total), update_time: new Date()
      });
      pageNum += 1;
      if (result.rows.length === 0) break;
    } while (processed < total);
  }

  private async writeImportErrors(taskId: string): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), "ruoyi-import-errors-"));
    const output = join(directory, "import-errors.xlsx");
    try {
      const items = await this.deps.db("sys_data_task_item").where({ task_id: taskId, status: "FAILURE" }).orderBy("row_number");
      await writeExcelFile(output, "导入错误", [
        { header: "Excel行号", key: "rowNumber", type: "numeric" },
        { header: "登录名称", key: "sourceKey" },
        { header: "错误信息", key: "message", width: 60 }
      ], items.map((item) => toCamel<Record<string, unknown>>(item)));
      const stored = await this.files.store(await generatedFile(output, "用户导入错误.xlsx"), "task-error", true);
      return `/profile/${stored.relativePath}`;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  private running(taskId: string, db: Knex = this.deps.db) {
    return db("sys_data_task").where({ task_id: taskId, status: "RUNNING", worker_id: this.workerId });
  }

  private expiry(finished: Date): Date {
    return new Date(finished.getTime() + this.deps.config.DATA_TASK_RETENTION_HOURS * 3_600_000);
  }

  private terminal(status: DataTaskStatus, errorMessage: string | null) {
    const now = new Date();
    return {
      status, progress: 100, worker_id: null, error_message: errorMessage,
      finished_at: now, expires_at: this.expiry(now), update_time: now
    };
  }

  private async finish(taskId: string, status: DataTaskStatus, errorMessage: string | null, result: Partial<DataTaskRow> = {}): Promise<void> {
    const changed = await this.running(taskId).where({ cancel_requested: false })
      .update({ ...result, ...this.terminal(status, errorMessage) });
    if (changed) return;
    await this.running(taskId).where({ cancel_requested: true }).update(this.terminal("CANCELLED", "任务已取消"));
    // A late result from a cancelled or superseded worker must never replace the current output.
    const orphan = result.output_file ?? result.error_file;
    if (orphan) await this.files.removeResource(orphan);
  }

  private async assertNotCancelled(taskId: string, trx?: Knex.Transaction): Promise<void> {
    const query = this.running(taskId, trx).where({ cancel_requested: false });
    // Hold ownership through the user change, item insertion and progress write.
    if (trx) query.forUpdate();
    if (!(await query.first("task_id"))) throw new TaskCancelledError("任务已取消或已被接管");
  }

  private async currentActor(task: DataTaskRow): Promise<LoginUser> {
    const actor = JSON.parse(task.actor_json) as LoginUser;
    return currentActor(this.deps.db, task.owner_user_id, actor.roleIds);
  }

  private async assertUserAccess(actor: LoginUser, permission: string, guard: string) {
    const current = await currentActor(this.deps.db, actor.userId, actor.roleIds);
    if (!matchesAny(current.permissions, permission) || await this.accessGuard(current, permission) !== guard) {
      throw new TaskAccessChanged("执行期间授权范围发生变化，请重新发起任务");
    }
    return current;
  }

  private async accessGuard(actor: LoginUser, permission: string) {
    const scope = await resolveDataScope(this.deps.db, actor, permission);
    const rights = permission.startsWith("business:customer") ? await phonePolicy(this.deps.db, actor) : undefined;
    return createHash("sha256").update(JSON.stringify([actor.deptId, [...actor.permissions].sort(),
      scope, rights?.read, rights?.send])).digest("hex");
  }

  private async ownedTask(taskId: string, actor: LoginUser): Promise<DataTaskRow> {
    const task = await this.deps.db<DataTaskRow>("sys_data_task").where({ task_id: taskId, owner_user_id: actor.userId }).first();
    if (!task) throw new NotFoundError("任务不存在");
    return task;
  }

  private task(taskId: string): Promise<DataTaskRow | undefined> {
    return this.deps.db<DataTaskRow>("sys_data_task").where({ task_id: taskId }).first();
  }

  private async findIdempotent(type: DataTaskType, key: string | undefined, ownerUserId: number): Promise<DataTaskRow | undefined> {
    if (!key) return undefined;
    if (key.length > 100) throw new ValidationError("幂等键长度不能超过100个字符");
    return this.deps.db<DataTaskRow>("sys_data_task").where({ task_type: type, idempotency_key: key, owner_user_id: ownerUserId }).first();
  }
}

async function generatedFile(path: string, originalFilename: string): Promise<FormidableFile> {
  const info = await stat(path);
  return {
    filepath: path, originalFilename, newFilename: originalFilename, mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size: info.size, mtime: new Date(), hashAlgorithm: false, toJSON: () => ({})
  } as unknown as FormidableFile;
}

async function incrementTask(trx: Knex.Transaction, taskId: string, total: number, success: boolean, skipped = false): Promise<void> {
  const current = await trx("sys_data_task").where({ task_id: taskId }).first("processed_count");
  const processed = Number(current?.processed_count ?? 0) + 1;
  const update = skipped ? { skipped_count: trx.raw("skipped_count + 1") } : success ? { success_count: trx.raw("success_count + 1") } : { failure_count: trx.raw("failure_count + 1") };
  await trx("sys_data_task").where({ task_id: taskId }).update({ ...update, processed_count: processed, progress: taskProgress(processed, total), update_time: new Date() });
}

function taskProgress(processed: number, total: number): number {
  return total <= 0 ? 0 : Math.min(99, Math.floor(processed / total * 100));
}

function safeActor(actor: LoginUser): LoginUser {
  return { ...actor, token: "", user: { ...actor.user, password: "" } };
}

function serializeTask(row: DataTaskRow): Record<string, unknown> {
  const value = toCamel<Record<string, unknown>>(row);
  delete value.requestPayload;
  delete value.actorJson;
  delete value.workerId;
  delete value.downloadGuard;
  delete value.inputFile;
  delete value.outputFile;
  delete value.errorFile;
  value.hasInputFile = Boolean(row.input_file);
  value.hasOutputFile = Boolean(row.output_file);
  value.hasErrorFile = Boolean(row.error_file);
  return value;
}

function parseImportUser(source: Record<string, string>): {
  userName: string; nickName: string; deptId?: number; email: string; phonenumber: string; sex: string; status: string;
} {
  const userName = (source["登录名称"] || source["用户账号"] || source.userName || "").trim();
  const nickName = (source["用户名称"] || source["用户昵称"] || source.nickName || userName).trim();
  if (!userName) throw new ValidationError("用户账号不能为空");
  if (userName.length > 30) throw new ValidationError("用户账号长度不能超过30个字符");
  if (nickName.length > 30) throw new ValidationError("用户昵称长度不能超过30个字符");
  const deptValue = source["部门编号"] || source["部门ID"] || source.deptId;
  const parsedDept = Number(deptValue);
  const deptId = Number.isInteger(parsedDept) && parsedDept > 0 ? parsedDept : undefined;
  const email = (source["用户邮箱"] || source["邮箱"] || source.email || "").trim();
  const phonenumber = (source["手机号码"] || source.phonenumber || "").trim();
  if (email.length > 50) throw new ValidationError("邮箱长度不能超过50个字符");
  if (phonenumber.length > 11) throw new ValidationError("手机号码长度不能超过11个字符");
  return {
    userName, nickName, ...(deptId ? { deptId } : {}), email, phonenumber,
    sex: normalizeSex(source["用户性别"] || source["性别"] || source.sex),
    status: normalizeStatus(source["账号状态"] || source["状态"] || source.status)
  };
}

function assertImportScope(existing: Record<string, unknown> | undefined, deptId: number | undefined, actor: LoginUser, scope: DataScopeResult): void {
  if (scope.all) return;
  if (existing) {
    const existingDept = existing.dept_id === null ? null : Number(existing.dept_id);
    if (scope.departmentIds.includes(existingDept ?? -1) || (scope.self && Number(existing.user_id) === actor.userId)) return;
    throw new ForbiddenError("没有权限访问用户数据！");
  }
  if (deptId !== undefined && scope.departmentIds.includes(deptId)) return;
  throw new ForbiddenError("没有权限访问部门数据！");
}

async function assertImportUnique(trx: Knex.Transaction, input: { userName: string; email: string; phonenumber: string }): Promise<void> {
  for (const [field, value, message] of [
    ["user_name", input.userName, `新增用户'${input.userName}'失败，登录账号已存在`],
    ["phonenumber", input.phonenumber, `新增用户'${input.userName}'失败，手机号码已存在`],
    ["email", input.email, `新增用户'${input.userName}'失败，邮箱账号已存在`]
  ] as const) {
    if (value && await trx("sys_user").where(field, value).where({ del_flag: "0" }).first()) throw new AppError(message);
  }
}

function normalizeSex(value: string | undefined): "0" | "1" | "2" {
  if (value === "女" || value === "1") return "1";
  if (value === "未知" || value === "2") return "2";
  return "0";
}

function normalizeStatus(value: string | undefined): "0" | "1" { return value === "停用" || value === "1" ? "1" : "0"; }
