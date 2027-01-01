import Router from "@koa/router";
import { z } from "zod";
import type { AppDependencies } from "../../types.js";
import { requireAuth } from "../../middleware/auth.js";
import { success } from "../../shared/response.js";
import type { AuthService } from "../auth/auth.service.js";
import { ownerOnly, recordChange } from "../atelier/shared.js";
import { directoryInfo, previewDirectory, syncDirectory } from "./directory.js";
import { previewExit, exitMember } from "./handover.js";

export function createDirectoryRouter(deps: AppDependencies, auth: AuthService) {
  const router = new Router({ prefix: "/atelier/identity" });
  router.use(requireAuth(auth), ownerOnly);
  router.get("/", async ctx => { ctx.body = success(await directoryInfo(deps)); });
  router.post("/preview", async ctx => { ctx.body = success(await previewDirectory(deps, ctx.request.body)); });
  router.post("/sync", async ctx => { ctx.body = success(await syncDirectory(deps, ctx.state.loginUser!, ctx.request.body)); });
  router.post("/exit/preview", async ctx => { ctx.body = success(await previewExit(deps, ctx.request.body)); });
  router.post("/exit", async ctx => { ctx.body = success(await exitMember(deps, ctx.state.loginUser!, ctx.request.body)); });
  router.put("/issues/:id", async ctx => {
    const id = z.uuid().parse(ctx.params.id);
    await deps.db.transaction(async db => {
      const count = await db("rh_sync_issue").where({ id }).whereNull("resolved_at").update({ resolved_at: Date.now() });
      if (count) await recordChange(db, ctx.state.loginUser!, "identity", id, "关闭目录异常");
    });
    ctx.body = success();
  });
  return router;
}
