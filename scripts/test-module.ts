import { execFileSync } from "node:child_process";
import { mkdtemp, cp, readFile, writeFile, mkdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import assert from "node:assert/strict";
import { registries } from "./module-registry.js";

const root = resolve(import.meta.dirname, "..");
const project = await mkdtemp(join(tmpdir(), "rh-module-build-"));
const execute = (...args: string[]) => execFileSync(process.execPath, args, { cwd: project, encoding: "utf8", timeout: 180_000, stdio: "pipe" });
const script = (file: string, ...args: string[]) => execute("--import", "tsx", "scripts/" + file + ".ts", ...args);
const archive = "equipment.zip";
const installer = (...args: string[]) => script("module", archive, ...args);
const read = (key: string) => readFile(join(project, key), "utf8");
const write = async (key: string, content: string) => {
  await mkdir(dirname(join(project, key)), { recursive: true });
  await writeFile(join(project, key), content);
};
const copy = async (key: string) => cp(join(root, key), join(project, key), {
  recursive: true, filter: path => !path.endsWith("/extensions")
});

try {
  for (const key of [
    "src", "web/src", "scripts/module.ts", "scripts/module-registry.ts", "scripts/equipment-example.ts",
    "test/helpers.ts", "test/native.integration.test.ts", "package.json", "tsconfig.json", "tsconfig.build.json",
    "vitest.config.ts", "web/index.html", "web/package.json", "web/tsconfig.json", "web/tsconfig.app.json",
    "web/tsconfig.node.json", "web/vite.config.ts"
  ]) await copy(key);
  for (const dir of ["node_modules", "web/node_modules"]) await symlink(join(root, dir), join(project, dir), "dir");
  for (const [key, content] of Object.entries(registries([]))) await write(key, content);
  const core = ["src/app.ts", "src/middleware/auth.ts", "web/src/layouts/AppShell.vue",
    "web/src/views/resources/ResourceView.vue", "web/src/router/index.ts"];
  const before = await Promise.all(core.map(read));
  console.log(script("equipment-example", archive));
  assert.match(installer(), /仅预检/);
  await assert.rejects(read("src/extensions/equipment/module.json"), { code: "ENOENT" });
  assert.match(installer("--apply"), /已写入 9 个文件/);
  assert.match(installer("--apply"), /已写入 0 个文件/);
  assert.deepEqual(await Promise.all(core.map(read)), before);
  console.log("已由空注册表安装设备台账，认证、路由、主布局、通用表格未改动");
  execute("node_modules/typescript/bin/tsc", "-p", "tsconfig.build.json");
  execFileSync("npm", ["--prefix", "web", "run", "build"], { cwd: project, timeout: 180000, encoding: "utf8" });
  console.log(execute("node_modules/vitest/vitest.mjs", "run", "test/equipment.generated.test.ts", "test/native.integration.test.ts"));
  const index = "src/extensions/equipment/index.ts";
  const custom = (await read(index)) + "\n// customer-specific rules\n";
  await write(index, custom);
  assert.match(installer("--regenerate", "--apply"), /已写入 0 个文件/);
  assert.equal(await read(index), custom);
  const generated = "web/src/extensions/equipment/resource.generated.ts";
  const local = (await read(generated)) + "\n// local edit\n";
  await write(generated, local);
  assert.throws(() => installer("--regenerate", "--apply"), /发现本地修改/);
  assert.equal(await read(generated), local);
  assert.deepEqual(await Promise.all(core.map(read)), before);
  console.log("空白生成、安装、前后端构建、数据范围、导出和再生成冲突检查通过");
} finally { await rm(project, { recursive: true, force: true }); }
