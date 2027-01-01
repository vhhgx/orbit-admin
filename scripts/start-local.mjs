import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
process.chdir(root);
const [major, minor] = process.versions.node.split(".").map(Number);
if (!((major === 22 && minor >= 20) || (major === 24 && minor >= 12) || major > 24)) {
  throw new Error("请先按 .nvmrc 选择 Node.js 版本，再执行 npm run demo 或 npm run starter");
}
for (const [dir, dependency] of [[".", "tsx"], ["web", "vite"]]) {
  const location = resolve(dir, "node_modules");
  if (existsSync(resolve(location, dependency, "package.json"))) continue;
  if (existsSync(location)) throw new Error(`${location} 中缺少 ${dependency}，请核对已有安装，在 ${dir} 运行 npm ci 后重试`);
  console.log(`首次使用，正在安装 ${dir} 的锁定依赖`);
  const result = spawnSync(process.execPath, [process.env.npm_execpath, "ci", "--include=dev", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: resolve(dir), stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${dir} 安装失败，请核对 npm 镜像、Node 版本和磁盘空间`);
}
// No project .env or external database is used by the standalone starter.
process.env.DOTENV_CONFIG_PATH = resolve("node_modules/.orbit-admin-no-env");
const { register } = await import("tsx/esm/api");
register();
await import("../web/local.ts");
