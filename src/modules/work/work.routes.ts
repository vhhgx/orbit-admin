import Router from "@koa/router";
import { z } from "zod";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { matchesAny } from "../../middleware/permission.js";
import { currentActor } from "../auth/authority.js";
import { ForbiddenError } from "../../shared/errors.js";
import { success } from "../../shared/response.js";
import type { AppDependencies } from "../../types.js";
import { assertModule, findModule } from "../atelier/modules.js";
import { requestWork, decide, workDetail, workList } from "./service.js";
import { messages, subscribe, subscriptions, retry } from "./events.js";

export function createWorkRouter(deps: AppDependencies, auth: AuthService) {
  const router = new Router({ prefix: "/atelier/work" });
  router.use(requireAuth(auth));
  router.get("/list", async ctx => { ctx.body = success(await workList(deps, ctx.state.loginUser!, ctx.query)); });
  router.get("/members", async ctx => {
    const actor = ctx.state.loginUser!;
    const data = z.object({
      module: z.enum(["customer", "equipment"]), role: z.enum(["reviewer", "recipient"]),
      ref: z.coerce.number().int().positive(), q: z.string().trim().max(30).default("")
    }).parse(ctx.query);
    await assertModule(deps, data.module);
    const app = findModule(data.module);
    const authorized = data.module === "customer" ? "transfer" : data.role === "reviewer" ? "report" : "dispatch";
    if (!app.workflow) throw new ForbiddenError();
    await app.workflow.read(deps.db, actor, data.ref, authorized);
    const key = data.module === "customer" ? data.role === "reviewer" ? "approve" : "receive" :
      data.role === "reviewer" ? "dispatch" : "repair";
    const people = await deps.db("sys_user").where({ status: "0", del_flag: "0" })
      .where(q => q.where("user_name", "like", "%" + data.q + "%").orWhere("nick_name", "like", "%" + data.q + "%"))
      .select("user_id", "nick_name", "user_name").orderBy("user_id").limit(100);
    const options = [];
    for (const person of people) {
      if (data.module === "customer" && data.role === "reviewer" && person.user_id === actor.userId) continue;
      const target = await currentActor(deps.db, person.user_id);
      if (!matchesAny(target.permissions, app.prefix + ":" + key) || !matchesAny(target.permissions, app.prefix + ":query")) continue;
      options.push({ id: person.user_id, name: person.nick_name + " (" + person.user_name + ")" });
    }
    ctx.body = success(options);
  });
  router.post("/", async ctx => { ctx.body = success(await requestWork(deps, ctx.state.loginUser!, ctx.request.body)); });
  router.post("/item/:id", async ctx => { ctx.body = success(await decide(deps, ctx.state.loginUser!, String(ctx.params.id), ctx.request.body)); });
  router.get("/item/:id", async ctx => { ctx.body = success(await workDetail(deps, ctx.state.loginUser!, String(ctx.params.id))); });
  router.get("/subscriptions", async ctx => { ctx.body = success(await subscriptions(deps, ctx.state.loginUser!)); });
  router.put("/subscriptions", async ctx => { ctx.body = success(await subscribe(deps, ctx.state.loginUser!, ctx.request.body)); });
  router.get("/messages", async ctx => {
    const opts = z.object({
      channel: z.enum(["inbox", "webhook"]).default("inbox"), pageSize: z.coerce.number().int().positive().max(100).default(20),
      pageNum: z.coerce.number().int().positive().default(1)
    }).parse(ctx.query);
    const visible = await messages(deps, ctx.state.loginUser!, opts.channel);
    const offset = (opts.pageNum - 1) * opts.pageSize;
    ctx.body = success({ total: visible.length, unread: visible.filter(row => !row.read).length, rows: visible.slice(offset, offset + opts.pageSize) });
  });
  router.put("/messages", async ctx => {
    const { ids } = z.object({ ids: z.array(z.uuid()).max(100) }).parse(ctx.request.body);
    await deps.db("rh_dispatch").where({ user_id: ctx.state.loginUser!.userId, channel: "inbox" }).whereIn("id", ids)
      .whereNull("read_at").update({ read_at: Date.now() });
    ctx.body = success();
  });
  router.post("/messages/:id/retry", async ctx => {
    await retry(deps, ctx.state.loginUser!, String(ctx.params.id));
    ctx.body = success();
  });
  return router;
}
