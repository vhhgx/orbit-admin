import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Knex } from "knex";
import type { AppConfig } from "../../config/env.js";
import { AppError, NotFoundError, ValidationError } from "../../shared/errors.js";
import { FileService } from "./file.service.js";

const UPLOADING = "UPLOADING";
const COMPLETED = "COMPLETED";

interface UploadRow {
  upload_id: string;
  owner_user_id: number | string;
  original_filename: string;
  content_type: string | null;
  file_size: number | string;
  file_hash: string | null;
  chunk_size: number;
  total_chunks: number;
  status: string;
  storage_key: string | null;
  storage_folder: string;
  preserve_filename: boolean | number;
  expires_at: Date | string;
}

export interface ChunkUploadInitInput {
  originalFilename: string;
  fileSize: number;
  fileHash?: string;
  contentType?: string;
  chunkSize?: number;
  storageFolder?: string;
  preserveFilename?: boolean;
}

export interface ChunkUploadStatus {
  uploadId: string;
  originalFilename: string;
  fileSize: number;
  chunkSize: number;
  totalChunks: number;
  uploadedChunks: number[];
  status: string;
  completed: boolean;
  storageKey?: string;
}

export class ChunkUploadService {
  private readonly defaultChunkSize: number;
  private readonly maxFileSize: number;
  private readonly retentionMs: number;
  private readonly locks = new Map<string, Promise<void>>();

  constructor(
    private readonly db: Knex,
    private readonly files: FileService,
    config: AppConfig
  ) {
    this.defaultChunkSize = config.FILE_UPLOAD_CHUNK_SIZE_MB * 1024 * 1024;
    this.maxFileSize = config.FILE_UPLOAD_MAX_SIZE_MB * 1024 * 1024;
    this.retentionMs = config.FILE_UPLOAD_SESSION_RETENTION_HOURS * 60 * 60 * 1000;
  }

  async initialize(): Promise<void> {
    await this.cleanupExpired();
  }

