import Router from "@koa/router";
import { koaBody } from "koa-body";
import type { File as FormidableFile } from "formidable";
import type { AppConfig } from "../../config/env.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { ValidationError } from "../../shared/errors.js";
import { getPage } from "../../shared/pagination.js";
import { recordMultipartFile } from "../../shared/multipart.js";
import { success, table } from "../../shared/response.js";
import type { AuthService } from "../auth/auth.service.js";
import type { DataTaskService } from "./data-task.service.js";

export function createDataTaskRouter(authService: AuthService, service: DataTaskService, config: AppConfig): Router {
  const router = new Router({ prefix: "/system/dataTask" });
  const auth = requireAuth(authService);
  const largeMultipart = koaBody({
    multipart: true,
    formidable: {
      allowEmptyFiles: false,
      maxFileSize: config.DATA_TASK_MAX_FILE_SIZE_MB * 1024 * 1024,
      maxTotalFileSize: config.DATA_TASK_MAX_FILE_SIZE_MB * 1024 * 1024,
      onFileBegin: (_name, file) => recordMultipartFile(file)
    },
    onError: () => { throw new ValidationError(`异步导入文件不能超过${config.DATA_TASK_MAX_FILE_SIZE_MB}MB`); }
  });

  router.post("/user/import", auth, hasPermission("system:user:import"), largeMultipart, async (ctx) => {
    const value = (ctx.request.files as Record<string, FormidableFile | FormidableFile[]> | undefined)?.file;
    const file = Array.isArray(value) ? value[0] : value;
    if (!file) throw new ValidationError("导入文件不能为空");
    const updateSupport = String((ctx.request.body as Record<string, unknown> | undefined)?.updateSupport) === "true";
    ctx.body = success(await service.createImport(file, updateSupport, idempotencyKey(ctx.get("idempotency-key")), ctx.state.loginUser!));
  });

  router.post("/user/export", auth, hasPermission("system:user:export"), async (ctx) => {
    ctx.body = success(await service.createExport(ctx.request.body ?? {}, idempotencyKey(ctx.get("idempotency-key")), ctx.state.loginUser!));
  });

  router.get("/list", auth, async (ctx) => {
    const result = await service.list(getPage(ctx), ctx.state.loginUser!, stringValue(ctx.query.status), stringValue(ctx.query.taskType));
    ctx.body = table(result.rows, result.total);
  });

  router.get("/:taskId", auth, async (ctx) => {
    ctx.body = success(await service.detail(requiredTaskId(ctx.params.taskId), ctx.state.loginUser!));
  });

  router.put("/:taskId/cancel", auth, async (ctx) => {
    ctx.body = success(await service.cancel(requiredTaskId(ctx.params.taskId), ctx.state.loginUser!));
  });

  router.get("/:taskId/download", auth, async (ctx) => {
    const kind = String(ctx.query.kind ?? "output");
    if (kind !== "output" && kind !== "error") throw new ValidationError("下载文件类型不正确");
    const file = await service.download(requiredTaskId(ctx.params.taskId), kind, ctx.state.loginUser!);
    const encoded = encodeURIComponent(file.name);
    ctx.type = "application/octet-stream";
    ctx.set("Access-Control-Expose-Headers", "Content-Disposition,download-filename");
    ctx.set("Content-Disposition", `attachment; filename=${encoded};filename*=utf-8''${encoded}`);
    ctx.set("download-filename", encoded);
    ctx.length = file.size;
    ctx.body = file.stream;
  });

  return router;
}

function idempotencyKey(value: string): string | undefined { return value.trim() || undefined; }
function stringValue(value: unknown): string | undefined { return typeof value === "string" && value ? value : undefined; }
function requiredTaskId(value: string | undefined): string {
  if (!value) throw new ValidationError("任务ID不能为空");
  return value;
}
