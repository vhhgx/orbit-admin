import Router from "@koa/router";
import { z } from "zod";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import type { AppDependencies } from "../../types.js";
import { ownerOnly } from "../atelier/shared.js";
import { success } from "../../shared/response.js";
import { diagnostics } from "./diagnostics.js";
import { acceptance, activate, analysis, createTicket, enroll, supportOverview, updateTicket } from "./support.js";

export function createSupportRouter(deps: AppDependencies, auth: AuthService) {
  const router = new Router({ prefix: "/atelier/support" });
  router.use(requireAuth(auth), ownerOnly, async (ctx, next) => {
    ctx.set("Cache-Control", "private, no-store");
    await next();
  });
  router.get("/", async ctx => { ctx.body = success(await supportOverview(deps, ctx.query)); });
  router.get("/diagnostics", async ctx => { ctx.body = success(await diagnostics(deps, z.uuid().optional().parse(ctx.query.id))); });
  router.get("/analysis", async ctx => { ctx.body = success(await analysis(deps)); });
  router.post("/enroll", async ctx => { ctx.body = success(await enroll(deps, ctx.state.loginUser!)); });
  router.post("/license", async ctx => { ctx.body = success(await activate(deps, ctx.state.loginUser!, ctx.request.body)); });
  router.post("/acceptance", async ctx => { ctx.body = success(await acceptance(deps, ctx.state.loginUser!, ctx.request.body)); });
  router.post("/tickets", async ctx => { ctx.body = success(await createTicket(deps, ctx.state.loginUser!, ctx.request.body)); });
  for (const action of ["progress", "receipt"]) {
    router.post("/tickets/:id/" + action, async ctx => {
      ctx.body = success(await updateTicket(deps, ctx.state.loginUser!, z.uuid().parse(ctx.params.id), ctx.request.body, action === "receipt"));
    });
  }
  return router;
}
