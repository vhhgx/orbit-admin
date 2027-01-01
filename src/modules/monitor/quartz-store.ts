import { randomUUID } from "node:crypto";
import type { Knex } from "knex";
import type { AppDependencies } from "../../types.js";
import type { JobRecord } from "./job-scheduler.js";

const SCHEDULER_NAME = "RuoyiScheduler";
const TASK_PREFIX = "TASK_CLASS_NAME";
const TRIGGER_LOCK = "TRIGGER_ACCESS";
const STATE_LOCK = "STATE_ACCESS";

export interface FiredExecution {
  entryId: string;
  scheduledTime: number;
}

export class QuartzStore {
  readonly instanceId: string;

  constructor(private readonly deps: AppDependencies, instanceId = `${process.pid}-${randomUUID().replaceAll("-", "")}`) {
    this.instanceId = instanceId.slice(0, 200);
  }

  async initialize(records: JobRecord[], nextFireTime: (record: JobRecord) => number | null): Promise<Map<number, number | null>> {
    await this.ensureLocks();
    await this.recoverFailedInstances();
    await this.checkIn();

    const previous = new Map<number, number | null>();
    const triggers = await this.deps.db("QRTZ_TRIGGERS")
      .where({ sched_name: SCHEDULER_NAME })
      .select("trigger_name", "next_fire_time");
    for (const trigger of triggers) {
      const jobId = parseJobId(String(trigger.trigger_name));
      if (jobId !== null) previous.set(jobId, trigger.next_fire_time === null ? null : Number(trigger.next_fire_time));
    }

    const activeIds = new Set(records.map((record) => Number(record.job_id)));
    const details = await this.deps.db("QRTZ_JOB_DETAILS").where({ sched_name: SCHEDULER_NAME }).pluck("job_name");
    for (const value of details) {
      const jobId = parseJobId(String(value));
      if (jobId !== null && !activeIds.has(jobId)) await this.remove(jobId);
    }
    for (const record of records) await this.upsert(record, nextFireTime(record));
    return previous;
  }

  async checkIn(): Promise<void> {
    const row = {
      sched_name: SCHEDULER_NAME,
      instance_name: this.instanceId,
      last_checkin_time: Date.now(),
      checkin_interval: this.deps.config.SCHEDULER_CLUSTER_CHECKIN_MS
    };
    await this.deps.db("QRTZ_SCHEDULER_STATE").insert(row)
      .onConflict(["sched_name", "instance_name"])
      .merge({ last_checkin_time: row.last_checkin_time, checkin_interval: row.checkin_interval });
  }

  async upsert(record: JobRecord, nextFireTime: number | null): Promise<void> {
    const jobName = key(record.job_id);
    const group = record.job_group;
    const triggerState = record.status === "0" && nextFireTime !== null ? "WAITING" : "PAUSED";
    const data = Buffer.from(JSON.stringify(record));
    await this.deps.db.transaction(async (trx) => {
      await this.lock(trx, TRIGGER_LOCK);
      await this.removeOtherGroups(trx, jobName, group);
      await trx("QRTZ_JOB_DETAILS").insert({
        sched_name: SCHEDULER_NAME, job_name: jobName, job_group: group,
        description: record.job_name, job_class_name: record.concurrent === "0" ? "QuartzJobExecution" : "QuartzDisallowConcurrentExecution",
        is_durable: "0", is_nonconcurrent: record.concurrent === "1" ? "1" : "0", is_update_data: "0",
        requests_recovery: "0", job_data: data
      }).onConflict(["sched_name", "job_name", "job_group"]).merge({
        description: record.job_name,
        job_class_name: record.concurrent === "0" ? "QuartzJobExecution" : "QuartzDisallowConcurrentExecution",
        is_nonconcurrent: record.concurrent === "1" ? "1" : "0", job_data: data
      });
      await trx("QRTZ_TRIGGERS").insert({
        sched_name: SCHEDULER_NAME, trigger_name: jobName, trigger_group: group, job_name: jobName, job_group: group,
        description: record.job_name, next_fire_time: nextFireTime, prev_fire_time: -1, priority: 5,
        trigger_state: triggerState, trigger_type: "CRON", start_time: Date.now(), end_time: null,
        calendar_name: null, misfire_instr: misfireInstruction(record.misfire_policy), job_data: null
      }).onConflict(["sched_name", "trigger_name", "trigger_group"]).merge({
        job_name: jobName, job_group: group, description: record.job_name, next_fire_time: nextFireTime,
        priority: 5, trigger_state: triggerState, trigger_type: "CRON", end_time: null,
        misfire_instr: misfireInstruction(record.misfire_policy)
      });
      await trx("QRTZ_CRON_TRIGGERS").insert({
        sched_name: SCHEDULER_NAME, trigger_name: jobName, trigger_group: group,
        cron_expression: record.cron_expression, time_zone_id: "Asia/Shanghai"
      }).onConflict(["sched_name", "trigger_name", "trigger_group"]).merge({
        cron_expression: record.cron_expression, time_zone_id: "Asia/Shanghai"
      });
    });
  }

