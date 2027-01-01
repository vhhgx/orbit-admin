import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  S3Client,
  S3ServiceException
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import type { AppConfig } from "../../config/env.js";
import { NotFoundError } from "../../shared/errors.js";
import type { FileStorage, FileStorageObject } from "./file-storage.js";

export class S3FileStorage implements FileStorage {
  readonly driver = "s3" as const;
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly prefix: string;
  private readonly autoCreate: boolean;
  private ready?: Promise<void>;

  constructor(config: AppConfig) {
    this.bucket = config.S3_BUCKET;
    this.prefix = config.S3_PREFIX.replace(/^\/+|\/+$/g, "");
    this.autoCreate = config.S3_AUTO_CREATE_BUCKET;
    const credentials = config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY
      ? { accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY }
      : undefined;
    this.client = new S3Client({
      region: config.S3_REGION,
      forcePathStyle: config.S3_FORCE_PATH_STYLE,
      ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT } : {}),
      ...(credentials ? { credentials } : {})
    });
  }

  async put(key: string, sourcePath: string, contentType?: string): Promise<FileStorageObject> {
    await this.ensureReady();
    const info = await stat(sourcePath);
    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Key: this.objectKey(key),
        Body: createReadStream(sourcePath),
        ContentLength: info.size,
        ContentType: contentType || undefined
      }
    });
    await upload.done();
    return { size: info.size, ...(contentType ? { contentType } : {}) };
  }

  async stat(key: string): Promise<FileStorageObject> {
    await this.ensureReady();
    try {
      const result = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: this.objectKey(key) }));
      return {
        size: Number(result.ContentLength ?? 0),
        ...(result.ContentType ? { contentType: result.ContentType } : {})
      };
    } catch (error) {
      if (isMissing(error)) throw new NotFoundError("文件不存在");
      throw error;
    }
  }

  async open(key: string, range?: { start: number; end: number }): Promise<Readable> {
    await this.ensureReady();
    try {
      const result = await this.client.send(new GetObjectCommand({
        Bucket: this.bucket,
        Key: this.objectKey(key),
        ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {})
      }));
      if (!result.Body) throw new NotFoundError("文件不存在");
      if (result.Body instanceof Readable) return result.Body;
      return Readable.fromWeb(result.Body.transformToWebStream() as never);
    } catch (error) {
      if (isMissing(error)) throw new NotFoundError("文件不存在");
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await this.ensureReady();
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.objectKey(key) }));
  }

  async exists(key: string): Promise<boolean> {
    try { await this.stat(key); return true; } catch (error) {
      if (error instanceof NotFoundError) return false;
      throw error;
    }
  }

  localPath(): undefined { return undefined; }

  async listObjects() {
    const items = [];
    const prefix = this.prefix ? this.prefix + "/" : "";
    let token: string | undefined;
    do {
      const page = await this.client.send(new ListObjectsV2Command({
        Bucket: this.bucket, Prefix: prefix, ...(token ? { ContinuationToken: token } : {})
      }));
      for (const obj of page.Contents ?? []) {
        if (!obj.Key || obj.Key.endsWith("/")) continue;
        items.push({ key: obj.Key.slice(prefix.length), bytes: obj.Size, etag: obj.ETag });
      }
      token = page.NextContinuationToken;
    } while (token);
    return items;
  }

  close() { this.client.destroy(); }

  private objectKey(key: string): string {
    return this.prefix ? `${this.prefix}/${key}` : key;
  }

  private async ensureReady(): Promise<void> {
    this.ready ??= this.prepareBucket();
    await this.ready;
  }

  private async prepareBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      if (!this.autoCreate || !isMissing(error)) throw error;
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    }
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof S3ServiceException
    && (error.$metadata.httpStatusCode === 404 || error.name === "NotFound" || error.name === "NoSuchKey" || error.name === "NoSuchBucket");
}
