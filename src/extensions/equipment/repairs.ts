import { matchesAny } from "../../middleware/permission.js";
import { AppError, ForbiddenError } from "../../shared/errors.js";
import { scopedModuleRows } from "../../modules/atelier/generated.js";
import { parseDefinition } from "../../modules/atelier/definition.js";
import { member, checkVersion, type Workflow, type Subject } from "../../modules/work/model.js";
import { definition } from "./definition.generated.js";

const def = parseDefinition(definition);
export const repairFlow: Workflow = {
  title: "设备报修", first: "intake", request: "report",
  stages: {
    intake: { permission: "dispatch", proceed: "intake" }, dispatch: { permission: "dispatch", proceed: "assign" },
    repair: { permission: "repair", proceed: "complete" }, accept: { permission: "accept", proceed: "accept" }
  },
  async read(db, actor, ref, action) {
    const keys = [...new Set(["list", "query", action])];
    if (!keys.every(key => matchesAny(actor.permissions, "business:equipment:" + key))) throw new ForbiddenError();
    const { rows } = await scopedModuleRows(db, def, actor, keys);
    const record = await rows.where("equipment_id", ref).first();
    if (!record) throw new ForbiddenError("设备不在当前处理人的授权范围");
    return { name: record.equipment_name, revision: record.rh_revision };
  },
  async readBatch(db, actor, tasks, action) {
    const result = new Map<string, Subject>();
    const keys = [...new Set(["list", "query", action])];
    if (!keys.every(key => matchesAny(actor.permissions, "business:equipment:" + key))) return result;
    const { rows } = await scopedModuleRows(db, def, actor, keys);
    const records = await rows.whereIn("equipment_id", [...new Set(tasks.map(item => item.ref_id))])
      .select("equipment_id", "equipment_name", "rh_revision");
    const indexed = new Map(records.map(row => [Number(row.equipment_id), row]));
    for (const task of tasks) {
      const row = indexed.get(Number(task.ref_id));
      if (row) result.set(task.id, { name: row.equipment_name, revision: Number(row.rh_revision) });
    }
    return result;
  },
  async validate(db, task, actor) {
    const dispatcher = await member(db, task.reviewer_id, "business:equipment:dispatch");
    await this.read(db, dispatcher, task.ref_id, "dispatch");
    await this.read(db, actor, task.ref_id, "accept");
  },
  async transition(db, work, input, actor) {
    const subject = await this.read(db, actor, work.ref_id, this.stages[work.stage]!.permission);
    checkVersion(subject, work);
    switch (input.action) {
      case "intake": return { stage: "dispatch", assignee_id: work.reviewer_id };
      case "assign": {
        const worker = await member(db, input.recipientId, "business:equipment:repair");
        if (worker.userId === work.requester_id) throw new AppError("维修人与验收人需分别独立");
        await this.read(db, worker, work.ref_id, "repair");
        return { stage: "repair", recipient_id: worker.userId, assignee_id: worker.userId };
      }
      case "complete": {
        if (!input.comment) throw new AppError("请填写处理结果");
        const requester = await member(db, work.requester_id, "business:equipment:accept");
        await this.read(db, requester, work.ref_id, "accept");
        return { stage: "accept", assignee_id: work.requester_id };
      }
      case "accept": return { stage: "done", assignee_id: null };
      default: throw new AppError("无效的工单操作");
    }
  },
  async changed(db, work, action, _actor, comment) {
    const value = {
      work_id: work.id, equipment_id: work.ref_id, status: work.stage,
      technician_id: work.recipient_id, accepted_at: work.stage === "done" ? work.closed_at : null,
      ...(action === "complete" ? { resolution: comment } : {})
    };
    await db("rh_repair").insert(value).onConflict("work_id").merge();
  }
};
