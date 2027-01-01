import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { JobScheduler } from "../src/modules/monitor/job-scheduler.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("scheduled job management", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let token: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    http = request(createApp(deps).callback());
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
  });
  afterEach(async () => closeTestDependencies(deps));

  it("isolates a rehearsal from live scheduling, sessions and integrations while preserving readable definitions", async () => {
    const copy = await createTestDependencies({
      REHEARSAL_MODE: "true", SCHEDULER_STORE: "jdbc", CACHE_DRIVER: "redis", CAPTCHA_ENABLED: "false",
      WORK_WEBHOOK_URL: "https://receiver.example.test", OIDC_ISSUER: "https://issuer.example.test",
      BILLING_WEBHOOK_SECRET: "sample", OTEL_ENABLED: "true"
    });
    try {
      const api = request(createApp(copy).callback());
      expect(copy.config).toMatchObject({ CACHE_DRIVER: "memory", WORK_WEBHOOK_URL: "", BILLING_WEBHOOK_SECRET: "", OTEL_ENABLED: false, OIDC_ISSUER: "" });
      const headers = { Authorization: "Bearer " + (await api.post("/login").send({ username: "admin", password: "admin123" })).body.token };
      expect((await api.get("/atelier/context").set(headers)).body.data.rehearsal).toBe(true);
      await copy.jobScheduler!.initialize();
      expect(copy.jobScheduler!.isScheduled(1)).toBe(false);
      expect((await api.get("/monitor/job/list").set(headers)).body.total).toBe(3);
      for (const action of ["run", "changeStatus"]) {
        const response = await api.put("/monitor/job/" + action).set(headers).send({ jobId: 1, jobGroup: "DEFAULT", status: "1" });
        expect(response.body.code).toBe(403);
      }
      expect(await copy.db("sys_job_log")).toHaveLength(0);
      expect(await copy.db("QRTZ_JOB_DETAILS")).toHaveLength(0);
    } finally { await closeTestDependencies(copy); }
  });

  it("validates target allowlists and Quartz-style cron expressions", async () => {
    const remote = await http.post("/monitor/job").set(auth()).send({
      jobName: "危险任务", jobGroup: "DEFAULT", invokeTarget: "http://example.com", cronExpression: "0/10 * * * * ?", status: "1"
    });
    expect(remote.body.msg).toContain("目标字符串不允许'http(s)'调用");
    const unknown = await http.post("/monitor/job").set(auth()).send({
      jobName: "未知任务", jobGroup: "DEFAULT", invokeTarget: "other.run", cronExpression: "0/10 * * * * ?", status: "1"
    });
    expect(unknown.body.msg).toContain("目标字符串不在白名单内");
    const invalidCron = await http.post("/monitor/job").set(auth()).send({
      jobName: "错误表达式", jobGroup: "DEFAULT", invokeTarget: "ryTask.ryNoParams", cronExpression: "bad cron", status: "1"
    });
    expect(invalidCron.body.msg).toContain("Cron表达式");
  });

  it("creates, runs, schedules, pauses, and deletes a safe task with execution logs", async () => {
    const created = await http.post("/monitor/job").set(auth()).send({
      jobName: "测试任务", jobGroup: "DEFAULT", invokeTarget: "ryTask.ryParams('hello')",
      cronExpression: "*/1 * * * * *", misfirePolicy: "3", concurrent: "1", status: "1"
    });
    expect(created.body.code).toBe(200);
    const job = await deps.db("sys_job").where({ job_name: "测试任务" }).first();
    const jobId = Number(job.job_id);
    const detail = await http.get(`/monitor/job/${jobId}`).set(auth());
    expect(detail.body.data.nextValidTime).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

    expect((await http.put("/monitor/job/run").set(auth()).send({ jobId, jobGroup: "WRONG" })).body.msg).toBe("任务不存在或已过期！");
    expect((await http.put("/monitor/job/run").set(auth()).send({ jobId: 999999, jobGroup: "DEFAULT" })).body.msg).toBe("任务不存在或已过期！");
    expect((await http.put("/monitor/job/run").set(auth()).send({ jobId, jobGroup: "DEFAULT" })).body.code).toBe(200);
    expect(await deps.db("sys_job_log").where({ job_name: "测试任务", status: "0" }).first()).toBeTruthy();

    await http.put("/monitor/job/changeStatus").set(auth()).send({ jobId, status: "0" });
    expect(deps.jobScheduler?.isScheduled(jobId)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await http.put("/monitor/job/changeStatus").set(auth()).send({ jobId, status: "1" });
    expect(deps.jobScheduler?.isScheduled(jobId)).toBe(false);
    const logs = await http.get("/monitor/jobLog/list?jobName=测试任务").set(auth());
    expect(logs.body.total).toBeGreaterThanOrEqual(2);
    expect(logs.body.rows[0]).toMatchObject({ jobName: "测试任务", status: "0" });

    const exported = await http.post("/monitor/job/export").set(auth());
    expect(exported.headers["content-type"]).toContain("application/vnd.openxmlformats");
    expect((await http.delete("/monitor/jobLog/clean").set(auth())).body.code).toBe(200);
    expect((await http.get(`/monitor/jobLog/list?jobName=${encodeURIComponent("测试任务")}`).set(auth())).body.total).toBe(0);
    expect((await http.delete(`/monitor/job/${jobId}`).set(auth())).body.code).toBe(200);
    expect(await deps.db("sys_job").where({ job_id: jobId }).first()).toBeUndefined();
    expect(deps.jobScheduler?.isScheduled(jobId)).toBe(false);
  });

  it("rebuilds RAM schedules without inventing misfires and restores consistency after scheduling failure", async () => {
    const cron = "0 0 0 1 1 *";
    await deps.db("sys_job").where({ job_id: 1 }).update({ status: "0", misfire_policy: "1", cron_expression: cron });
    await deps.db("sys_job").where({ job_id: 2 }).update({ status: "0", misfire_policy: "2", cron_expression: cron });
    await deps.db("sys_job").where({ job_id: 3 }).update({ status: "0", misfire_policy: "3", cron_expression: cron });
    await deps.jobScheduler?.initialize();

    const count = await deps.db("sys_job_log").whereIn("job_name", ["系统默认（无参）", "系统默认（有参）", "系统默认（多参）"])
      .count<{ total: number | string }>("job_log_id as total").first();
    expect(Number(count?.total ?? 0)).toBe(0);
    expect([1, 2, 3].every((jobId) => deps.jobScheduler?.isScheduled(jobId))).toBe(true);

    const scheduler = deps.jobScheduler!;
    const failure = vi.spyOn(scheduler, "schedule").mockRejectedValueOnce(new Error("schedule failed"));
    const response = await http.post("/monitor/job").set(auth()).send({
      jobName: "回滚任务", jobGroup: "DEFAULT", invokeTarget: "ryTask.ryNoParams",
      cronExpression: cron, misfirePolicy: "3", concurrent: "1", status: "0"
    });
    expect(response.body.code).toBe(500);
    expect(await deps.db("sys_job").where({ job_name: "回滚任务" }).first()).toBeUndefined();
    failure.mockRestore();
  });

  it("persists Quartz state and applies misfire policy after a JDBC-mode restart", async () => {
    await closeTestDependencies(deps);
    deps = await createTestDependencies({
      CAPTCHA_ENABLED: "false",
      SCHEDULER_STORE: "jdbc",
      SCHEDULER_MISFIRE_THRESHOLD_MS: "0"
    });
    http = request(createApp(deps).callback());
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
    const cron = "0 0 0 1 1 *";
    await deps.db("sys_job").where({ job_id: 1 }).update({ status: "0", misfire_policy: "1", cron_expression: cron });
    await deps.db("sys_job").where({ job_id: 2 }).update({ status: "0", misfire_policy: "2", cron_expression: cron });
    await deps.db("sys_job").where({ job_id: 3 }).update({ status: "0", misfire_policy: "3", cron_expression: cron });
    await deps.jobScheduler?.initialize();
    await deps.jobScheduler?.close();

    await deps.db("QRTZ_TRIGGERS").whereIn("trigger_name", ["TASK_CLASS_NAME1", "TASK_CLASS_NAME2", "TASK_CLASS_NAME3"])
      .update({ next_fire_time: Date.now() - 1000, trigger_state: "WAITING" });
    const restarted = new JobScheduler(deps);
    deps.jobScheduler = restarted;
    await restarted.initialize();

    const quartzTables = [
      "QRTZ_JOB_DETAILS", "QRTZ_TRIGGERS", "QRTZ_SIMPLE_TRIGGERS", "QRTZ_CRON_TRIGGERS",
      "QRTZ_BLOB_TRIGGERS", "QRTZ_CALENDARS", "QRTZ_PAUSED_TRIGGER_GRPS", "QRTZ_FIRED_TRIGGERS",
      "QRTZ_SCHEDULER_STATE", "QRTZ_LOCKS", "QRTZ_SIMPROP_TRIGGERS"
    ];
    expect(await Promise.all(quartzTables.map((table) => deps.db.schema.hasTable(table)))).toEqual(quartzTables.map(() => true));
    expect(await deps.db("QRTZ_JOB_DETAILS")).toHaveLength(3);
    expect(await deps.db("QRTZ_CRON_TRIGGERS")).toHaveLength(3);
    const logs = await deps.db("sys_job_log").select("job_name");
    expect(logs.filter((row) => row.job_name === "系统默认（无参）")).toHaveLength(1);
    expect(logs.filter((row) => row.job_name === "系统默认（有参）")).toHaveLength(1);
    expect(logs.filter((row) => row.job_name === "系统默认（多参）")).toHaveLength(0);
    expect(await deps.db("QRTZ_SCHEDULER_STATE").where({ instance_name: restarted.instanceId }).first()).toBeTruthy();
    expect(await deps.db("QRTZ_FIRED_TRIGGERS")).toHaveLength(0);

    await deps.db("sys_job_log").delete();
    const peer = new JobScheduler(deps);
    await peer.initialize();
    await deps.db("QRTZ_TRIGGERS").where({ trigger_name: "TASK_CLASS_NAME1" })
      .update({ next_fire_time: Date.now() - 1000, trigger_state: "WAITING" });
    const record = await deps.db("sys_job").where({ job_id: 1 }).first();
    await Promise.all([restarted.execute(record, true), peer.execute(record, true)]);
    expect(await deps.db("sys_job_log").where({ job_name: "系统默认（无参）" })).toHaveLength(1);
    expect(await deps.db("QRTZ_FIRED_TRIGGERS")).toHaveLength(0);
    await peer.close();
  });
});
