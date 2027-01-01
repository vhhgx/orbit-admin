import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, copyFile, lstat, mkdir, readdir, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { AppError } from "../../shared/errors.js";

export function below(parent: string, path: string) {
  const child = relative(resolve(parent), resolve(path));
  return !child || !(child === ".." || child.startsWith(".." + sep) || isAbsolute(child));
}

export function inside(root: string, key: string) {
  if (!key || key.includes("\\") || key.includes("\0") || isAbsolute(key) ||
      key.split("/").some(part => !part || part === "." || part === ".." || /^[a-z]:/i.test(part))) throw new AppError("文件路径不安全");
  const file = resolve(root, key);
  if (!below(root, file)) throw new AppError("文件路径超出归档范围");
  return file;
}

export async function assertPlain(path: string) {
  if ((await lstat(path)).isSymbolicLink() || await realpath(path) !== resolve(path)) throw new AppError("归档不接受符号链接");
}

export async function ensurePrivate(path: string, fresh = false) {
  await mkdir(path, { mode: 0o700, recursive: !fresh });
  await assertPlain(path);
}

export async function exists(path: string) {
  try { await lstat(path); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export interface FileCheck { key: string; bytes: number; sha256: string }

export async function checksum(file: string) {
  const stream = createReadStream(file);
  const sum = createHash("sha256");
  for await (const data of stream) sum.update(data);
  return sum.digest("hex");
}

export async function inventory(root: string, copy?: string, filter?: (key: string) => boolean): Promise<FileCheck[]> {
  const result: FileCheck[] = [];
  async function visit(prefix: string) {
    const path = prefix ? inside(root, prefix) : resolve(root);
    await assertPlain(path);
    const info = await stat(path);
    if (info.isDirectory()) {
      for (const name of (await readdir(path)).sort()) await visit(prefix ? prefix + "/" + name : name);
    } else if (info.isFile() && prefix) {
      if (filter && !filter(prefix)) return;
      if (copy) {
        const dest = inside(copy, prefix);
        await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
        await copyFile(path, dest);
        await chmod(dest, 0o600);
        result.push({ key: prefix, bytes: info.size, sha256: await checksum(dest) });
      } else result.push({ key: prefix, bytes: info.size, sha256: await checksum(path) });
    } else throw new AppError("归档仅支持普通文件和目录");
  }
  if (await exists(root)) await visit("");
  return result;
}

export const customDirectories = ["src/extensions", "web/src/extensions", "docs/extensions", "dist/extensions"];
export const customFiles = ["src/shared/extension-pages.ts", "dist/shared/extension-pages.js"];
export async function collectCustomizations(projectRoot: string, dest: string) {
  for (const root of customDirectories) {
    const source = join(projectRoot, root);
    if (!await exists(source)) continue;
    await inventory(source, join(dest, root), key => /\.(?:[cm]?[jt]s|[cm]?[jt]sx|vue|css|scss|md|json|svg|png|webp)$/i.test(key) &&
      !key.split("/").some(seg => seg.startsWith(".") || seg === "node_modules"));
  }
  for (const file of customFiles) {
    const source = join(projectRoot, file);
    if (!await exists(source)) continue;
    await assertPlain(source);
    await mkdir(dirname(join(dest, file)), { recursive: true, mode: 0o700 });
    await copyFile(source, join(dest, file));
  }
}
