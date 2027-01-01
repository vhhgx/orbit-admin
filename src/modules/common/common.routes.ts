import Router from "@koa/router";
import type { File as FormidableFile } from "formidable";
import type { Context } from "koa";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { ValidationError } from "../../shared/errors.js";
import { successWith } from "../../shared/response.js";
import { orderMultipartFiles } from "../../shared/multipart.js";
import { ChunkUploadService, type ChunkUploadInitInput, type ChunkUploadStatus } from "./chunk-upload.service.js";
import { FileService } from "./file.service.js";

export function createCommonRouter(authService: AuthService, files: FileService, chunkUploads: ChunkUploadService): Router {
  const router = new Router({ prefix: "/common" });
  router.post("/upload", requireAuth(authService), async (ctx) => {
    const file = firstFile(ctx.request.files, "file");
    const stored = await files.store(file);
    ctx.body = successWith({
      url: `${ctx.origin}${ctx.deps.enterprise ? '/t/' + ctx.deps.enterprise.id : ''}/profile/${stored.relativePath}`,
      fileName: `/profile/${stored.relativePath}`,
      newFileName: stored.newFileName,
      originalFilename: stored.originalFilename
    });
  });
  router.post("/uploads", requireAuth(authService), async (ctx) => {
    const incoming = orderMultipartFiles(allFiles(ctx.request.files, "files"));
    if (!incoming.length) throw new ValidationError("上传文件不能为空");
    const stored = [];
    for (const file of incoming) stored.push(await files.store(file));
    ctx.body = successWith({
      urls: stored.map((file) => `${ctx.origin}${ctx.deps.enterprise ? '/t/' + ctx.deps.enterprise.id : ''}/profile/${file.relativePath}`).join(","),
      fileNames: stored.map((file) => `/profile/${file.relativePath}`).join(","),
      newFileNames: stored.map((file) => file.newFileName).join(","),
      originalFilenames: stored.map((file) => file.originalFilename).join(",")
    });
  });
  router.post("/upload/chunk/init", requireAuth(authService), async (ctx) => {
    const body = objectBody(ctx.request.body);
    const input: ChunkUploadInitInput = {
      originalFilename: String(body.originalFilename ?? body.fileName ?? ""),
      fileSize: Number(body.fileSize),
      ...(body.fileHash ? { fileHash: String(body.fileHash) } : {}),
      ...(body.contentType ? { contentType: String(body.contentType) } : {}),
      ...(body.chunkSize != null ? { chunkSize: Number(body.chunkSize) } : {}),
      ...(body.storageFolder ? { storageFolder: String(body.storageFolder) } : {}),
      ...(body.preserveFilename === true || body.preserveFilename === "true" ? { preserveFilename: true } : {})
    };
    ctx.body = successWith(chunkResult(ctx, await chunkUploads.init(ctx.state.loginUser!.userId, input)));
  });
  router.get("/upload/chunk/:uploadId", requireAuth(authService), async (ctx) => {
    ctx.body = successWith(chunkResult(ctx, await chunkUploads.status(ctx.state.loginUser!.userId, String(ctx.params.uploadId))));
  });
  router.put("/upload/chunk/:uploadId/:chunkIndex", requireAuth(authService), async (ctx) => {
    const contentLength = ctx.get("content-length");
    const length = contentLength ? Number(contentLength) : undefined;
    ctx.body = successWith(chunkResult(ctx, await chunkUploads.saveChunk(
      ctx.state.loginUser!.userId,
      String(ctx.params.uploadId),
      Number(ctx.params.chunkIndex),
      ctx.req,
      Number.isSafeInteger(length) ? length : undefined
    )));
  });
  router.post("/upload/chunk/:uploadId/complete", requireAuth(authService), async (ctx) => {
    ctx.body = successWith(chunkResult(ctx, await chunkUploads.complete(ctx.state.loginUser!.userId, String(ctx.params.uploadId))));
  });
  router.delete("/upload/chunk/:uploadId", requireAuth(authService), async (ctx) => {
    await chunkUploads.cancel(ctx.state.loginUser!.userId, String(ctx.params.uploadId));
    ctx.body = successWith({});
  });
  router.get("/download", requireAuth(authService), async (ctx) => {
    const fileName = String(ctx.query.fileName ?? "");
    try {
      files.assertDownloadable(fileName);
      const separator = fileName.indexOf("_");
      const realName = `${Date.now()}${fileName.slice(separator + 1)}`;
      await sendFile(ctx, files, `download/${fileName}`, String(ctx.query.delete ?? "false") === "true", realName);
    } catch (error) {
      ctx.deps.logger.error({ err: error }, "download file failed");
      ctx.status = 200;
      ctx.body = Buffer.alloc(0);
    }
  });
  router.get("/download/resource", requireAuth(authService), async (ctx) => {
    const resource = String(ctx.query.resource ?? "");
    try {
      files.assertDownloadable(resource);
      await sendFile(ctx, files, resource, false);
    } catch (error) {
      ctx.deps.logger.error({ err: error }, "download resource failed");
      ctx.status = 200;
      ctx.body = Buffer.alloc(0);
    }
  });
  return router;
}

