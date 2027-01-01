import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const root = new URL("..", import.meta.url).pathname;
const port = await freePort();
const name = `ruoyi-storage-test-${process.pid}-${Date.now()}`;
let stopped = false;

process.on("SIGINT", () => void cleanup(130));
process.on("SIGTERM", () => void cleanup(143));

try {
  await run("docker", [
    "run", "-d", "--rm", "--name", name,
    "-e", "MINIO_ROOT_USER=ruoyi-test", "-e", "MINIO_ROOT_PASSWORD=ruoyi-test-secret",
    "-p", `127.0.0.1:${port}:9000`, "minio/minio", "server", "/data", "--console-address", ":9001"
  ]);
  await waitForUrl(`http://127.0.0.1:${port}/minio/health/ready`, 60_000);
  const code = await stream("npm", ["exec", "vitest", "run", "test/storage.integration.test.ts"], {
    RUN_STORAGE_INFRA: "true",
    S3_ENDPOINT: `http://127.0.0.1:${port}`,
    S3_BUCKET: `ruoyi-${process.pid}`,
    S3_ACCESS_KEY_ID: "ruoyi-test",
    S3_SECRET_ACCESS_KEY: "ruoyi-test-secret"
  });
  await cleanup(code);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  await cleanup(1);
}

async function freePort() {
  return await new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const selected = typeof address === "object" && address ? address.port : 0;
      server.close((error) => error ? reject(error) : resolvePort(selected));
    });
  });
}

async function waitForUrl(url, timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try { if ((await fetch(url)).ok) return; } catch { /* still starting */ }
    await delay(500);
  }
  throw new Error(`MinIO did not become ready at ${url}`);
}

async function run(command, args) {
  return await new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolveRun(output) : reject(new Error(`${command} failed (${code}): ${output}`)));
  });
}

async function stream(command, args, extraEnv) {
  return await new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd: root, env: { ...process.env, ...extraEnv }, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) => resolveRun(code ?? 1));
  });
}

async function cleanup(code) {
  if (stopped) return;
  stopped = true;
  try { await run("docker", ["rm", "-f", name]); } catch { /* already removed */ }
  process.exitCode = code;
}
