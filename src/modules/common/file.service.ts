import { rm } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import type { File as FormidableFile } from "formidable";
import type { AppConfig } from "../../config/env.js";
import { AppError, ValidationError } from "../../shared/errors.js";
import { createFileStorage, type FileStorage } from "./file-storage.js";

const defaultExtensions = new Set([".bmp", ".gif", ".jpg", ".jpeg", ".png", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".rar", ".zip", ".gz", ".bz2", ".mp4", ".avi", ".rmvb", ".pdf", ".m3u8", ".ts", ".m4s", ".aac", ".mp3", ".m4a", ".vtt", ".webvtt", ".key"]);
const displayExtensions = ["bmp", "gif", "jpg", "jpeg", "png", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "rar", "zip", "gz", "bz2", "mp4", "avi", "rmvb", "pdf"];
const imageExtensions = new Set([".bmp", ".gif", ".jpg", ".jpeg", ".png"]);
let uploadSequence = 1;

export interface StoredFile {
  absolutePath: string;
  relativePath: string;
  originalFilename: string;
  newFileName: string;
}

export interface StoredFileOptions {
  folder?: string;
  customNaming?: boolean;
  datePartition?: boolean;
  preserveFilename?: boolean;
}

export class FileService {
  readonly root: string;
  readonly storage: FileStorage;
  private readonly taskMaxBytes: number;

  constructor(config: AppConfig, storage: FileStorage = createFileStorage(config)) {
    this.root = resolve(config.PROFILE_PATH);
    this.storage = storage;
    this.taskMaxBytes = config.DATA_TASK_MAX_FILE_SIZE_MB * 1024 * 1024;
  }

  async store(file: FormidableFile, folder = "upload", customNaming = false): Promise<StoredFile> {
    if (!file || !file.filepath) throw new ValidationError("上传文件不能为空");
    this.validateMetadata(file.originalFilename || "file", file.size, folder, file.mimetype);
    const stored = this.createStoredFile(file.originalFilename || "file", { folder, customNaming }, file.mimetype);
    await this.storage.put(stored.relativePath, file.filepath, file.mimetype ?? undefined);
    await rm(file.filepath, { force: true });
    return stored;
  }

  validateMetadata(originalFilename: string, size: number, folder = "upload", mimetype?: string | null, maximumOverride?: number): void {
    if (originalFilename.length > 100) throw new AppError("上传的文件名最长100个字符");
    const safeOriginalFilename = basename(originalFilename.replaceAll("\\", "/"));
    const extension = extname(safeOriginalFilename) || mimeExtension(mimetype);
    const normalizedExtension = extension.toLowerCase();
    const allowed = folder === "avatar" ? imageExtensions : defaultExtensions;
    if (!allowed.has(normalizedExtension)) {
      const allowedNames = folder === "avatar" ? [...allowed].map((value) => value.slice(1)) : displayExtensions;
      throw new AppError(`文件[${originalFilename}]后缀[${extension.slice(1)}]不正确，请上传[${allowedNames.join(", ")}]格式`);
    }
    const maximum = maximumOverride ?? (folder.startsWith("task-") ? this.taskMaxBytes : 50 * 1024 * 1024);
    if (size > maximum) throw new AppError(`上传的文件大小超出限制的文件大小！<br/>允许的文件最大大小是：${Math.floor(maximum / 1024 / 1024)}MB！`);
  }

