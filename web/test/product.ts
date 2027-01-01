import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { chromium, expect, type Browser, type Page } from "@playwright/test";
import { build, preview, type PreviewServer } from "vite";
import vue from "@vitejs/plugin-vue";
import { createApp } from "../../src/app.js";
import { createTestDependencies, closeTestDependencies } from "../../test/helpers.js";
import { verifyNativeGenerator } from "./generator.js";
import { buildForm, fieldTypes, validateFields } from "../src/lib/form-code.js";

async function mountForms(browser: Browser, downloaded: string, root: string) {
  const fields = fieldTypes.map((type, id) => ({
    type, id, key: "key" + id, label: '标题"{{plain}}<测试>', placeholder: '示例"<>', required: false,
    disabled: false, options: ["带引号'的内容", "一&二"], span: 1,
  }));
  assert.match(validateFields([fields[0]!, fields[0]!]), /重复/);
  assert.match(validateFields([{ ...fields[0]!, key: "" }]), /标识/);
  assert.match(validateFields([{ ...fields[0]!, type: "select", options: [] }]), /缺少有效选项/);
  await symlink(resolve(import.meta.dirname, "../node_modules"), join(root, "node_modules"), "dir");
  await writeFile(join(root, "Single.vue"), downloaded);
  await writeFile(join(root, "All.vue"), buildForm(fields, 3, "left").source);
  await writeFile(join(root, "main.js"), `
    import { createApp } from 'vue'
    import Single from './Single.vue'
    import All from './All.vue'
    const onSubmit = data => document.querySelector('output').textContent = JSON.stringify(data)
    createApp(Single, { onSubmit }).mount('#single')
    createApp(All, { onSubmit }).mount('#all')
  `);
  await build({
    configFile: false, root, plugins: [vue()], logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    build: { lib: { entry: join(root, "main.js"), formats: ["iife"], name: "Forms", cssFileName: "forms", fileName: () => "forms.js" } }
  });
  const page = await browser.newPage();
  await page.setContent('<div id="single"></div><div id="all"></div><output></output>');
  await page.addScriptTag({ path: join(root, "dist/forms.js") });
  await page.locator("#single input").fill("客户名称");
  await page.locator("#single button").click();
  await expect(page.locator("output")).toHaveText('{"field1":"客户名称"}');
  await expect(page.locator("#all .field")).toHaveCount(15);
  await expect(page.locator("#all .field").first()).toContainText('标题"{{plain}}<测试>');
  await page.locator("#all select").selectOption("一&二");
  await page.locator('#all input[name="key7"]').nth(1).check();
  await page.locator("#all button").click();
  await expect(page.locator("output")).toContainText('"key7":["一&二"]');
  await page.close();
}

const directory = await mkdtemp(join(tmpdir(), "orbit-admin-web-"));
const deps = await createTestDependencies({ CAPTCHA_ENABLED: "false", PROFILE_PATH: join(directory, "uploads") });
const db = deps.db;
const backend = createApp(deps).listen(0, "127.0.0.1");
let ui: PreviewServer | undefined;
let browser: Browser | undefined;
const errors: string[] = [];

async function login(page: Page, username: string) {
  await page.goto("/login");
  await page.getByPlaceholder("请输入账号").fill(username);
  await page.getByPlaceholder("请输入密码").fill("admin123");
  await page.getByRole("button", { name: "进入控制台" }).click();
  await page.waitForURL("**/index");
}