  async init(ownerUserId: number, input: ChunkUploadInitInput): Promise<ChunkUploadStatus> {
    await this.cleanupExpired();
    const originalFilename = input.originalFilename.trim();
    const fileSize = this.assertFileSize(input.fileSize);
    const chunkSize = this.assertChunkSize(input.chunkSize ?? this.defaultChunkSize);
    const storageFolder = this.assertStorageFolder(input.storageFolder);
    const preserveFilename = input.preserveFilename === true;
    const totalChunks = Math.ceil(fileSize / chunkSize);
    if (!originalFilename) throw new ValidationError("文件名不能为空");
    if (!Number.isInteger(totalChunks) || totalChunks < 1) throw new ValidationError("文件大小必须大于0");
    if (input.fileHash && (input.fileHash.length > 128 || !/^[a-zA-Z0-9:_-]+$/.test(input.fileHash))) {
      throw new ValidationError("文件哈希格式不正确");
    }
    this.files.validateMetadata(originalFilename, fileSize, "upload", input.contentType, this.maxFileSize);

    if (input.fileHash) {
      const completed = await this.db<UploadRow>("sys_file_upload")
        .where({ owner_user_id: ownerUserId, file_hash: input.fileHash, file_size: fileSize, status: COMPLETED, storage_folder: storageFolder, preserve_filename: preserveFilename })
        .orderBy("update_time", "desc")
        .first();
      if (completed?.storage_key && await this.files.exists(`/profile/${completed.storage_key}`)) {
        return this.toStatus(completed, await this.uploadedChunks(completed.upload_id));
      }
    }

    const existingQuery = this.db<UploadRow>("sys_file_upload")
      .where({ owner_user_id: ownerUserId, original_filename: originalFilename, file_size: fileSize, chunk_size: chunkSize, status: UPLOADING, storage_folder: storageFolder, preserve_filename: preserveFilename });
    const existing = input.fileHash
      ? await existingQuery.where({ file_hash: input.fileHash }).orderBy("update_time", "desc").first()
      : await existingQuery.whereNull("file_hash").orderBy("update_time", "desc").first();
    if (existing) return this.toStatus(existing, await this.uploadedChunks(existing.upload_id));

    const uploadId = randomUUID();
    const stored = this.files.createStoredFile(originalFilename, {
      folder: storageFolder,
      customNaming: !preserveFilename,
      datePartition: storageFolder === "upload",
      preserveFilename
    }, input.contentType);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.retentionMs);
    await this.db("sys_file_upload").insert({
      upload_id: uploadId,
      owner_user_id: ownerUserId,
      original_filename: originalFilename,
      content_type: input.contentType || null,
      file_size: fileSize,
      file_hash: input.fileHash || null,
      chunk_size: chunkSize,
      total_chunks: totalChunks,
      uploaded_chunks: "[]",
      status: UPLOADING,
      storage_folder: storageFolder,
      preserve_filename: preserveFilename,
      storage_key: stored.relativePath,
      expires_at: expiresAt,
      create_time: now,
      update_time: now
    });
    await mkdir(this.files.chunkDirectory(uploadId), { recursive: true });
    return this.toStatus({
      upload_id: uploadId,
      owner_user_id: ownerUserId,
      original_filename: originalFilename,
      content_type: input.contentType || null,
      file_size: fileSize,
      file_hash: input.fileHash || null,
      chunk_size: chunkSize,
      total_chunks: totalChunks,
      status: UPLOADING,
      storage_folder: storageFolder,
      preserve_filename: preserveFilename,
      storage_key: stored.relativePath,
      expires_at: expiresAt
    }, []);
  }

  async status(ownerUserId: number, uploadId: string): Promise<ChunkUploadStatus> {
    const row = await this.getOwned(uploadId, ownerUserId);
    if (this.isExpired(row)) {
      await this.cancel(ownerUserId, uploadId);
      throw new NotFoundError("上传会话已过期");
    }
    return this.toStatus(row, await this.uploadedChunks(uploadId));
  }

  async saveChunk(ownerUserId: number, uploadId: string, chunkIndex: number, request: AsyncIterable<Uint8Array>, contentLength?: number): Promise<ChunkUploadStatus> {
    this.assertUploadId(uploadId);
    return this.withLock(uploadId, async () => {
      const row = await this.getOwned(uploadId, ownerUserId);
      if (this.isExpired(row)) throw new AppError("上传会话已过期，请重新开始上传");
      if (row.status === COMPLETED) return this.toStatus(row, await this.uploadedChunks(uploadId));
      if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= row.total_chunks) throw new ValidationError("分片编号不正确");
      const expectedSize = this.chunkLength(row, chunkIndex);
      if (contentLength != null && contentLength !== expectedSize) throw new ValidationError("分片大小不正确");

      const directory = this.files.chunkDirectory(uploadId);
      await mkdir(directory, { recursive: true });
      const target = this.files.chunkPath(uploadId, chunkIndex);
      const temporary = `${target}.${randomUUID()}.tmp`;
      let received = 0;
      const counter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          received += chunk.length;
          if (received > expectedSize) callback(new ValidationError("分片大小不正确"));
          else callback(null, chunk);
        }
      });
      try {
        await pipeline(Readable.from(request), counter, createWriteStream(temporary, { flags: "wx" }));
        if (received !== expectedSize) throw new ValidationError("分片大小不正确");
        await rename(temporary, target);
        await this.db("sys_file_upload_chunk").insert({
          upload_id: uploadId,
          chunk_index: chunkIndex,
          chunk_size: received,
          storage_path: target,
          create_time: new Date()
        }).onConflict(["upload_id", "chunk_index"]).merge({ chunk_size: received, storage_path: target });
        const uploaded = await this.uploadedChunks(uploadId);
        await this.db("sys_file_upload").where({ upload_id: uploadId }).update({ uploaded_chunks: JSON.stringify(uploaded), update_time: new Date() });
      } finally {
        await rm(temporary, { force: true });
      }
      return this.toStatus(row, await this.uploadedChunks(uploadId));
    });
  }

  async complete(ownerUserId: number, uploadId: string): Promise<ChunkUploadStatus> {
    this.assertUploadId(uploadId);
    return this.withLock(uploadId, async () => {
      const row = await this.getOwned(uploadId, ownerUserId);
      if (this.isExpired(row)) throw new AppError("上传会话已过期，请重新开始上传");
      if (row.status === COMPLETED) return this.toStatus(row, await this.uploadedChunks(uploadId));
      const chunks = await this.db("sys_file_upload_chunk").where({ upload_id: uploadId }).orderBy("chunk_index");
      const uploaded = chunks.map((chunk: { chunk_index: number }) => chunk.chunk_index);
      if (uploaded.length !== row.total_chunks || uploaded.some((index: number, position: number) => index !== position)) {
        throw new AppError("分片尚未全部上传", 500, { uploadedChunks: uploaded });
      }
      for (const chunk of chunks as Array<{ chunk_index: number; chunk_size: number | string; storage_path: string }>) {
        if (Number(chunk.chunk_size) !== this.chunkLength(row, chunk.chunk_index)) throw new AppError("分片大小不正确，请重新上传该分片");
      }

      const mergedPath = `${this.files.chunkDirectory(uploadId)}.merged-${randomUUID()}`;
      try {
        for (const chunk of chunks as Array<{ storage_path: string }>) {
          await pipeline(createReadStream(chunk.storage_path), createWriteStream(mergedPath, { flags: "a" }));
        }
        const merged = await stat(mergedPath);
        if (merged.size !== Number(row.file_size)) throw new AppError("合并后的文件大小不正确");
        const stored = {
          absolutePath: this.files.storage.localPath(row.storage_key!) ?? `s3://${row.storage_key}`,
          relativePath: row.storage_key!,
          originalFilename: row.original_filename,
          newFileName: basename(row.storage_key!)
        };
        await this.files.putPrepared(stored, mergedPath, row.content_type);
        await this.db("sys_file_upload").where({ upload_id: uploadId }).update({ status: COMPLETED, update_time: new Date() });
        await this.removeChunks(uploadId);
        await rm(this.files.chunkDirectory(uploadId), { recursive: true, force: true });
        return this.toStatus({ ...row, status: COMPLETED }, uploaded);
      } finally {
        await rm(mergedPath, { force: true });
      }
    });
  }

  async cancel(ownerUserId: number, uploadId: string): Promise<void> {
    this.assertUploadId(uploadId);
    await this.withLock(uploadId, async () => {
      const row = await this.getOwned(uploadId, ownerUserId);
      if (row.status === COMPLETED) throw new AppError("上传已完成，不能取消");
      await this.removeChunks(uploadId);
      await rm(this.files.chunkDirectory(uploadId), { recursive: true, force: true });
      await this.db("sys_file_upload").where({ upload_id: uploadId }).del();
    });
  }

  async cleanupExpired(): Promise<void> {
    const rows = await this.db<UploadRow>("sys_file_upload").where("expires_at", "<", new Date());
    for (const row of rows) {
      await this.removeChunks(row.upload_id);
      await rm(this.files.chunkDirectory(row.upload_id), { recursive: true, force: true });
      await this.db("sys_file_upload").where({ upload_id: row.upload_id }).del();
    }
  }

  private async uploadedChunks(uploadId: string): Promise<number[]> {
    const rows = await this.db("sys_file_upload_chunk").where({ upload_id: uploadId }).select("chunk_index").orderBy("chunk_index");
    return rows.map((row: { chunk_index: number | string }) => Number(row.chunk_index));
  }

  private async removeChunks(uploadId: string): Promise<void> {
    await this.db("sys_file_upload_chunk").where({ upload_id: uploadId }).del();
  }

  private async getOwned(uploadId: string, ownerUserId: number): Promise<UploadRow> {
    this.assertUploadId(uploadId);
    const row = await this.db<UploadRow>("sys_file_upload").where({ upload_id: uploadId, owner_user_id: ownerUserId }).first();
    if (!row) throw new NotFoundError("上传会话不存在");
    return row;
  }

  private toStatus(row: UploadRow, uploadedChunks: number[]): ChunkUploadStatus {
    const completedChunks = row.status === COMPLETED
      ? Array.from({ length: Number(row.total_chunks) }, (_value, index) => index)
      : uploadedChunks;
    return {
      uploadId: row.upload_id,
      originalFilename: row.original_filename,
      fileSize: Number(row.file_size),
      chunkSize: Number(row.chunk_size),
      totalChunks: Number(row.total_chunks),
      uploadedChunks: completedChunks,
      status: row.status,
      completed: row.status === COMPLETED,
      ...(row.storage_key ? { storageKey: row.storage_key } : {})
    };
  }

  private chunkLength(row: UploadRow, chunkIndex: number): number {
    return Math.min(Number(row.chunk_size), Number(row.file_size) - chunkIndex * Number(row.chunk_size));
  }

  private assertFileSize(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0 || value > this.maxFileSize) {
      throw new AppError(`文件大小必须在1字节到${Math.floor(this.maxFileSize / 1024 / 1024)}MB之间`);
    }
    return value;
  }

  private assertChunkSize(value: number): number {
    if (!Number.isSafeInteger(value) || value < 1024 * 1024 || value > 50 * 1024 * 1024) {
      throw new ValidationError("分片大小必须在1MB到50MB之间");
    }
    return value;
  }

  private assertStorageFolder(value: string | undefined): string {
    const folder = value?.trim() || "upload";
    if (!/^upload(?:\/[A-Za-z0-9_-]+){0,4}$/.test(folder)) throw new ValidationError("存储目录不正确");
    return folder;
  }

  private assertUploadId(uploadId: string): void {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uploadId)) {
      throw new ValidationError("上传会话编号不正确");
    }
  }

  private isExpired(row: UploadRow): boolean {
    return new Date(row.expires_at).getTime() <= Date.now();
  }

  private async withLock<T>(uploadId: string, action: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(uploadId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    const currentQueued = previous.then(() => current);
    this.locks.set(uploadId, currentQueued);
    await previous;
    try { return await action(); } finally {
      release();
      if (this.locks.get(uploadId) === currentQueued) this.locks.delete(uploadId);
    }
  }
}
