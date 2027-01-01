import type { Readable } from "node:stream";
import type { AppConfig } from "../../config/env.js";
import { LocalFileStorage } from "./local-file-storage.js";
import { S3FileStorage } from "./s3-file-storage.js";

export interface FileStorageObject {
  size: number;
  contentType?: string;
}

export interface FileStorage {
  readonly driver: "local" | "s3";
  put(key: string, sourcePath: string, contentType?: string): Promise<FileStorageObject>;
  stat(key: string): Promise<FileStorageObject>;
  open(key: string, range?: { start: number; end: number }): Promise<Readable>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  localPath(key: string): string | undefined;
}

export function createFileStorage(config: AppConfig): FileStorage {
  return config.FILE_STORAGE_DRIVER === "s3"
    ? new S3FileStorage(config)
    : new LocalFileStorage(config.PROFILE_PATH);
}