try {
  await once(backend, "listening");
  const address = backend.address();
  assert(address && typeof address !== "string");
  ui = await preview({
    configFile: false, root: resolve(import.meta.dirname, ".."),
    preview: {
      host: "127.0.0.1", port: 0,
      proxy: { "/dev-api": { target: "http://127.0.0.1:" + address.port, rewrite: path => path.slice(8) } }
    }
  });
  const origin = ui.resolvedUrls?.local[0];
  assert(origin);
  const executablePath = process.env.CHROME_BIN || (existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined);
  browser = await chromium.launch(executablePath ? { executablePath } : {});
  const newPage = async () => {
    const page = await browser!.newPage({ baseURL: origin });
    page.on("pageerror", error => { errors.push(error.message); });
    page.setDefaultTimeout(6500);
    await page.route("**/*", route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
    return page;
  };
  await db("sys_role_menu").where({ role_id: 2 }).whereNotIn("menu_id", [2000, 2001, 2010, 2011]).del();
  await db("sys_user").where({ user_id: 2 }).update({ user_name: "operator", nick_name: "示例专员" });
  await db("sys_notice").del();
  await db("sys_notice").insert(Array.from({ length: 7 }, (_, i) => ({
    notice_title: "内部公告 " + (i + 1), notice_type: "1", notice_content: "正文内容", status: "0", create_time: new Date()
  })));
  await db("biz_customer").del();
  await db("biz_customer").insert(Array.from({ length: 11 }, (_, i) => ({
    dept_id: 105, create_by_user_id: 2, customer_name: "客户 " + String(i + 1).padStart(2, "0"), create_time: new Date()
  })));
  const menu = await db("sys_menu").where({ menu_id: 2011 }).first();
  await db("sys_menu").insert({ ...menu, menu_id: 4012, menu_name: "客户台账", path: "ledger" });
  const op = await newPage();
  await login(op, "operator");
  await expect(op.getByText("内部公告 7")).toBeVisible();
  await expect(op.getByText("处理器", { exact: true })).toHaveCount(0);
  await expect(op.getByText("查看运行详情")).toHaveCount(0);
  const bell = op.getByRole("button", { name: "通知中心" });
  await expect(bell).toHaveText("7");
  await bell.click();
  await op.getByRole("button", { name: "当前已读" }).click();
  await expect(bell).toHaveText("2");
  await op.reload();
  await expect(op.getByText("未读公告", { exact: true }).locator("../..").locator("p").nth(1)).toHaveText("2");
  await op.getByText("全部公告", { exact: true }).click();
  await op.waitForURL("**/inbox");
  await op.getByText("仅未读").click();
  await expect(op.getByText(/^内部公告 /)).toHaveCount(2);
  await op.getByRole("button", { name: "本页已读" }).click();
  await expect(op.getByText("没有未读公告")).toBeVisible();
  await expect(bell).toHaveText("");
  await op.goto("/business/customer");
  await op.getByRole("button", { name: "详情", exact: true }).first().click();
  await expect(op.getByRole("dialog")).toContainText("客户 11");
  await expect(op.getByRole("button", { name: "记录操作" })).toHaveCount(0);
  await op.close();

  const admin = await newPage();
  await login(admin, "admin");
  await admin.getByRole("link", { name: "客户台账" }).click();
  await admin.waitForURL("**/business/ledger");
  await expect(admin.getByText("客户 11", { exact: true })).toBeVisible();
  await admin.reload();
  await admin.locator("thead input[type=checkbox]").check();
  await admin.getByRole("button", { name: "下一页" }).click();
  await expect(admin.getByText("客户 01", { exact: true })).toBeVisible();
  await admin.locator("thead input[type=checkbox]").check();
  await admin.getByRole("button", { name: "批量删除", exact: true }).click();
  await expect(admin.getByRole("dialog")).toContainText("客户 01");
  await admin.getByRole("button", { name: "确认操作" }).click();
  await expect(admin.getByText("共 10 条，第 1 / 1 页")).toBeVisible();
  await expect(admin.locator("tbody tr")).toHaveCount(10);

  await admin.goto("/business/customer");
  await admin.getByPlaceholder("客户名称").fill("客户 11");
  await admin.getByRole("button", { name: "查询", exact: true }).click();
  await expect(admin.locator("tbody tr")).toHaveCount(1);
  await admin.getByLabel("每页条数").selectOption("20");
  await admin.getByRole("button", { name: "表格设置" }).click();
  await admin.getByLabel("客户名称列宽").fill("210");
  await admin.getByLabel("固定客户名称").click();
  await admin.keyboard.press("Escape");
  await expect(admin.locator("th").filter({ hasText: "客户名称" })).toHaveCSS("position", "sticky");
  const personal = admin.getByRole("button", { name: "个人视图" });
  await personal.click();
  await admin.getByPlaceholder("视图名称").fill("本周客户");
  await admin.getByRole("button", { name: "保存", exact: true }).click();
  await expect(admin.getByRole("button", { name: "本周客户", exact: true })).toBeVisible();
  await admin.keyboard.press("Escape");
  const nav = admin.locator("nav[aria-label=主导航]");
  await nav.getByRole("link", { name: "用户管理", exact: true }).click();
  await admin.waitForURL("**/system/user");
  await admin.goBack();
  await expect(admin.getByPlaceholder("客户名称")).toHaveValue("客户 11");
  await admin.reload();
  await expect(admin.getByLabel("每页条数")).toHaveValue("20");
  await personal.click();
  await admin.getByRole("button", { name: "本周客户", exact: true }).click();
  await expect(admin.getByPlaceholder("客户名称")).toHaveValue("客户 11");

  await admin.goto("/tool/build");
  await admin.getByRole("button", { name: "单行文本" }).click();
  const pending = admin.waitForEvent("download");
  await admin.getByRole("button", { name: "导出 Vue" }).click();
  const download = await pending;
  await mountForms(browser, await readFile(await download.path(), "utf8"), directory);
  await verifyNativeGenerator(admin, db);
  assert.deepEqual(errors, []);
  console.log("揽星工作台、个人收件、只读详情、菜单别名、末页删除、表单编译及挂载通过");
} finally {
  await browser?.close();
  await ui?.close();
  backend.close();
  await closeTestDependencies(deps);
  await rm(directory, { recursive: true, force: true });
}
