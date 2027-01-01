import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { chromium, expect, type Browser, type Response } from "@playwright/test";
import ExcelJS from "exceljs";
import { preview, type PreviewServer } from "vite";
import { createApp } from "../../src/app.js";
import { createTestDependencies, closeTestDependencies } from "../../test/helpers.js";

async function verifyUpload(response: Response) {
  assert.match(response.request().headers()["content-type"] ?? "", /^multipart\/form-data;.*boundary=/);
  const result = await response.json();
  assert.equal(result.code, 200, result.msg);
}

const directory = await mkdtemp(join(tmpdir(), "ruoyi-web-"));
const deps = await createTestDependencies({ CAPTCHA_ENABLED: "false", PROFILE_PATH: directory });
const backend = createApp(deps).listen(0, "127.0.0.1");
let ui: PreviewServer | undefined;
let browser: Browser | undefined;
try {
  await once(backend, "listening");
  const address = backend.address();
  assert(address && typeof address !== "string");
  ui = await preview({
    configFile: false,
    root: resolve(import.meta.dirname, ".."),
    preview: {
      host: "127.0.0.1", port: 0,
      proxy: { "/dev-api": { target: "http://127.0.0.1:" + address.port, rewrite: (path) => path.slice(8) } }
    }
  });
  const origin = ui.resolvedUrls?.local[0];
  assert(origin);
  const executablePath = process.env.CHROME_BIN || (existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined);
  browser = await chromium.launch(executablePath ? { executablePath } : {});
  const page = await browser.newPage({ baseURL: origin });
  page.setDefaultTimeout(10_000);
  await page.route("**/*", (route) => route.request().url().startsWith(origin) ? route.continue() : route.abort());
  await page.goto("/login");
  await page.evaluate(() => localStorage.setItem("ruoyi-atelier-remember", "legacy"));
  await page.reload();
  const password = page.getByPlaceholder("请输入密码");
  await expect(password).toHaveValue("");
  await expect(page.getByPlaceholder("请输入账号")).toHaveValue("");
  assert.equal(await page.evaluate(() => localStorage.getItem("ruoyi-atelier-remember")), null);
  await page.getByPlaceholder("请输入账号").fill("admin");
  await password.fill("admin123");
  await page.getByText("记住账号").click();
  const login = page.waitForResponse("**/dev-api/login");
  await page.getByRole("button", { name: "进入控制台" }).click();
  assert.match((await login).request().headers()["content-type"] ?? "", /application\/json/);
  await page.waitForURL("**/index");
  assert.equal(await page.evaluate(() => localStorage.getItem("ruoyi-atelier-username")), "admin");
  assert.equal(await page.evaluate(() => localStorage.getItem("ruoyi-atelier-remember")), null);

  for (const background of [false, true]) {
    await page.goto("/system/user");
    await page.getByRole("button", { name: "导入", exact: true }).click();
    if (background) await page.getByText("后台导入", { exact: true }).click();
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("用户数据");
    const username = background ? "background_import" : "sync_import";
    sheet.addRow(["部门编号", "登录名称", "用户名称"]);
    sheet.addRow([103, username, "测试用户"]);
    const picker = page.locator('input[accept=".xlsx"]');
    await picker.setInputFiles({ name: "legacy.xls", mimeType: "application/vnd.ms-excel", buffer: Buffer.from("legacy") });
    await expect(page.getByRole("button", { name: "开始导入" })).toBeDisabled();
    await expect(page.getByText("请选择 .xlsx 格式的文件")).toBeVisible();
    await picker.setInputFiles({
      name: "users.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(await book.xlsx.writeBuffer())
    });
    const response = page.waitForResponse(background ? "**/system/dataTask/user/import" : "**/system/user/importData");
    await page.getByRole("button", { name: "开始导入" }).click();
    await verifyUpload(await response);
    await deps.taskQueue.drain();
    if (background) {
      await expect(page.getByText("导入完成：成功 1 条")).toBeVisible();
      assert.equal((await deps.db("sys_data_task").first()).status, "SUCCEEDED");
    }
    assert.equal((await deps.db("sys_user").where({ user_name: username })).length, 1);
  }

  const image = { name: "sample.png", mimeType: "image/png", buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 80, height: 80 } }) };
  await page.goto("/user/profile");
  await page.locator('input[type="file"]').setInputFiles(image);
  const avatar = page.waitForResponse("**/system/user/profile/avatar");
  await page.getByRole("button", { name: "确认裁剪" }).click();
  await verifyUpload(await avatar);
  // Wait for the authenticated readback before navigating away from a streaming response.
  await expect(page.getByAltText("用户头像")).toBeVisible();
  await page.getByAltText("用户头像").evaluate(element => element.decode());
  await page.goto("/system/notice");
  await page.getByRole("button", { name: "新增公告" }).click();
  const upload = page.waitForResponse("**/common/upload");
  await page.locator('input[accept="image/*"]').setInputFiles(image);
  await verifyUpload(await upload);
  await expect(page.locator(".tiptap img")).toHaveCount(1);
  await page.locator(".tiptap img").evaluate(element => element.decode());
  await page.goto("/index");
  await page.getByRole("button", { name: /若依/ }).click();
  await page.getByText("退出登录", { exact: true }).click();
  await page.waitForURL("**/login");
  await expect(page.getByPlaceholder("请输入账号")).toHaveValue("admin");
  await expect(password).toHaveValue("");
  await page.getByText("记住账号").click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("ruoyi-atelier-username"))).toBeNull();
  console.log("揽星控制台登录、账号记忆、同步及后台导入、头像和公告图片上传均通过");
} finally {
  await browser?.close();
  await ui?.close();
  backend.close();
  await closeTestDependencies(deps);
  await rm(directory, { recursive: true, force: true });
}