export function createProfileResourceRouter(files: FileService): Router {
  const router = new Router();
  router.get("/profile/{*resource}", async (ctx) => {
    const param = ctx.params.resource;
    const resource = Array.isArray(param) ? param.join("/") : String(param ?? "");
    files.assertPublicResource(resource);
    const info = await files.inspectExisting(resource);
    const range = parseRange(ctx.get("range"), info.size);
    if (range === null) {
      ctx.status = 416;
      ctx.set("Accept-Ranges", "bytes");
      ctx.set("Content-Range", `bytes */${info.size}`);
      ctx.body = Buffer.alloc(0);
      return;
    }
    const file = await files.resolveExisting(resource, range ?? undefined);
    ctx.type = file.contentType;
    ctx.set("Accept-Ranges", "bytes");
    ctx.set("Access-Control-Expose-Headers", "Accept-Ranges,Content-Range,Content-Length,Content-Type");
    if (range) {
      ctx.status = 206;
      ctx.set("Content-Range", `bytes ${range.start}-${range.end}/${file.size}`);
    }
    ctx.length = file.size;
    if (range) ctx.length = range.end - range.start + 1;
    ctx.body = file.stream;
  });
  return router;
}

async function sendFile(ctx: Context, files: FileService, resource: string, removeAfter: boolean, downloadName?: string): Promise<void> {
  const info = await files.inspectExisting(resource);
  const range = parseRange(ctx.get("range"), info.size);
  if (range === null) {
    ctx.status = 416;
    ctx.set("Accept-Ranges", "bytes");
    ctx.set("Content-Range", `bytes */${info.size}`);
    ctx.body = Buffer.alloc(0);
    return;
  }
  const file = await files.resolveExisting(resource, range ?? undefined);
  const name = downloadName ?? file.name;
  const encoded = percentEncode(name);
  if (range) {
    ctx.status = 206;
    ctx.set("Content-Range", `bytes ${range.start}-${range.end}/${file.size}`);
  }
  ctx.set("Accept-Ranges", "bytes");
  ctx.type = "application/octet-stream";
  ctx.set("Access-Control-Expose-Headers", range
    ? "Accept-Ranges,Content-Range,Content-Length,Content-Disposition,download-filename"
    : "Content-Disposition,download-filename");
  ctx.set("Content-Disposition", `attachment; filename=${encoded};filename*=utf-8''${encoded}`);
  ctx.set("download-filename", encoded);
  ctx.length = range ? range.end - range.start + 1 : file.size;
  ctx.body = file.stream;
  if (removeAfter && !range) ctx.res.once("finish", () => void files.removeResource(resource));
}

function chunkResult(ctx: Context, status: ChunkUploadStatus): Record<string, unknown> {
  if (!status.completed || !status.storageKey) return { ...status };
  const fileName = `/profile/${status.storageKey}`;
  return { ...status, url: `${ctx.origin}${ctx.deps.enterprise ? '/t/' + ctx.deps.enterprise.id : ''}${fileName}`, fileName };
}

function objectBody(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

interface ByteRange { start: number; end: number; }

function parseRange(header: string | undefined, size: number): ByteRange | null | undefined {
  if (!header) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || size < 1 || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength < 1) return null;
    return { start: Math.max(0, size - suffixLength), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) return null;
  return { start, end: Math.min(end, size - 1) };
}

function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()~]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function firstFile(value: unknown, field: string): FormidableFile {
  const files = allFiles(value, field);
  if (!files[0]) throw new ValidationError("上传文件不能为空");
  return files[0];
}

function allFiles(value: unknown, field: string): FormidableFile[] {
  if (!value || typeof value !== "object") return [];
  const item = (value as Record<string, unknown>)[field];
  if (Array.isArray(item)) return item as FormidableFile[];
  return item ? [item as FormidableFile] : [];
}
