import { randomBytes, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { spawn } from "node:child_process";
import { verify } from "./tree.mjs";

process.umask(0o077);
const root = await realpath(import.meta.dirname);
const [action, folder, input] = process.argv.slice(2);
const help = [
  "bin/node offline.mjs verify",
  "INITIAL_ADMIN_PASSWORD=… bin/node offline.mjs install <new-instance>",
  "bin/node offline.mjs check <instance>",
  "bin/node offline.mjs start <instance>",
  "bin/node offline.mjs backup <instance>",
  "bin/node offline.mjs upgrade <new-instance> <backup-folder-or-tar.gz>"
].join("\n");
const secret = () => randomBytes(36).toString("base64url");
const configFile = "instance.json";

function run(env, script, args = [], interactive = false) {
  return new Promise((ok, fail) => {
    const child = spawn(process.execPath, [join(root, "dist", script + ".js"), ...args], {
      cwd: root, env, stdio: interactive ? "inherit" : ["ignore", "pipe", "inherit"]
    });
    let stdout = "";
    child.stdout?.on("data", chunk => { stdout += chunk; });
    const stop = () => child.kill("SIGTERM");
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    child.once("error", fail);
    child.once("close", code => {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      if (code === 0) ok(stdout);
      else fail(new Error("子命令未完成 " + script));
    });
  });
}

async function environment(instance, version) {
  const file = join(instance, configFile);
  const stats = await lstat(file);
  if (!stats.isFile() || (stats.mode & 0o077)) throw new Error("请将 instance.json 权限设为 600");
  const cfg = JSON.parse(await readFile(file, "utf8"));
  if (cfg.version !== version) throw new Error("实例版本不匹配，请用原版本备份后执行 upgrade");
  if (typeof cfg.secret !== "string" || cfg.secret.length < 32) throw new Error("登录密钥未正确配置");
  return {
    TZ: process.env.TZ || "Asia/Shanghai", PATH: join(root, "bin") + ":/usr/bin:/bin", HOME: instance,
    NODE_ENV: "production", REHEARSAL_MODE: process.env.REHEARSAL_MODE || "false", DOTENV_CONFIG_PATH: "/dev/null", DOTENV_CONFIG_QUIET: "true",
    JWT_SECRET: cfg.secret, DRUID_LOGIN_USERNAME: "monitor", DRUID_LOGIN_PASSWORD: cfg.monitor || "", DRUID_RESET_ENABLED: "false",
    HOST: process.env.HOST || cfg.host || "127.0.0.1", PORT: process.env.PORT || String(cfg.port || 8080),
    STATIC_WEB_ROOT: join(root, "web/dist"), PROFILE_PATH: join(instance, "files"), RELEASE_ROOT: join(instance, "backups"),
    SUPPORT_PUBLIC_KEY_FILE: process.env.SUPPORT_PUBLIC_KEY_FILE || cfg.publicKey || "",
    SUPPORT_COMPONENT_PATH: process.env.SUPPORT_COMPONENT_PATH || cfg.component || "",
    DB_CLIENT: "better-sqlite3", DB_FILENAME: join(instance, "workspace.sqlite"), GEN_ROOT: join(instance, "generated"),
    CACHE_DRIVER: "memory", SCHEDULER_STORE: "ram", FILE_STORAGE_DRIVER: "local", DATA_TASK_WORKERS_ENABLED: "true",
    HOSTED_ENABLED: "false", ADDRESS_ENABLED: "false", METRICS_ENABLED: "false", OTEL_ENABLED: "false"
  };
}
async function exists(path) {
  try { await lstat(path); return true; }
  catch (e) { if (e.code === "ENOENT") return false; throw e; }
}

async function bootstrap(destination, version) {
  const parent = dirname(destination);
  if (await exists(destination)) throw new Error("新实例目录必须尚不存在，原数据不会被覆盖");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  if (await realpath(parent) !== parent) throw new Error("请使用实际目录路径");
  const temp = await mkdtemp(join(parent, ".install-"));
  const candidate = join(temp, "candidate");
  const settings = { version, host: "127.0.0.1", port: 8080, secret: secret(), monitor: secret(), publicKey: "", component: "" };
  try {
    let migration;
    if (action === "upgrade") {
      if (!input) throw new Error(help);
      const config = join(temp, configFile);
      await writeFile(config, JSON.stringify(settings), { flag: "wx", mode: 0o600 });
      const env = await environment(temp, version);
      let source = resolve(input);
      if ((await lstat(source)).isFile()) {
        const archive = join(temp, "unpacked");
        await run(env, "commands/release", ["unpack", source, archive]);
        source = archive;
      }
      migration = JSON.parse(await run(env, "commands/release", ["upgrade", source, candidate]));
    } else {
      await mkdir(candidate);
      await mkdir(join(candidate, "files"));
    }
    await writeFile(join(candidate, configFile), JSON.stringify(settings, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    const env = await environment(candidate, version);
    if (action === "install") {
      const password = process.env.INITIAL_ADMIN_PASSWORD ?? "";
      if (password.trim() !== password || password.length < 12 || password.length > 20) throw new Error("请使用环境变量 INITIAL_ADMIN_PASSWORD 指定 12 至 20 个字符的管理员初始密码，首尾不要留空格");
      await run(env, "database/cli", ["migrate"]);
      await run({ ...env, INITIAL_ADMIN_PASSWORD: password }, "database/cli", ["seed", "--clean"]);
    }
    await chmod(env.DB_FILENAME, 0o600);
    const report = JSON.parse(await run(env, "commands/release", ["check"]));
    if (!report.ready || report.schema.pending.length) throw new Error("新实例未通过环境检查");
    if (await exists(destination)) throw new Error("目标位置已被占用");
    await rename(candidate, destination);
    return { action, version, instance: destination, migration, ready: true, account: action === "install" ? "admin" : "沿用备份中的成员",
      next: "审核配置和扩展差异后执行 bin/node offline.mjs start " + destination };
  } finally { await rm(temp, { recursive: true, force: true }); }
}

async function main() {
  if (!action || action === "--help") return help;
  const result = await verify(root);
  if (action === "verify") return result;
  if (!folder || result.kind !== "offline") throw new Error(help);
  const instance = resolve(folder);
  if (instance === root || instance.startsWith(root + sep)) throw new Error("实例数据须存放在安装包之外");
  if (["install", "upgrade"].includes(action)) return bootstrap(instance, result.version);
  if (await realpath(instance) !== instance) throw new Error("请使用实例实际路径");
  const env = await environment(instance, result.version);
  if (!(await lstat(env.DB_FILENAME)).isFile()) throw new Error("实例数据库无效");
  if (action === "check") return JSON.parse(await run(env, "commands/release", ["check"]));
  if (!["start", "backup"].includes(action)) throw new Error(help);
  const lock = join(instance, ".running");
  try { await writeFile(lock, process.pid + "-" + randomUUID(), { flag: "wx", mode: 0o600 }); }
  catch { throw new Error("实例正在运行或未正常关闭，请先停服，并核对实例目录的 .running 文件"); }
  try {
    if (action === "backup") return JSON.parse(await run(env, "commands/release", ["backup"]));
    await run(env, "server", [], true);
  } finally { await rm(lock, { force: true }); }
}

try {
  const result = await main();
  if (result) console.log(typeof result === "string" ? result : JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
