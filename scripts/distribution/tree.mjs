import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function sha256(file) {
  const hash = createHash("sha256");
  for await (const data of createReadStream(file)) hash.update(data);
  return hash.digest("hex");
}

async function tree(folder) {
  const paths = [];
  async function collect(sub = "") {
    for (const entry of await readdir(join(folder, sub), { withFileTypes: true })) {
      const key = sub ? sub + "/" + entry.name : entry.name;
      if (entry.isDirectory()) await collect(key);
      else if (!entry.isFile()) throw new Error("安装包仅允许普通文件 " + key);
      else if (key !== "FILES.json") paths.push(key);
    }
  }
  await collect();
  const records = [];
  paths.sort();
  for (let i = 0; i < paths.length; i += 20) {
    records.push(...await Promise.all(paths.slice(i, i + 20).map(async path => [path, await sha256(join(folder, path))])));
  }
  return records;
}

export async function manifest(folder, kind, version) {
  const files = await tree(folder);
  await writeFile(join(folder, "FILES.json"), JSON.stringify({ kind, version, files }) + "\n", { flag: "wx" });
  return files.length;
}

export async function verify(folder) {
  const file = join(folder, "FILES.json");
  if (!(await lstat(file)).isFile()) throw new Error("安装包缺少完整性清单");
  const { kind, version, files } = JSON.parse(await readFile(file, "utf8"));
  const actual = await tree(folder);
  if (JSON.stringify(actual) !== JSON.stringify(files)) {
    const expected = new Map(files);
    const mismatch = actual.find(([key, hash]) => expected.get(key) !== hash);
    throw new Error("安装文件与清单不一致 " + (mismatch?.[0] || "请检查缺失文件"));
  }
  return { kind, version, files: files.length, verified: true };
}
