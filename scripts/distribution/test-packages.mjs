import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { access, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { x } from "tar";
import { sha256, verify } from "./tree.mjs";

const release = resolve(process.argv[2] || "releases");
const temp = await mkdtemp(join(tmpdir(), "rh-distribution-test-"));
const core = JSON.parse(await readFile(resolve(import.meta.dirname, "../../package.json"), "utf8"));
async function extract(kind, name) {
  const path = join(release, name + ".tar.gz");
  assert.equal((await readFile(path + ".sha256", "utf8")).trim().split(/\s+/)[0], await sha256(path));
  await x({ file: path, cwd: temp, strict: true });
  const folder = join(temp, name);
  const info = await verify(folder);
  assert.equal(info.kind, kind);
  assert.equal(name, "orbit-admin-" + kind + "-" + info.version);
  console.log(name, "已核对", info.files, "个文件");
  return folder;
}

async function links(root) {
  const docs = (await readdir(join(root, "docs"), { recursive: true })).filter(key => key.endsWith(".md")).map(key => "docs/" + key);
  for (const key of ["README.md", ...docs]) {
    const file = join(root, key);
    const content = await readFile(file, "utf8");
    for (const [, path] of content.matchAll(/\[[^\]\n]*\]\(([^) \n]+)\)/g)) {
      if (/^https?:\/\//.test(path) || path.startsWith("#")) continue;
      const target = resolve(dirname(file), path.split("#")[0]);
      assert.ok(target.startsWith(root + "/"), "文档链接超出范围 " + path);
      await access(target);
    }
  }
}
try {
  const files = await readdir(release);
  const pro = files.filter(name => /^orbit-admin-pro-\d+\.\d+\.\d+\.tar\.gz$/.test(name));
  assert.equal(pro.length, 1, "请在同一目录准备一份服务分析组件包");
  const component = await extract("pro", pro[0].slice(0, -7));
  assert.deepEqual((await readdir(component)).sort(), ["FILES.json", "README.md", "support-analysis.mjs"]);
  // Verify the installed file list also detects corruption after download.
  const readme = join(component, "README.md");
  const original = await readFile(readme);
  await writeFile(readme, "integrity test");
  await assert.rejects(() => verify(component), /安装文件与清单不一致/);
  await writeFile(readme, original);
  await verify(component);
  const dev = await extract("developer", "orbit-admin-developer-" + core.version);
  for (const excluded of ["node_modules", "web/node_modules", ".env", "web/src", "data", "uploads", "packages/support-pro", "docs/product/evidence"]) {
    assert(!existsSync(join(dev, excluded)), "发行包误带了 " + excluded);
  }
  await links(dev);
  const installed = JSON.parse(await readFile(join(dev, "DEPENDENCIES.json"), "utf8"));
  console.log("文档链接均可用，发行依赖数", installed.dependencies.length, "人工复核", installed.manual);
  const npm = (...args) => execFileSync("npm", args, {
    cwd: dev, timeout: 600000, stdio: "inherit",
    env: { ...process.env, TEST_SUPPORT_COMPONENT: component, npm_config_prefer_offline: "true" }
  });
  // Bootstrap must work without copying a pre-existing dependency tree or an environment file.
  npm("run", "starter", "--", "--check");
  npm("run", "demo", "--", "--check");
  npm("run", "typecheck");
  npm("run", "build");
  npm("--prefix", "web", "run", "build");
  npm("run", "test:acceptance");
  npm("run", "test:product");
  npm("run", "test:delivery");
  npm("run", "test:layout");
  npm("exec", "vitest", "--", "run", "test/release.integration.test.ts", "test/upgrade.integration.test.ts", "test/support.integration.test.ts");
  npm("run", "test:module");
  console.log("两份独立发行包启动、构建、扩展、授权和升级复测通过");
} finally {
  await rm(temp, { recursive: true, force: true });
}