  async remove(jobId: number): Promise<void> {
    const jobName = key(jobId);
    await this.deps.db.transaction(async (trx) => {
      await this.lock(trx, TRIGGER_LOCK);
      await this.removeByJobName(trx, jobName);
    });
  }

  async acquire(record: JobRecord, nextFireTime: number | null, scheduled: boolean): Promise<FiredExecution | null> {
    const now = Date.now();
    return this.deps.db.transaction(async (trx) => {
      await this.lock(trx, TRIGGER_LOCK);
      const jobName = key(record.job_id);
      const detail = await trx("QRTZ_JOB_DETAILS")
        .where({ sched_name: SCHEDULER_NAME, job_name: jobName, job_group: record.job_group })
        .first("job_name");
      if (!detail) return null;
      if (record.concurrent === "1") {
        const running = await trx("QRTZ_FIRED_TRIGGERS")
          .where({ sched_name: SCHEDULER_NAME, job_name: jobName, job_group: record.job_group, is_nonconcurrent: "1" })
          .first("entry_id");
        if (running) return null;
      }

      let scheduledTime = now;
      if (scheduled) {
        const trigger = await trx("QRTZ_TRIGGERS")
          .where({ sched_name: SCHEDULER_NAME, trigger_name: jobName, trigger_group: record.job_group, trigger_state: "WAITING" })
          .first("next_fire_time");
        if (!trigger || trigger.next_fire_time === null || Number(trigger.next_fire_time) > now + 1000) return null;
        scheduledTime = Number(trigger.next_fire_time);
        const changed = await trx("QRTZ_TRIGGERS")
          .where({ sched_name: SCHEDULER_NAME, trigger_name: jobName, trigger_group: record.job_group, trigger_state: "WAITING", next_fire_time: trigger.next_fire_time })
          .update({
            prev_fire_time: scheduledTime,
            next_fire_time: nextFireTime,
            trigger_state: record.concurrent === "1" ? "BLOCKED" : "WAITING"
          });
        if (Number(changed) !== 1) return null;
      }

      const entryId = randomUUID().replaceAll("-", "");
      await trx("QRTZ_FIRED_TRIGGERS").insert({
        sched_name: SCHEDULER_NAME, entry_id: entryId, trigger_name: jobName, trigger_group: record.job_group,
        instance_name: this.instanceId, fired_time: now, sched_time: scheduledTime, priority: 5, state: "EXECUTING",
        job_name: jobName, job_group: record.job_group, is_nonconcurrent: record.concurrent === "1" ? "1" : "0",
        requests_recovery: "0"
      });
      return { entryId, scheduledTime };
    });
  }

  async complete(record: JobRecord, execution: FiredExecution): Promise<void> {
    await this.deps.db.transaction(async (trx) => {
      await this.lock(trx, TRIGGER_LOCK);
      await trx("QRTZ_FIRED_TRIGGERS").where({ sched_name: SCHEDULER_NAME, entry_id: execution.entryId }).delete();
      if (record.concurrent === "1") {
        await trx("QRTZ_TRIGGERS")
          .where({ sched_name: SCHEDULER_NAME, trigger_name: key(record.job_id), trigger_group: record.job_group, trigger_state: "BLOCKED" })
          .update({ trigger_state: record.status === "0" ? "WAITING" : "PAUSED" });
      }
    });
  }

