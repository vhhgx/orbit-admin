import { createServer } from "node:net";
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createWriteStream, existsSync } from "node:fs";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const root = resolve(import.meta.dirname, "..");
const artifactRoot = resolve(process.env.E2E_DIR || resolve(root, "e2e-artifacts"));
await mkdir(artifactRoot, { recursive: true });
const runtimeRoot = await mkdtemp(resolve(artifactRoot, "runtime-"));
const children = [];
const containers = [];
let cleaning = false;

const uiPath = await findUiPath();
const [mysqlPort, redisPort, backendPort, uiPort] = await Promise.all([freePort(), freePort(), freePort(), freePort()]);
const suffix = `${process.pid}-${Date.now()}`;
const mysqlName = `ruoyi-e2e-mysql-${suffix}`;
const redisName = `ruoyi-e2e-redis-${suffix}`;

process.on("SIGINT", () => void cleanup(130));
process.on("SIGTERM", () => void cleanup(143));
process.on("uncaughtException", (error) => void fail(error));
process.on("unhandledRejection", (error) => void fail(error));

try {
  await run("docker", [
    "run", "-d", "--rm", "--name", mysqlName,
    "-e", "MYSQL_DATABASE=ry_e2e", "-e", "MYSQL_USER=ruoyi", "-e", "MYSQL_PASSWORD=ruoyi", "-e", "MYSQL_ROOT_PASSWORD=root",
    "-p", `127.0.0.1:${mysqlPort}:3306`,
    "mysql:8.0", "--character-set-server=utf8mb4", "--collation-server=utf8mb4_unicode_ci"
  ]);
  containers.push(mysqlName);
  await run("docker", ["run", "-d", "--rm", "--name", redisName, "-p", `127.0.0.1:${redisPort}:6379`, "redis:alpine"]);
  containers.push(redisName);

  await waitForCommand(() => run("docker", ["exec", mysqlName, "mysqladmin", "ping", "-h", "127.0.0.1", "-uroot", "-proot", "--silent"], { quiet: true }), "MySQL", 60_000);
  await waitForCommand(() => run("docker", ["exec", redisName, "redis-cli", "ping"], { quiet: true }), "Redis", 30_000);
  const mysqlKey = resolve(runtimeRoot, "server.pem");
  await run("docker", ["cp", mysqlName + ":/var/lib/mysql/public_key.pem", mysqlKey]);
  await ensureUiDependencies(uiPath);
  const uiRuntime = await prepareUiRuntime(uiPath, backendPort);

  startService("backend", "npm", ["exec", "tsx", "--", "src/server.ts"], root, {
    NODE_ENV: "test", HOST: "127.0.0.1", PORT: String(backendPort), LOG_LEVEL: "info",
    DB_SERVER_PUBLIC_KEY_FILE: mysqlKey, DB_SSL_CA_FILE: "", DB_SLAVE_ENABLED: "false",
    DB_CLIENT: "mysql2", DB_HOST: "127.0.0.1", DB_PORT: String(mysqlPort), DB_NAME: "ry_e2e", DB_USER: "ruoyi", DB_PASSWORD: "ruoyi",
    HOSTED_ENABLED: "false", FILE_STORAGE_DRIVER: "local", RELEASE_ROOT: resolve(runtimeRoot, "backups"),
    CACHE_DRIVER: "redis", REDIS_PASSWORD: "", REDIS_HOST: "127.0.0.1", REDIS_PORT: String(redisPort), REDIS_DB: "0",
    JWT_SECRET: "browser-e2e-secret-at-least-sixteen-characters", CAPTCHA_ENABLED: "false", SCHEDULER_STORE: "jdbc",
    PROFILE_PATH: resolve(runtimeRoot, "uploads"), GEN_ROOT: resolve(runtimeRoot, "generated")
  });
  await waitForUrl(`http://127.0.0.1:${backendPort}/health`, "backend", 60_000);
  await run("docker", ["exec", mysqlName, "mysql", "-uruoyi", "-pruoyi", "ry_e2e", "-e", "UPDATE sys_config SET config_value='false' WHERE config_key='sys.account.captchaEnabled';"], { quiet: true });

  const uiArgs = uiRuntime.kind === "vite"
    ? ["run", "dev", "--", "--host", "127.0.0.1", "--port", String(uiPort), "--no-open"]
    : ["run", "dev", "--", "--no-open"];
  startService("ui", "npm", uiArgs, uiRuntime.path, {
    VITE_API_PROXY_TARGET: "http://127.0.0.1:" + backendPort, BROWSER: "none", npm_config_port: String(uiPort)
  });
  await waitForUrl(`http://127.0.0.1:${uiPort}/login`, "RuoYi UI", 120_000);

  if (process.env.E2E_CHECK_UI === "true") {
    const checked = await runStreaming("npm", ["run", "verify:ui"], root, {
      RUOYI_UI_PATH: uiPath, RUOYI_API_URL: "http://127.0.0.1:" + backendPort, RUOYI_ADMIN_PASSWORD: "admin123",
      REDIS_HOST: "127.0.0.1", REDIS_PORT: String(redisPort), REDIS_DB: "0"
    });
    if (checked !== 0) throw new Error("Official API checks failed");
  }
  const code = await runStreaming("npm", ["exec", "playwright", "test"], root, {
    E2E_BASE_URL: `http://127.0.0.1:${uiPort}`,
    E2E_API_URL: `http://127.0.0.1:${backendPort}`
  });
  await cleanup(code);
} catch (error) {
  await fail(error);
}

