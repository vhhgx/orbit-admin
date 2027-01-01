import { createServer } from "vite";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadConfig } from "../src/config/env.js";
import { createDependencies } from "../src/app.js";
import { createRuntime } from "../src/modules/hosting/hub.js";
import { createServer as httpServer, type Server } from "node:http";
import { seedDatabase } from "../src/database/seed.js";
import { migrateDatabase } from "../src/database/migrate.js";

const demo = process.argv[2] === "demo";
const smoke = process.argv.includes("--check");
const mode = demo ? "demo" : "starter";
const checkRoot = smoke ? await mkdtemp(join(tmpdir(), "orbit-admin-local-")) : null;
let directory: string;
if (checkRoot) directory = checkRoot;
else {
  const root = resolve("data", "local-projects");
  await mkdir(root, { recursive: true });
  directory = demo ? await mkdtemp(join(root, "demo-")) : join(root, "starter");
}
const marker = join(directory, ".orbit-admin");
if (existsSync(directory) && !demo && !smoke) {
  if (!existsSync(marker) || (await readFile(marker, "utf8")) !== mode) throw new Error("空白项目目录已被占用，已保留原目录并停止启动");
}
await mkdir(directory, { recursive: true });
if (!existsSync(marker)) await writeFile(marker, mode, { flag: "wx" });
const password = demo ? "admin123" : process.env.INITIAL_ADMIN_PASSWORD || randomBytes(12).toString("base64url");
const deps = createDependencies(loadConfig({
  NODE_ENV: "development", DB_FILENAME: join(directory, "app.sqlite"), DB_CLIENT: "better-sqlite3",
  PROFILE_PATH: join(directory, "uploads"), GEN_ROOT: join(directory, "generated"), RELEASE_ROOT: join(directory, "backups"),
  CACHE_DRIVER: "memory", JWT_SECRET: randomBytes(48).toString("base64url"), LOG_LEVEL: "warn"
}));
let server: Server | undefined;
let vite: Awaited<ReturnType<typeof createServer>> | undefined;
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  await vite?.close();
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise<void>(done => server!.close(() => done()));
  }
  clearInterval(deps.eventTimer);
  await deps.jobScheduler?.close();
  await deps.dataTaskService?.close();
  await deps.taskQueue.close();
  await Promise.all([deps.db.destroy(), deps.cache.close()]);
  if (checkRoot) await rm(checkRoot, { recursive: true, force: true });
}

try {
  await migrateDatabase(deps.db);
  const first = !await deps.db("sys_user").first("user_id");
  await seedDatabase(deps.db, demo ? undefined : { adminPassword: password });
  if (first) await deps.db("sys_config").where({ config_key: "sys.account.captchaEnabled" }).update({ config_value: "false" });
  const app = httpServer(await createRuntime(deps));
  await deps.dataTaskService?.initialize();
  await deps.chunkUploadService?.initialize();
  await deps.jobScheduler?.initialize();
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("本地服务端口不可用");
  const target = "http://127.0.0.1:" + address.port;
  process.env.VITE_API_PROXY_TARGET = target;
  vite = await createServer({
    root: import.meta.dirname, envFile: false, logLevel: "warn",
    server: { host: "127.0.0.1", port: smoke ? 0 : 8083, strictPort: false,
      proxy: { "/dev-api": { target, rewrite: path => path.slice(8) } } }
  });
  await vite.listen();
  const origin = vite.resolvedUrls!.local[0]!;
  const health = await fetch(origin + "dev-api/health");
  if (!health.ok || !(await health.json() as { status?: string }).status) throw new Error("服务健康检查未通过，请检查本地代理");
  if (smoke) {
    const { chromium, expect } = await import("@playwright/test");
    const executablePath = process.env.CHROME_BIN || (existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined);
    const browser = await chromium.launch(executablePath ? { executablePath } : {});
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(20_000);
      await page.goto(origin);
      await page.getByPlaceholder("请输入账号").fill("admin");
      await page.getByPlaceholder("请输入密码").fill(password);
      await page.getByText("进入控制台", { exact: true }).click();
      await page.waitForURL("**/index");
      if (!demo) {
        await expect(page.getByRole("link", { name: "客户管理" })).toHaveCount(0);
        await page.getByRole("link", { name: "模块管理" }).click();
        await page.getByRole("button", { name: "安装预检" }).first().click();
        await page.getByRole("button", { name: "确认启用" }).click();
      }
      await page.getByRole("link", { name: "客户管理", exact: true }).click();
      await page.getByRole("button", { name: "新增", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.locator("input").first().fill("首条验收记录");
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await expect(page.getByText("首条验收记录", { exact: true })).toBeVisible();
      console.log(`${mode} 联启、登录和首次保存通过`);
    } finally { await browser.close(); }
    await stop();
  } else {
    console.log(`\n${demo ? "演示项目" : "空白项目"} ${origin}\n数据目录 ${directory}`);
    console.log(first ? `本地管理员 admin 密码 ${password} 请妥善保存` : "已保留此次项目的账户，请使用原管理员密码。");
    console.log("本地开发专用，按 Ctrl+C 关闭前后端。");
    process.once("SIGINT", () => void stop());
    process.once("SIGTERM", () => void stop());
  }
} catch (cause) {
  await stop();
  throw cause;
}
