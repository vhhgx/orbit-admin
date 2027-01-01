import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { FileService } from "../src/modules/common/file.service.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";
import { readExcel } from "../src/shared/excel.js";

describe("asynchronous import and export tasks", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let adminToken: string;
  let ryToken: string;
  let profilePath: string;
  const auth = (token = adminToken) => ({ Authorization: `Bearer ${token}` });

  beforeEach(async () => {
    profilePath = await mkdtemp(join(tmpdir(), "ruoyi-data-task-"));
    deps = await createTestDependencies({
      CAPTCHA_ENABLED: "false", PROFILE_PATH: profilePath, DATA_TASK_CHUNK_SIZE: "10",
      DATA_TASK_RETENTION_HOURS: "1", DATA_TASK_CLEANUP_INTERVAL_MINUTES: "60"
    });
    http = request(createApp(deps).callback());
    adminToken = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
    ryToken = (await http.post("/login").send({ username: "ry", password: "admin123" })).body.token;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await closeTestDependencies(deps);
    await rm(profilePath, { recursive: true, force: true });
  });

  it("creates an idempotent export, applies owner isolation and preserves data scope", async () => {
    const created = await http.post("/system/dataTask/user/export").set(auth(ryToken)).set("Idempotency-Key", "ry-export-1").send({});
    expect(created.body).toMatchObject({ code: 200, data: { taskId: expect.any(String), taskType: "USER_EXPORT" } });
    const taskId = created.body.data.taskId as string;
    const repeated = await http.post("/system/dataTask/user/export").set(auth(ryToken)).set("Idempotency-Key", "ry-export-1").send({});
    expect(repeated.body.data.taskId).toBe(taskId);
    expect(await deps.db("sys_data_task").where({ owner_user_id: 2, idempotency_key: "ry-export-1" })).toHaveLength(1);

    await deps.taskQueue.drain();
    const detail = await http.get(`/system/dataTask/${taskId}`).set(auth(ryToken));
    expect(detail.body).toMatchObject({ code: 200, data: { status: "SUCCEEDED", progress: 100, totalCount: 1, hasOutputFile: true } });
    expect((await http.get(`/system/dataTask/${taskId}`).set(auth())).body).toMatchObject({ code: 404 });

    const downloaded = await http.get(`/system/dataTask/${taskId}/download?kind=output`).set(auth(ryToken));
    expect(downloaded.headers["content-type"]).toContain("application/octet-stream");
    const rows = await readExcel(downloaded.body);
    expect(rows.map((row) => row["登录名称"])).toEqual(["ry"]);

    const listed = await http.get("/system/dataTask/list?pageNum=1&pageSize=10").set(auth(ryToken));
    expect(listed.body).toMatchObject({ code: 200, total: 1, rows: [expect.objectContaining({ taskId, status: "SUCCEEDED" })] });
  });

  it("stops before the next import row if an operator is disabled during a chunk", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("用户数据");
    sheet.addRow(["部门编号", "登录名称"]);
    sheet.addRow([103, "first_async"]);
    sheet.addRow([103, "second_async"]);
    if (deps.config.DB_CLIENT === "mysql2") {
      await deps.db.raw(`CREATE TRIGGER revoke_operator AFTER INSERT ON sys_user FOR EACH ROW
        BEGIN IF NEW.user_name='first_async' THEN
          INSERT INTO rh_identity (user_id, disabled, epoch, updated_at) VALUES (1, 1, 1, UNIX_TIMESTAMP() * 1000);
        END IF; END`);
    } else await deps.db.raw(`CREATE TRIGGER revoke_operator AFTER INSERT ON sys_user WHEN NEW.user_name = 'first_async'
      BEGIN UPDATE sys_user SET status = '1' WHERE user_id = 1; END;`);
    const created = await http.post("/system/dataTask/user/import").set(auth()).field("updateSupport", "false")
      .attach("file", Buffer.from(await workbook.xlsx.writeBuffer()), "users.xlsx");
    expect(created.body.code).toBe(200);
    await deps.taskQueue.drain();
    const result = await deps.db("sys_data_task").where("task_id", created.body.data.taskId).first();
    expect(result).toMatchObject({ status: "FAILED", success_count: 1, processed_count: 1 });
    expect(result.error_message).toContain("停用");
    expect(await deps.db("sys_user").where("user_name", "second_async")).toHaveLength(0);
  });

  it("imports in chunks, records row errors and does not duplicate successful rows on retry", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("用户数据");
    sheet.addRow(["部门编号", "登录名称", "用户名称", "用户邮箱", "手机号码", "用户性别", "账号状态"]);
    sheet.addRow([103, "async_user", "异步用户", "async@example.com", "13800000009", "男", "正常"]);
    sheet.addRow([103, "admin", "重复管理员", "", "", "男", "正常"]);
    sheet.addRow([103, "", "缺少账号", "", "", "未知", "正常"]);
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());

    const created = await http.post("/system/dataTask/user/import").set(auth()).set("Idempotency-Key", "user-import-1")
      .field("updateSupport", "false").attach("file", bytes, "users.xlsx");
    expect(created.body).toMatchObject({ code: 200, data: { taskId: expect.any(String) } });
    const taskId = created.body.data.taskId as string;
    await deps.taskQueue.drain();

    const detail = await http.get(`/system/dataTask/${taskId}`).set(auth());
    expect(detail.body).toMatchObject({
      code: 200,
      data: { status: "PARTIAL", totalCount: 3, processedCount: 3, successCount: 1, failureCount: 2, hasErrorFile: true }
    });
    expect(await deps.db("sys_user").where({ user_name: "async_user", del_flag: "0" })).toHaveLength(1);
    expect(await deps.db("sys_data_task_item").where({ task_id: taskId })).toHaveLength(3);

    const errors = await http.get(`/system/dataTask/${taskId}/download?kind=error`).set(auth());
    const errorRows = await readExcel(errors.body);
    expect(errorRows).toHaveLength(2);
    expect(errorRows.map((row) => row["错误信息"])).toEqual(expect.arrayContaining([expect.stringContaining("已存在"), expect.stringContaining("不能为空")]));

    const repeated = await http.post("/system/dataTask/user/import").set(auth()).set("Idempotency-Key", "user-import-1")
      .field("updateSupport", "false").attach("file", bytes, "users.xlsx");
    expect(repeated.body.data.taskId).toBe(taskId);
    await deps.taskQueue.drain();
    expect(await deps.db("sys_user").where({ user_name: "async_user", del_flag: "0" })).toHaveLength(1);
    expect(await deps.db("sys_data_task_item").where({ task_id: taskId })).toHaveLength(3);

    await deps.db("sys_data_task").where({ task_id: taskId }).update({ status: "PENDING", worker_id: null, finished_at: null, progress: 50 });
    await deps.dataTaskService!.initialize();
    await deps.taskQueue.drain();
    expect(await deps.db("sys_user").where({ user_name: "async_user", del_flag: "0" })).toHaveLength(1);
    expect(await deps.db("sys_data_task_item").where({ task_id: taskId })).toHaveLength(3);
    expect(await deps.db("sys_data_task").where({ task_id: taskId }).first()).toMatchObject({ status: "PARTIAL", success_count: 1, failure_count: 2 });
  });

  it("cancels pending tasks and recovers an interrupted running task", async () => {
    deps.config.DATA_TASK_WORKERS_ENABLED = false;
    const cancelled = await http.post("/system/dataTask/user/export").set(auth()).set("Idempotency-Key", "cancel-export").send({});
    const cancelledId = cancelled.body.data.taskId as string;
    const cancellation = await http.put(`/system/dataTask/${cancelledId}/cancel`).set(auth());
    expect(cancellation.body).toMatchObject({ code: 200, data: { status: "CANCELLED", progress: 100 } });

    const interrupted = await http.post("/system/dataTask/user/export").set(auth()).set("Idempotency-Key", "recover-export").send({});
    const interruptedId = interrupted.body.data.taskId as string;
    await deps.db("sys_data_task").where({ task_id: interruptedId }).update({ status: "RUNNING", worker_id: "dead-instance", started_at: new Date(0), update_time: new Date(0) });
    deps.config.DATA_TASK_WORKERS_ENABLED = true;
    await deps.dataTaskService!.initialize();
    await deps.taskQueue.drain();
    expect(await deps.db("sys_data_task").where({ task_id: interruptedId }).first()).toMatchObject({ status: "SUCCEEDED", worker_id: null, progress: 100 });
  });

  it("leaves a live worker alone and only reclaims a stale job when workers are enabled", async () => {
    deps.config.DATA_TASK_WORKERS_ENABLED = false;
    const response = await http.post("/system/dataTask/user/export").set(auth()).send({});
    const id = response.body.data.taskId;
    const task = () => deps.db("sys_data_task").where({ task_id: id });
    await task().update({ status: "RUNNING", worker_id: "live", started_at: new Date(0), update_time: new Date() });
    deps.config.DATA_TASK_WORKERS_ENABLED = true;
    await deps.dataTaskService!.initialize();
    await deps.taskQueue.drain();
    expect(await task().first()).toMatchObject({ status: "RUNNING", worker_id: "live" });
    const result = await http.put("/system/dataTask/" + id + "/cancel").set(auth());
    expect(result.body.data.status).toBe("RUNNING");
    await task().update({ update_time: new Date(0) });
    deps.config.DATA_TASK_WORKERS_ENABLED = false;
    await deps.dataTaskService!.initialize();
    expect((await task().first()).status).toBe("RUNNING");
    deps.config.DATA_TASK_WORKERS_ENABLED = true;
    await deps.dataTaskService!.initialize();
    expect(await task().first()).toMatchObject({ status: "CANCELLED", worker_id: null, expires_at: expect.anything() });
  });

  it("discards a late export when a different worker has taken ownership", async () => {
    const store = FileService.prototype.store;
    vi.spyOn(FileService.prototype, "store").mockImplementationOnce(async function (this: FileService, ...args) {
      const file = await store.apply(this, args);
      await deps.db("sys_data_task").where({ status: "RUNNING" }).update({ worker_id: "successor" });
      return file;
    });
    const result = await http.post("/system/dataTask/user/export").set(auth()).send({});
    await deps.taskQueue.drain();
    const row = await deps.db("sys_data_task").where({ task_id: result.body.data.taskId }).first();
    expect(row).toMatchObject({ status: "RUNNING", worker_id: "successor", output_file: null });
  });

  it("expires cancelled inputs, backfills old cancellations and retries failed file deletion", async () => {
    deps.config.DATA_TASK_WORKERS_ENABLED = false;
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("用户数据").addRow(["登录名称"]);
    const created = await http.post("/system/dataTask/user/import").set(auth())
      .attach("file", Buffer.from(await workbook.xlsx.writeBuffer()), "cancel.xlsx");
    const taskId = created.body.data.taskId;
    const task = () => deps.db("sys_data_task").where({ task_id: taskId });
    await http.put("/system/dataTask/" + taskId + "/cancel").set(auth());
    const cancelled = await task().first();
    expect(cancelled).toMatchObject({ status: "CANCELLED", expires_at: expect.anything() });
    await task().update({ expires_at: null });
    await deps.dataTaskService!.initialize();
    expect((await task().first()).expires_at).not.toBeNull();
    const future = new Date(Date.now() + 7_200_000);
    const files = new FileService(deps.config);
    vi.spyOn(FileService.prototype, "removeResource").mockRejectedValueOnce(new Error("temporary storage outage"));
    expect(await deps.dataTaskService!.cleanupExpired(future)).toBe(0);
    expect(await task().first()).toMatchObject({ files_cleaned_at: null, input_file: cancelled.input_file });
    expect(await files.exists(cancelled.input_file)).toBe(true);
    expect(await deps.dataTaskService!.cleanupExpired(future)).toBe(1);
    expect(await files.exists(cancelled.input_file)).toBe(false);
    expect((await task().first()).files_cleaned_at).not.toBeNull();
  });

  it("removes expired task files but retains task history", async () => {
    const created = await http.post("/system/dataTask/user/export").set(auth()).send({ userName: "admin" });
    const taskId = created.body.data.taskId as string;
    await deps.taskQueue.drain();
    const before = await deps.db("sys_data_task").where({ task_id: taskId }).first();
    expect(before.output_file).toEqual(expect.any(String));
    const files = new FileService(deps.config);
    expect(await files.exists(before.output_file)).toBe(true);

    await deps.db("sys_data_task").where({ task_id: taskId }).update({ expires_at: new Date(Date.now() - 1_000) });
    expect(await deps.dataTaskService!.cleanupExpired()).toBe(1);
    const after = await deps.db("sys_data_task").where({ task_id: taskId }).first();
    expect(after).toMatchObject({ status: "SUCCEEDED", output_file: null });
    expect(after.files_cleaned_at).not.toBeNull();
    expect(await files.exists(before.output_file)).toBe(false);
  });
});