async function findUiPath() {
  const candidates = [
    process.env.RUOYI_UI_PATH,
    resolve(root, "web"),
    resolve(root, "../RuoYi-Vue/ruoyi-ui"),
    "/tmp/ruoyi-vue-roadmap/ruoyi-ui"
  ].filter(Boolean);
  for (const candidate of candidates) {
    const path = resolve(candidate);
    if (existsSync(resolve(path, "package.json")) && existsSync(resolve(path, "src/views/login.vue"))) return path;
  }
  throw new Error("RuoYi UI was not found; set RUOYI_UI_PATH=/path/to/frontend");
}

async function ensureUiDependencies(path) {
  if (existsSync(resolve(path, "node_modules/.bin/vite")) || existsSync(resolve(path, "node_modules/.bin/vue-cli-service"))) return;
  process.stdout.write(`Installing RuoYi UI dependencies in ${path}\n`);
  const code = await runStreaming("npm", ["install", "--legacy-peer-deps", "--no-audit", "--no-fund"], path);
  if (code !== 0) throw new Error(`RuoYi UI dependency installation exited with ${code}`);
}

async function prepareUiRuntime(source, backendPort) {
  const target = resolve(runtimeRoot, "ui");
  await mkdir(target, { recursive: true });
  const isVite = existsSync(resolve(source, "vite.config.js"));
  for (const name of ["node_modules", "src", "public", "build", "bin", "vite", "package.json", "package-lock.json", "index.html", "babel.config.js", ".env.development"]) {
    const sourcePath = resolve(source, name);
    if (!existsSync(sourcePath)) continue;
    const targetPath = resolve(target, name);
    if (isVite && name !== "node_modules") await cp(sourcePath, targetPath, { recursive: true });
    else await symlink(sourcePath, targetPath);
  }
  const configName = isVite ? "vite.config.js" : "vue.config.js";
  const sourceConfig = await readFile(resolve(source, configName), "utf8");
  const config = sourceConfig.replace(/const baseUrl = '[^']+'/, `const baseUrl = 'http://127.0.0.1:${backendPort}'`);
  if (config === sourceConfig && !sourceConfig.includes("const baseUrl = VITE_API_PROXY_TARGET")) throw new Error("RuoYi UI proxy target was not recognized");
  await writeFile(resolve(target, configName), config, "utf8");
  for (const name of [".env.production", ".env.staging", ".editorconfig"]) {
    const sourcePath = resolve(source, name);
    if (existsSync(sourcePath)) await copyFile(sourcePath, resolve(target, name));
  }
  return { path: target, kind: isVite ? "vite" : "vue-cli" };
}

function startService(label, command, args, cwd, extraEnv) {
  const log = createWriteStream(resolve(artifactRoot, `${label}.log`), { flags: "w" });
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32"
  });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  child.once("exit", (code, signal) => {
    if (!cleaning && code !== null) process.stderr.write(`${label} exited early with code ${code}${signal ? ` (${signal})` : ""}; see e2e-artifacts/${label}.log\n`);
  });
  children.push({ label, child, log });
}

async function waitForUrl(url, label, timeout) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) { lastError = error; }
    await delay(500);
  }
  throw new Error(`${label} did not become ready at ${url}: ${String(lastError)}`);
}

async function waitForCommand(action, label, timeout) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try { await action(); return; } catch (error) { lastError = error; }
    await delay(500);
  }
  throw new Error(`${label} did not become ready: ${String(lastError)}`);
}

async function freePort() {
  return await new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => error ? reject(error) : resolvePort(port));
    });
  });
}

async function run(command, args, options = {}) {
  return await new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd: options.cwd ?? root, env: { ...process.env, ...(options.env ?? {}) }, stdio: options.quiet ? "ignore" : ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout?.on("data", (chunk) => { output += chunk; });
    child.stderr?.on("data", (chunk) => { output += chunk; });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolveRun(output.trim()) : reject(new Error(`${command} ${args.join(" ")} failed (${code}): ${output.trim()}`)));
  });
}

async function runStreaming(command, args, cwd, extraEnv = {}) {
  return await new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...extraEnv }, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) => resolveRun(code ?? 1));
  });
}

async function cleanup(exitCode) {
  if (cleaning) return;
  cleaning = true;
  for (const { child } of children) if (child.exitCode === null) stopService(child, "SIGTERM");
  await delay(1_000);
  for (const { child, log } of children) {
    if (child.exitCode === null) stopService(child, "SIGKILL");
    log.end();
  }
  for (const name of containers.reverse()) {
    try { await run("docker", ["rm", "-f", name], { quiet: true }); } catch { /* already removed */ }
  }
  if (process.env.E2E_KEEP_RUNTIME !== "true") await rm(runtimeRoot, { recursive: true, force: true });
  process.exitCode = exitCode;
}

function stopService(child, signal) {
  try {
    if (process.platform === "win32") child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch { /* process already exited */ }
}

async function fail(error) {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  await cleanup(1);
}
