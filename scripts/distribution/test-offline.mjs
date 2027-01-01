import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { x } from "tar";
import { sha256, verify } from "./tree.mjs";

const { version } = JSON.parse(await readFile(resolve(import.meta.dirname, "../../package.json"), "utf8"));
const dir = resolve(process.argv[2] || "releases");
const name = "orbit-admin-offline-" + version + "-linux-x64";
const file = join(dir, name + ".tar.gz");
const temp = await mkdtemp(join(tmpdir(), "rh-package-"));
try {
  assert.equal((await readFile(file + ".sha256", "utf8")).trim().split(/\s+/)[0], await sha256(file));
  await x({ file, cwd: temp, strict: true });
  const contents = await readdir(temp);
  assert.deepEqual(contents, [name]);
  const root = join(temp, name);
  const info = await verify(root);
  assert.equal(info.kind, "offline");
  assert.equal(info.version, version);
  for (const path of [".env", "uploads", "data", "packages", "dist/commands/issuer.js", "dist/commands/issuer.d.ts", "docs/extensions/DEVELOPMENT.md"]) {
    assert(!existsSync(join(root, path)), "离线包误带了 " + path);
  }
  console.log(name, "已核对", info.files, "个文件");
  execFileSync("docker", [
    "run", "--rm", "--pull=never", "--network", "none", "--read-only", "--cap-drop=ALL",
    "--security-opt", "no-new-privileges", "--user", process.getuid() + ":" + process.getgid(),
    "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=512m", "-v", root + ":/app:ro",
    "-v", join(import.meta.dirname, "exercise.mjs") + ":/exercise.mjs:ro", "-w", "/app",
    "--entrypoint", "/app/bin/node", process.env.OFFLINE_TEST_IMAGE || "node:24-bookworm-slim", "/exercise.mjs"
  ], { stdio: "inherit", timeout: 240000 });
} finally { await rm(temp, { recursive: true, force: true }); }
