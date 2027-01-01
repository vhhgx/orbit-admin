import type { Knex } from "knex";
import type { AppDependencies, LoginUser } from "../../types.js";
import { currentActor } from "../auth/authority.js";
import { matchesAny } from "../../middleware/permission.js";
import { AppError, ForbiddenError } from "../../shared/errors.js";
import { z } from "zod";

export type Stage = "review" | "receive" | "intake" | "dispatch" | "repair" | "accept" | "returned" | "done" | "withdrawn";
export type Action = "handover" | "submit" | "approve" | "confirm" | "withdraw" | "return" | "resubmit" | "intake" | "assign" | "complete" | "accept";
export const labels: Record<Action, string> = {
  handover: "离职交接", submit: "发起", approve: "同意转交", confirm: "确认接收", withdraw: "撤回", return: "退回", resubmit: "重新提交",
  intake: "受理", assign: "派工", complete: "提交完工", accept: "验收通过"
};
export const states: Record<Stage, string> = {
  review: "待主管审批", receive: "待接收确认", intake: "待受理", dispatch: "待派工", repair: "维修中",
  accept: "待验收", returned: "已退回", done: "已完成", withdrawn: "已撤回"
};
export interface Work {
  id: string;
  module_key: string;
  ref_id: number;
  ref_revision: number;
  requester_id: number;
  reviewer_id: number;
  recipient_id: number | null;
  assignee_id: number | null;
  stage: Stage;
  revision: number;
  description: string;
  due_at: number;
  created_at: number;
  updated_at: number;
  closed_at: number | null;
}

export interface Subject {
  name: string;
  revision: number;
  owner?: number;
  limited?: boolean;
}
export const decision = z.object({
  revision: z.number().int().positive(),
  action: z.enum(["approve", "confirm", "withdraw", "return", "resubmit", "intake", "assign", "complete", "accept"]),
  comment: z.string().trim().max(1000).default(""),
  recipientId: z.number().int().positive().optional(),
  reviewerId: z.number().int().positive().optional()
});
export type Decision = z.infer<typeof decision>;
export interface Workflow {
  title: string;
  first: Stage;
  request: string;
  stages: Partial<Record<Stage, { permission: string; proceed: Action }>>;
  read: (db: Knex, actor: LoginUser, ref: number, permission: string, task?: Work) => Promise<Subject>;
  readBatch?: (db: Knex, actor: LoginUser, tasks: Work[], permission: "query" | "statistics") => Promise<Map<string, Subject>>;
  validate: (db: Knex, task: Work, actor: LoginUser) => Promise<void>;
  transition: (db: Knex, task: Work, input: Decision, actor: LoginUser) => Promise<Partial<Work>>;
  changed: (db: Knex, task: Work, action: Action, actor: LoginUser, comment: string) => Promise<void>;
}

export async function member(db: Knex, id: number | null | undefined, permission: string) {
  if (!id) throw new AppError("请选择处理人");
  const actor = await currentActor(db, id).catch(() => { throw new AppError("处理人已停用或不存在，请重新选择"); });
  if (!matchesAny(actor.permissions, permission)) throw new ForbiddenError("处理人缺少授权 " + permission);
  return actor;
}

export function checkVersion(subject: Subject, task: Work) {
  if (subject.revision !== task.ref_revision) throw new AppError("业务记录在审批期间已变化，请退回核对后重新提交", 409);
}

export const countOpen = async (db: Knex, id: string) =>
  Number((await db("rh_work").where({ module_key: id }).whereNull("closed_at").count("* as n").first())?.n);

export async function blockPending(db: Knex, moduleKey: string, ids: number[]) {
  if (await db("rh_work").where("module_key", moduleKey).whereIn("ref_id", ids).whereNull("closed_at").first()) {
    throw new AppError("记录存在未完成的审批或工单，请先处理或撤回", 409);
  }
}

export type WorkContext = AppDependencies & { db: Knex };
