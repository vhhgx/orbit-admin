import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, copyFile, cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, relative, basename } from "node:path";
import { tmpdir } from "node:os";
import { c } from "tar";
import { manifest, sha256 } from "./tree.mjs";
import { notices } from "./licenses.mjs";

const root = resolve(import.meta.dirname, "../..");
const [kind, ...args] = process.argv.slice(2);
const dest = resolve(args.find(arg => !arg.startsWith("--")) || join(root, "releases"));
const info = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const pro = kind === "pro";
const offline = kind === "offline";
if (!["pro", "offline", "developer"].includes(kind)) throw new Error("请选择 offline / developer / pro");
if (offline && (process.platform !== "linux" || process.arch !== "x64" || !process.report.getReport().header.glibcVersionRuntime)) {
  throw new Error("本离线包在 Linux x64 glibc 构建机上制作");
}
const version = pro ? (await import("../../packages/support-pro/support-analysis.mjs")).manifest.version : info.version;
const name = "orbit-admin-" + kind + "-" + version + (offline ? "-linux-x64" : "");
const output = join(dest, name + ".tar.gz");
const work = await mkdtemp(join(tmpdir(), "rh-build-"));
const stage = join(work, name);
const json = v => JSON.stringify(v, null, 2) + "\n";
async function include(path, target = path) {
  const source = join(root, path);
  const destination = join(stage, target);
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination, {
    recursive: true, filter: async file => {
      const key = relative(root, file);
      const entry = await lstat(file);
      if (entry.isSymbolicLink()) throw new Error("打包源含符号链接 " + key);
      if (/^(?:node_modules|\.git|uploads|coverage|\.cache|test-results|evidence)$/.test(basename(file))) return false;
      if (/(^|\/)\.env(?!\.example$)|\.(?:log|sqlite|db|key|pem|bak|tsbuildinfo|local|p12|swp)$/i.test(key)) throw new Error("打包源含本地配置或密钥 " + key);
      if (offline && key === "docs/extensions/DEVELOPMENT.md") return false;
      if (offline && entry.isFile() && key.startsWith("dist/")) {
        if (key.endsWith(".map") || /^dist\/commands\/issuer\.(?:d\.ts|js)$/.test(key)) return false;
        const source = key.replace(/^dist\//, "src/").replace(/\.(?:d\.ts|js)$/, ".ts");
        if (!/\.(?:d\.ts|js)$/.test(key) || !existsSync(join(root, source))) {
          throw new Error("存在无法对应当前源码的构建文件，请核对后重新构建 " + key);
        }
      }
      return true;
    }
  });
}
async function assemble() {
  if (pro) {
    await include("packages/support-pro/support-analysis.mjs", "support-analysis.mjs");
    await include("packages/support-pro/README.md", "README.md");
    return;
  }
  for (const path of ["package.json", "package-lock.json", "generator-templates", "docs/extensions", "web/LICENSE"]) await include(path);
  if (offline) {
    if (!args.includes("--reuse-build")) {
      execFileSync("npm", ["run", "build"], { cwd: root, stdio: "inherit" });
      execFileSync("npm", ["--prefix", "web", "run", "build"], { cwd: root, stdio: "inherit" });
    }
    if ((await import("../../dist/shared/release.js")).version !== version) throw new Error("主程序版本不一致");
    for (const path of ["dist", "web/dist", "src/extensions", "src/shared/extension-pages.ts", "web/src/extensions"]) await include(path);
    await include("scripts/distribution/offline.mjs", "offline.mjs");
    await include("scripts/distribution/tree.mjs", "tree.mjs");
    await include("docs/product/OFFLINE.md", "README.md");
    await mkdir(join(stage, "bin"));
    await copyFile(process.execPath, join(stage, "bin/node"));
    await chmod(join(stage, "bin/node"), 0o755);
    await copyFile(process.env.NODE_LICENSE_FILE || resolve(dirname(process.execPath), "../LICENSE"), join(stage, "bin/LICENSE"));
    execFileSync("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-bin-links", "--no-audit", "--no-fund",
      args.includes("--offline") ? "--offline" : "--prefer-offline"], { cwd: stage, stdio: "inherit" });
    execFileSync(process.execPath, ["--input-type=commonjs", "-e",
      "const D=require('better-sqlite3');new D(':memory:').close();require('@napi-rs/canvas').createCanvas(2,2)"], { cwd: stage });
    await writeFile(join(stage, "package.json"), json({ name: info.name, version, type: "module", private: true, engines: info.engines }));
  } else {
    for (const path of [".env.example", ".gitignore", ".dockerignore", ".nvmrc", "Dockerfile", "README.md", "compose.yaml",
      "eslint.config.js", "tsconfig.json", "tsconfig.build.json", "vitest.config.ts", "playwright.config.ts", "src", "scripts", "test",
      "e2e", "observability", "docs/product", "docs/README.md",
      "web/components.json", "web/index.html", "web/local.ts", "web/package.json", "web/package-lock.json",
      "web/src", "web/test", "web/tsconfig.json", "web/tsconfig.app.json", "web/tsconfig.node.json", "web/vite.config.ts"]) await include(path);
    if (existsSync(join(root, "docs/code-audit-2026-12-31.md"))) await include("docs/code-audit-2026-12-31.md");
    // Historical UI captures are local review materials, absent from a developer distribution.
    const brief = join(stage, "docs/product/PRODUCT-BRIEF.md");
    const content = await readFile(brief, "utf8");
    await writeFile(brief, content.replace(/\[([^\]]+)\]\(evidence\/[^)]+\)/g, "$1（基线截图仅存于原工作区）"));
  }
  const scan = await notices(root, stage, offline);
  console.log("运行依赖清单", scan);
}
try {
  await mkdir(dest, { recursive: true });
  if (existsSync(output) || existsSync(output + ".sha256")) throw new Error("目标文件已存在，请指定新输出目录 " + output);
  await mkdir(stage, { mode: 0o755 });
  await assemble();
  const count = await manifest(stage, kind, version);
  await c({ cwd: work, file: output, flags: "wx", portable: true, gzip: { level: 6 }, jobs: 8 }, [name]);
  const hash = await sha256(output);
  await writeFile(output + ".sha256", hash + "  " + basename(output) + "\n", { flag: "wx" });
  console.log(json({ output, version, files: count, bytes: (await lstat(output)).size, sha256: hash }));
} finally { await rm(work, { recursive: true, force: true }); }
