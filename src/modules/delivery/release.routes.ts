import Router from "@koa/router";
import { Readable } from "node:stream";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import type { AppDependencies } from "../../types.js";
import { ownerOnly, recordChange } from "../atelier/shared.js";
import { success } from "../../shared/response.js";
import { backup, listArchives, packArchive, rehearse, resolveBackup } from "./archive.js";
import { checks } from "./inventory.js";

export function createReleaseRouter(deps: AppDependencies, auth: AuthService) {
  const router = new Router({ prefix: "/atelier/release" });
  router.use(requireAuth(auth), ownerOnly);
  router.get("/", async ctx => {
    const info = await checks(deps);
    const rejected: string[] = [];
    const archives = await listArchives(deps, rejected);
    const history = await deps.db("rh_change").where("domain", "release").orderBy("id", "desc").limit(30)
      .select("id", "action", "actor", "ref", "created_at as at");
    ctx.body = success({ ...info, archives, rejected, operations: history });
  });
  router.post("/backup", async ctx => {
    const result = await backup(deps);
    await recordChange(deps.db, ctx.state.loginUser!, "release", result.id, "创建备份");
    ctx.body = success(result);
  });
  router.post("/:id/rehearse", async ctx => {
    const result = await rehearse(deps, String(ctx.params.id));
    await recordChange(deps.db, ctx.state.loginUser!, "release", result.archive, "恢复与升级演练通过", result.target);
    ctx.body = success(result);
  });
  router.get("/:id/download", async ctx => {
    const id = String(ctx.params.id);
    const source = await resolveBackup(deps, id);
    const data = await packArchive(source);
    await recordChange(deps.db, ctx.state.loginUser!, "release", id, "导出备份");
    ctx.set("Cache-Control", "private, no-store");
    ctx.attachment("orbit-admin-" + id + ".tar.gz");
    ctx.type = "application/gzip";
    ctx.body = Readable.from(data);
  });
  return router;
}