  createStoredFile(originalFilename: string, options: StoredFileOptions = {}, mimetype?: string | null): StoredFile {
    const folder = options.folder ?? "upload";
    const customNaming = options.customNaming ?? false;
    const datePartition = options.datePartition ?? true;
    const preserveFilename = options.preserveFilename ?? false;
    const safeOriginalFilename = basename(originalFilename.replaceAll("\\", "/"));
    const extension = extname(safeOriginalFilename) || mimeExtension(mimetype);
    const date = new Date();
    const datePath = `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")}`;
    const newFileName = preserveFilename
      ? safeOriginalFilename
      : customNaming
      ? `${randomUUID().replaceAll("-", "")}${extension}`
      : `${basename(safeOriginalFilename, extension)}_${sequenceId(date)}${extension}`;
    const relativeFolder = datePartition ? `${folder}/${datePath}` : folder;
    const relativePath = `${relativeFolder}/${newFileName}`.replaceAll("\\", "/");
    const absolutePath = this.storage.localPath(relativePath) ?? `s3://${relativePath}`;
    return { absolutePath, relativePath, originalFilename, newFileName };
  }

  async putPrepared(stored: StoredFile, sourcePath: string, contentType?: string | null): Promise<StoredFile> {
    await this.storage.put(stored.relativePath, sourcePath, contentType ?? undefined);
    return stored;
  }

  chunkDirectory(uploadId: string): string { return join(this.root, ".chunks", uploadId); }
  chunkPath(uploadId: string, chunkIndex: number): string { return join(this.chunkDirectory(uploadId), `${chunkIndex}.part`); }

  async inspectExisting(resource: string): Promise<{ key: string; size: number; name: string; contentType: string }> {
    const key = this.resourceKey(resource);
    const info = await this.storage.stat(key);
    return { key, size: info.size, name: basename(key), contentType: info.contentType ?? contentTypeFor(key) };
  }

  async resolveExisting(resource: string, range?: { start: number; end: number }): Promise<{ key: string; size: number; name: string; contentType: string; stream: Readable }> {
    const file = await this.inspectExisting(resource);
    return { ...file, stream: await this.storage.open(file.key, range) };
  }

  assertPublicResource(resource: string): void {
    const key = this.resourceKey(resource);
    if (/^(?:task-|private(?:\/|$)|\.)/i.test(key)) throw new AppError("此文件请从原业务页面授权下载", 403);
  }

  assertDownloadable(resource: string): void {
    this.assertPublicResource(resource);
    if (resource.includes("..") || !defaultExtensions.has(extname(resource).toLowerCase())) {
      throw new AppError(`资源文件(${resource})非法，不允许下载。 `);
    }
  }

  async removeResource(resource: string): Promise<void> { await this.storage.delete(this.resourceKey(resource)); }
  async exists(resource: string): Promise<boolean> { return this.storage.exists(this.resourceKey(resource)); }

  private resourceKey(resource: string): string {
    const key = resource.replace(/^\/?profile\//, "").replace(/^\/+/, "").replaceAll("\\", "/");
    if (!key || key.split("/").some((part) => part === ".." || part === "." || !part)) throw new AppError("资源文件非法，不允许下载");
    return key;
  }
}

function sequenceId(date: Date): string {
  const stamp = [date.getFullYear() % 100, date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((value) => String(value).padStart(2, "0")).join("");
  const sequence = String(uploadSequence).padStart(3, "0");
  uploadSequence = uploadSequence >= 999 ? 1 : uploadSequence + 1;
  return `${stamp}A${sequence}`;
}

function mimeExtension(mime: string | null | undefined): string {
  const values: Record<string, string> = { "image/png": ".png", "image/jpg": ".jpg", "image/jpeg": ".jpeg", "image/bmp": ".bmp", "image/gif": ".gif" };
  return mime ? values[mime.toLowerCase()] ?? "" : "";
}

function contentTypeFor(key: string): string {
  const extension = extname(key).toLowerCase();
  const values: Record<string, string> = {
    ".m3u8": "application/vnd.apple.mpegurl",
    ".ts": "video/mp2t",
    ".m4s": "video/iso.segment",
    ".aac": "audio/aac",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".vtt": "text/vtt; charset=utf-8",
    ".webvtt": "text/vtt; charset=utf-8",
    ".key": "application/octet-stream",
    ".mp4": "video/mp4",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".txt": "text/plain; charset=utf-8"
  };
  return values[extension] ?? "application/octet-stream";
}