  async close(): Promise<void> {
    await this.deps.db("QRTZ_FIRED_TRIGGERS")
      .where({ sched_name: SCHEDULER_NAME, instance_name: this.instanceId }).delete();
    await this.deps.db("QRTZ_SCHEDULER_STATE")
      .where({ sched_name: SCHEDULER_NAME, instance_name: this.instanceId }).delete();
  }

  private async ensureLocks(): Promise<void> {
    await this.deps.db("QRTZ_LOCKS").insert([
      { sched_name: SCHEDULER_NAME, lock_name: TRIGGER_LOCK },
      { sched_name: SCHEDULER_NAME, lock_name: STATE_LOCK }
    ]).onConflict(["sched_name", "lock_name"]).ignore();
  }

  private async recoverFailedInstances(): Promise<void> {
    const now = Date.now();
    const states = await this.deps.db("QRTZ_SCHEDULER_STATE").where({ sched_name: SCHEDULER_NAME });
    const stale = states.filter((state) => now - Number(state.last_checkin_time) > Number(state.checkin_interval) * 2)
      .map((state) => String(state.instance_name));
    if (!stale.length) return;
    await this.deps.db.transaction(async (trx) => {
      await this.lock(trx, STATE_LOCK);
      await trx("QRTZ_FIRED_TRIGGERS").where({ sched_name: SCHEDULER_NAME }).whereIn("instance_name", stale).delete();
      await trx("QRTZ_SCHEDULER_STATE").where({ sched_name: SCHEDULER_NAME }).whereIn("instance_name", stale).delete();
      await trx("QRTZ_TRIGGERS").where({ sched_name: SCHEDULER_NAME, trigger_state: "BLOCKED" }).update({ trigger_state: "WAITING" });
    });
  }

  private async lock(trx: Knex.Transaction, lockName: string): Promise<void> {
    await trx("QRTZ_LOCKS").where({ sched_name: SCHEDULER_NAME, lock_name: lockName }).forUpdate().first();
  }

  private async removeOtherGroups(trx: Knex.Transaction, jobName: string, group: string): Promise<void> {
    const groups = await trx("QRTZ_JOB_DETAILS")
      .where({ sched_name: SCHEDULER_NAME, job_name: jobName }).whereNot("job_group", group).pluck("job_group");
    for (const oldGroup of groups) await this.removeByJobName(trx, jobName, String(oldGroup));
  }

  private async removeByJobName(trx: Knex.Transaction, jobName: string, group?: string): Promise<void> {
    const trigger = (table: string) => {
      const query = trx(table).where({ sched_name: SCHEDULER_NAME, trigger_name: jobName });
      return group ? query.where("trigger_group", group) : query;
    };
    await trigger("QRTZ_FIRED_TRIGGERS").delete();
    await trigger("QRTZ_SIMPLE_TRIGGERS").delete();
    await trigger("QRTZ_SIMPROP_TRIGGERS").delete();
    await trigger("QRTZ_CRON_TRIGGERS").delete();
    await trigger("QRTZ_BLOB_TRIGGERS").delete();
    await trigger("QRTZ_TRIGGERS").delete();
    const details = trx("QRTZ_JOB_DETAILS").where({ sched_name: SCHEDULER_NAME, job_name: jobName });
    if (group) details.where("job_group", group);
    await details.delete();
  }
}

function key(jobId: number): string {
  return `${TASK_PREFIX}${jobId}`;
}

function parseJobId(value: string): number | null {
  if (!value.startsWith(TASK_PREFIX)) return null;
  const parsed = Number(value.slice(TASK_PREFIX.length));
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function misfireInstruction(policy: string): number {
  if (policy === "1") return -1;
  if (policy === "2") return 1;
  if (policy === "3") return 2;
  return 0;
}
