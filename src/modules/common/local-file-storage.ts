import { createReadStream, mkdirSync } from "node:fs";
import { access, copyFile, rm, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import type { Readable } from "node:stream";
import { AppError, NotFoundError } from "../../shared/errors.js";
import type { FileStorage, FileStorageObject } from "./file-storage.js";

export class LocalFileStorage implements FileStorage {
  readonly driver = "local" as const;
  readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
    mkdirSync(this.root, { recursive: true });
  }

  async put(key: string, sourcePath: string): Promise<FileStorageObject> {
    const target = this.safePath(key);
    mkdirSync(resolve(target, ".."), { recursive: true });
    await copyFile(sourcePath, target);
    const info = await stat(target);
    return { size: info.size };
  }

  async stat(key: string): Promise<FileStorageObject> {
    try {
      const info = await stat(this.safePath(key));
      if (!info.isFile()) throw new NotFoundError("文件不存在");
      return { size: info.size };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new NotFoundError("文件不存在");
      throw error;
    }
  }

  async open(key: string, range?: { start: number; end: number }): Promise<Readable> {
    await this.stat(key);
    return createReadStream(this.safePath(key), range);
  }

  async delete(key: string): Promise<void> {
    await rm(this.safePath(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      await access(this.safePath(key));
      return true;
    } catch { return false; }
  }

  localPath(key: string): string { return this.safePath(key); }

  private safePath(key: string): string {
    const target = resolve(this.root, key);
    if (target !== this.root && !target.startsWith(`${this.root}${sep}`)) throw new AppError("资源文件非法，不允许下载");
    return target;
  }
}
