import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { chromium, expect } from "@playwright/test";

const run = promisify(execFile);
const cwd = resolve(import.meta.dirname, "..");
const secret = (bytes = 24) => randomBytes(bytes).toString("hex");
const name = "rh-smoke-" + secret(8);
const temp = await mkdtemp(join(tmpdir(), name + "-"));
const override = join(temp, "local.json");
const env = {
  ...Object.fromEntries(["HOME", "PATH", "USER", "DOCKER_HOST", "DOCKER_CONFIG", "DOCKER_CONTEXT", "XDG_RUNTIME_DIR"]
    .filter(key => key in process.env).map(key => [key, process.env[key]])),
  APP_BIND_ADDRESS: "127.0.0.1", APP_HOST_PORT: "0", MYSQL_HOST_PORT: "0", REDIS_HOST_PORT: "0",
  DB_PASSWORD: secret(), MYSQL_ROOT_PASSWORD: secret(), JWT_SECRET: secret(), INITIAL_ADMIN_PASSWORD: secret(9)
};
// Never inherit an existing Compose project, its .env, or a mount from an override.
const reuse = process.env.RH_COMPOSE_TEST_IMAGE;
const image = reuse || name + ":test";
await writeFile(override, JSON.stringify({ services: { app: { image } } }));
async function compose(...args) {
  const command = ["compose", "--project-name", name, "--env-file", "/dev/null", "-f", "compose.yaml", "-f", override, ...args];
  return (await run("docker", command, { env, cwd, maxBuffer: 10_000_000, timeout: 600000 })).stdout.trim();
}
let browser;
try {
  if (!reuse) await compose("build", "app");
  await compose("up", "-d", "--wait", "--wait-timeout", "120", "mysql", "redis");
  const oneOff = args => compose("run", "--rm", "--no-deps", "--pull", "never", "-T", ...args);
  await oneOff(["app", "node", "dist/database/cli.js", "migrate"]);
  await oneOff(["-e", "INITIAL_ADMIN_PASSWORD", "app", "node", "dist/database/cli.js", "seed"]);
  await compose("exec", "-T", "mysql", "sh", "-c",
    'MYSQL_PWD="$MYSQL_PASSWORD" mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" -e "$1"', "sh",
    "UPDATE sys_config SET config_value='false' WHERE config_key='sys.account.captchaEnabled'");
  await compose("up", "--no-build", "-d", "--wait", "--wait-timeout", "120", "app");
  async function connect() {
    const binding = await compose("port", "app", "8080");
    assert.match(binding, /^127\.0\.0\.1:\d+$/);
    const origin = "http://" + binding;
    const login = await (await fetch(origin + "/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: env.INITIAL_ADMIN_PASSWORD })
    })).json();
    assert.equal(login.code, 200);
    const headers = { authorization: "Bearer " + login.token };
    const get = async path => (await fetch(origin + path, { headers })).json();
    return { origin, headers, get };
  }
  const { origin, get } = await connect();
  assert.equal((await get("/atelier/context")).data.rehearsal, false);
  assert.equal((await get("/getInfo")).user.userName, "admin");
  assert.equal((await get("/system/user/list")).total, 1);
  assert.equal((await get("/dev-api/atelier/release")).data.ready, true);
  const executablePath = process.env.CHROME_BIN || (existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined);
  browser = await chromium.launch({ executablePath });
  const page = await browser.newPage({ baseURL: origin });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error" && message.text().includes("Content Security Policy")) errors.push(message.text());
  });
  async function signIn(target) {
    await page.goto(target + "/login");
    await page.getByPlaceholder("请输入账号").fill("admin");
    await page.getByPlaceholder("请输入密码").fill(env.INITIAL_ADMIN_PASSWORD);
    await page.getByText("进入控制台", { exact: true }).click();
    await page.waitForURL("**/index");
  }
  await signIn(origin);
  await page.getByRole("link", { name: "模块管理" }).click();
  await page.getByRole("button", { name: "安装预检" }).first().click();
  await page.getByRole("button", { name: "确认启用" }).click();
  await page.getByRole("link", { name: "客户管理", exact: true }).click();
  await page.waitForURL("**/business/customer");
  await expect(page.getByRole("button", { name: "新增", exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "新增", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input").first().fill("部署验收");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("部署验收", { exact: true })).toBeVisible();
  assert.equal((await get("/business/customer/list")).total, 1);
  await page.goto("/delivery/release");
  await page.getByRole("button", { name: "创建备份" }).click();
  await page.getByRole("button", { name: "确认创建备份" }).click();
  await page.getByRole("button", { name: "恢复演练", exact: true }).click();
  await expect(page.getByRole("heading", { name: /恢复演练通过/ })).toBeVisible({ timeout: 30000 });
  // Only this disposable MySQL volume is reused. Confirm the runtime flag reaches both entry points.
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto("about:blank");
  env.REHEARSAL_MODE = "true";
  await compose("up", "--no-build", "--no-deps", "-d", "--wait", "--wait-timeout", "120", "app");
  const candidate = await connect();
  assert.equal((await candidate.get("/dev-api/atelier/context")).data.rehearsal, true);
  assert.equal((await candidate.get("/business/customer/list")).total, 1);
  for (const path of ["/monitor/job/run", "/dev-api/monitor/job/changeStatus"]) {
    const response = await fetch(candidate.origin + path, {
      method: "PUT", headers: { ...candidate.headers, "content-type": "application/json" },
      body: JSON.stringify({ jobId: 1, jobGroup: "DEFAULT", status: "1" })
    });
    assert.equal((await response.json()).code, 403);
  }
  await signIn(candidate.origin);
  await expect(page.getByRole("status").filter({ hasText: "演练环境" })).toBeVisible();
  assert.deepEqual(errors, []);
  console.log("Compose 全新启动、双入口登录、模块安装、路由刷新、MySQL 客户保存、恢复演练和重启后调度隔离通过");
} catch (error) {
  for (const page of browser?.contexts().flatMap(c => c.pages()) ?? []) {
    console.error("页面状态", page.url(), await page.locator("h1, [role=alert]").allTextContents());
  }
  throw error;
} finally {
  await browser?.close();
  await compose("down", "--volumes", "--timeout", "10");
  if (!reuse) await run("docker", ["image", "rm", image], { env, cwd }).catch(() => {});
  await rm(temp, { recursive: true, force: true });
}
