import { registries } from "./module-registry.js";
import { lstat, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import JSZip from "jszip";
import { parseDefinition, type Definition } from "../src/modules/atelier/definition.js";
import { renderDefinition } from "../src/modules/generator/native.js";
import { extensionPages } from "../src/shared/extension-pages.js";

const args = process.argv.slice(2);
const archive = args.find(arg => !arg.startsWith("-"));
const apply = args.includes("--apply");
const regenerate = args.includes("--regenerate");
if (!archive) throw new Error("npm run module -- 生成包.zip [--apply] [--regenerate]");
const root = process.cwd();
if ((await stat(archive)).size > 8 * 1024 * 1024) throw new Error("生成包过大");
const zip = await JSZip.loadAsync(await readFile(archive));
const defs: Definition[] = [];
for (const file of zip.file(/^src\/extensions\/[a-z][a-z0-9]{1,31}\/module\.json$/)) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of new Readable().wrap(file.nodeStream("nodebuffer"))) {
    size += chunk.length;
    if (size > 256 * 1024) throw new Error("模块定义过大");
    parts.push(chunk);
  }
  const def = parseDefinition(JSON.parse(Buffer.concat(parts).toString("utf8")));
  if (file.name !== "src/extensions/" + def.id + "/module.json" || defs.some(d => d.id === def.id)) throw new Error("模块路径不一致或重复");
  defs.push(def);
}
if (!defs.length || defs.length > 20) throw new Error("一次仅支持 1 到 20 个揽星模块");
const pages = new Map(extensionPages.map(p => [p.id, p]));
const writes = new Map<string, string>();
const conflicts: string[] = [];
const previous = new Map<string, string | null>();

async function read(path: string): Promise<string | null> {
  const target = resolve(root, path);
  if (!target.startsWith(join(root, "/"))) throw new Error("非法路径");
  let position = root;
  for (const part of path.split("/")) {
    position = join(position, part);
    const s = await lstat(position).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return undefined;
      throw e;
    });
    if (!s) return null;
    if (s.isSymbolicLink()) throw new Error("不允许写入符号链接 " + position);
  }
  return readFile(target, "utf8");
}
const tables = new Map<string, string>();
for (const page of pages.values()) {
  const def = parseDefinition(JSON.parse(await read("src/extensions/" + page.id + "/module.json") ?? "null"));
  tables.set(def.table.toLowerCase(), def.id);
}

for (const def of defs) {
  console.log("预检", def.id, def.title, def.table);
  if (tables.has(def.table.toLowerCase()) && tables.get(def.table.toLowerCase()) !== def.id) conflicts.push("业务表已被占用 " + def.table);
  tables.set(def.table.toLowerCase(), def.id);
  const existing = await read("src/extensions/" + def.id + "/module.json");
  const old = existing && parseDefinition(JSON.parse(existing));
  if (old && old.table !== def.table) conflicts.push("模块已关联另一张表 " + old.table);
  const generated = old ? renderDefinition(old).files : {};
  for (const [name, content] of Object.entries(renderDefinition(def).files)) {
    const before = await read(name);
    if (before === content) continue;
    if (before !== null) {
      if (old && /\/index\.(ts|vue)$/.test(name)) { console.log("保留手写文件", name); continue; }
      if (!old || before !== generated[name]) { conflicts.push("发现本地修改，请先合并 " + name); continue; }
      if (!regenerate) { conflicts.push("更新生成区需加 --regenerate " + name); continue; }
    }
    previous.set(name, before);
    writes.set(name, content);
  }
  pages.set(def.id, { id: def.id, title: def.title });
}

const after = registries([...pages.values()].sort((a, b) => a.id.localeCompare(b.id)));
for (const [path, baseline] of Object.entries(registries(extensionPages))) {
  const before = await read(path);
  if (before !== baseline) conflicts.push("注册清单已修改，请先合并 " + path);
  const next = after[path as keyof typeof after];
  if (before !== next) { previous.set(path, before); writes.set(path, next); }
}
for (const name of writes.keys()) console.log(previous.get(name) == null ? "新增" : "更新", name);
if (conflicts.length) {
  console.error(conflicts.join("\n"));
  process.exitCode = 1;
} else if (!apply) console.log("仅预检。确认变更后加 --apply 写入。");
else {
  const committed: string[] = [];
  try {
    for (const [name, content] of writes) {
      await mkdir(dirname(name), { recursive: true });
      const tmp = name + "." + randomUUID();
      try {
        await writeFile(tmp, content, { flag: "wx" });
        if (await read(name) !== previous.get(name)) throw new Error("文件已在预检后变更 " + name);
        await rename(tmp, name);
        committed.push(name);
      } finally { await rm(tmp, { force: true }); }
    }
    console.log("已写入", writes.size, "个文件。请构建、测试、重启后在业务模块中启用。");
  } catch (error) {
    for (const name of committed.reverse()) {
      const before = previous.get(name);
      if (before == null) await rm(name, { force: true });
      else await writeFile(name, before);
    }
    throw error;
  }
}
