import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { signIn, workspaceTest } from "./workspace.js";
import { snapshot } from "../../src/modules/delivery/bundle.js";

await workspaceTest(async (deps, newPage) => {
  const component = resolve(process.env.TEST_SUPPORT_COMPONENT ?? "packages/support-pro");
  const file = join(component, "support-analysis.mjs");
  const pair = join(deps.config.RELEASE_ROOT, "..", "test-issuer");
  const issuer = (...args: string[]) => execFileSync(process.execPath, ["--import", "tsx", "src/commands/issuer.ts", ...args]);
  if (existsSync(file)) {
    issuer("init", pair);
    deps.config.SUPPORT_COMPONENT_PATH = component;
    deps.config.SUPPORT_PUBLIC_KEY_FILE = join(pair, "public.pem");
  }
  const page = await newPage();
  await page.goto("/login");
  await signIn(page);
  await page.goto("/delivery/settings");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出配置" }).click();
  expect((await download).suggestedFilename()).toBe("orbit-admin-config.json");
  const { bundle } = await snapshot(deps.db);
  const brand = bundle.entries.find(row => row.kind === "brand")!;
  const previous = brand.value.name;
  brand.value.name = "预发布安装站";
  await page.locator('input[type="file"][accept=".json"]').setInputFiles({
    name: "plan.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(bundle))
  });
  await page.getByRole("button", { name: "更新 1" }).click();
  await page.locator("summary").filter({ hasText: "brand" }).click();
  await expect(page.locator("pre").last()).toContainText("预发布安装站");
  await page.getByRole("button", { name: "发布到当前环境" }).click();
  await page.getByRole("button", { name: "确认发布" }).click();
  await expect(page.getByRole("heading", { name: /预发布安装站/ })).toBeVisible();
  await page.getByRole("button", { name: "撤销上次发布" }).click();
  await page.getByRole("button", { name: "确认恢复" }).click();
  await expect(page.getByRole("heading", { name: new RegExp(previous) })).toBeVisible();
  await page.goto("/delivery/release");
  await page.getByRole("button", { name: "创建备份" }).click();
  await page.getByRole("button", { name: "确认创建备份" }).click();
  await page.getByRole("button", { name: "恢复演练", exact: true }).click();
  await expect(page.getByRole("heading", { name: /恢复演练通过/ })).toBeVisible({ timeout: 20000 });
  const archive = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载备份", exact: true }).click();
  await page.getByRole("button", { name: "确认下载备份" }).click();
  expect((await archive).suggestedFilename()).toContain(".tar.gz");
  await page.goto("/delivery/support");
  const preview = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载诊断包" }).click();
  expect((await preview).suggestedFilename()).toMatch(/^diagnostics-\d+\.json$/);
  await page.getByLabel("问题摘要").fill("人员导入时格式冲突");
  await page.getByLabel("现象与复现步骤").fill("尝试日期格式转换");
  await page.getByRole("button", { name: "保存工单" }).click();
  for (const label of ["登记响应", "提交解决方案", "退回处理", "提交解决方案", "验收并关闭"]) {
    await page.getByLabel("处理意见").fill("本地验证 · " + label);
    await page.getByRole("button", { name: label, exact: true }).click();
    await expect(page.getByText("进度已更新", { exact: true })).toBeVisible();
    if (label !== "验收并关闭") await expect(page.getByLabel("处理意见")).toHaveValue("");
  }
  await expect(page.getByText("本地验证 · 验收并关闭")).toBeVisible();
  await page.getByRole("button", { name: "交付验收" }).click();
  await page.getByLabel("项目名称").fill("现场测试实例");
  await page.getByLabel("验收人").fill("实施甲");
  for (const name of ["登录与退出正常", "管理员与员工权限已核对", "关键业务流程已走通", "已确认恢复结果及资料交接"]) {
    await page.getByLabel(name).check();
  }
  const report = page.waitForEvent("download");
  await page.getByRole("button", { name: "归档并下载报告" }).click();
  expect((await report).suggestedFilename()).toContain("acceptance-");
  await expect(page.getByText("现场测试实例")).toBeVisible();
  await page.getByRole("button", { name: "离线授权" }).click();
  await page.getByRole("button", { name: "生成部署编号" }).click();
  await expect(page.getByText(/^部署编号/)).toBeVisible();
  console.log("Configuration roundtrip, backup, diagnostics, support and acceptance verified.");
  if (!existsSync(file)) return;
  const deployment = (await page.getByText(/^部署编号/).innerText()).split(/\s+/).at(-1);
  const key = join(pair, "private.pem");
  const signed = async (name: "receipt" | "license", terms: object) => {
    const source = join(pair, name + "-source.json");
    const result = join(pair, name + ".json");
    await writeFile(source, JSON.stringify({ ...terms, issuedAt: Date.now(), deployment }));
    issuer(name, key, source, result, ...(name === "license" ? [file] : []));
    const choice = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: name === "license" ? "导入授权" : "导入回执" }).click();
    await (await choice).setFiles(result);
    await expect(page.getByText("签名已核验，文件已导入")).toBeVisible();
  };
  await signed("license", {
    holder: "本地验收单位", contract: "仅限自动化验证", updatesUntil: Date.now() + 86400000,
    supportUntil: Date.now() + 86400000, responseHours: { P1: 2, P2: 6, P3: 24 }
  });
  await expect(page.getByText("本地验收单位")).toBeVisible();
  await expect(page.getByText("分析组件已启用")).toBeVisible();
  await page.getByRole("button", { name: "故障诊断" }).click();
  await page.getByLabel("问题摘要").fill("设备首次导入");
  await page.getByLabel("现象与复现步骤").fill("需要调整列顺序");
  await page.getByRole("button", { name: "保存工单" }).click();
  await expect(page.getByRole("button", { name: "导入回执" })).toBeVisible();
  const ticket = await deps.db("rh_support").where("summary", "设备首次导入").first();
  await signed("receipt", { ticket: ticket.id, revision: ticket.revision, status: "responded", message: "已核对列顺序" });
  await expect(page.getByText("已核对列顺序")).toBeVisible();
  await page.getByRole("button", { name: "服务分析" }).click();
  await expect(page.getByRole("heading", { name: "全部工单首响与处理情况" })).toBeVisible();
  const analysis = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载分析报告" }).click();
  expect((await analysis).suggestedFilename()).toBe("service-analysis.json");
  console.log("Offline issuer, entitlement activation, signed receipt and support analysis verified.");
});
await workspaceTest(async (_deps, newPage) => {
  const admin = await newPage();
  async function screen(name: string, page = admin) {
    await page.evaluate("document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))");
    await page.evaluate("Promise.allSettled(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished))");
    const overflow = await page.evaluate<number>("document.documentElement.scrollWidth - window.innerWidth");
    if (overflow > 1) {
      console.warn(await page.evaluate("[...document.querySelectorAll('main *')].filter(node => node.getBoundingClientRect().right > innerWidth + 1).slice(0, 8).map(node => [node.tagName, node.className, node.clientWidth])"));
    }
    expect(overflow, name + " 页面出现横向滚动").toBeLessThanOrEqual(1);
    if (process.env.SCREEN_DIR) await page.screenshot({ path: join(process.env.SCREEN_DIR, name + ".png"), fullPage: true });
  }
  await admin.goto("/login");
  await signIn(admin);
  await admin.goto("/delivery/setup");
  const step = admin.getByRole("navigation", { name: "交付步骤" });
  await expect(step.getByRole("button", { name: "设置企业品牌" })).toBeEnabled();
  const name = admin.getByLabel("系统名称");
  await expect(name).toHaveValue("揽星控制台");
  await name.fill("海岳服务");
  await admin.getByLabel("登录页标题").fill("及时跟进每一次服务");
  await admin.getByLabel("帮助链接").fill("https://help.example.test/desk");
  await screen("setup-brand");
  await admin.setViewportSize({ width: 390, height: 844 });
  await screen("setup-mobile");
  await admin.getByRole("button", { name: "保存并继续" }).click();
  await expect(admin.getByText(/已启用 .*客户管理/)).toBeVisible();
  await admin.getByRole("button", { name: "继续建组" }).click();
  await admin.getByLabel("部门名称").fill("售后服务部");
  await admin.getByLabel("首位员工姓名").fill("林雨");
  await admin.getByLabel("登录账号").fill("service_first");
  const password = "Summer_River203!";
  await admin.getByLabel(/^初始密码/).fill(password);
  await admin.getByRole("checkbox", { name: "客户管理" }).check();
  await screen("setup-team-mobile");
  await admin.getByRole("button", { name: "创建部门、角色和成员" }).click();
  await expect(admin.getByRole("heading", { name: "首个团队已创建" })).toBeVisible();
  await admin.reload();
  await expect(admin.getByText("售后服务部 · 业务专员 · service_first")).toBeVisible();
  await expect(admin.getByLabel("部门名称")).toHaveCount(0);

  await admin.goto("/delivery/access?account=service_first");
  await expect(admin.getByRole("heading", { name: /林雨.*拒绝/ })).toBeVisible();
  await expect(admin.getByText("未授予", { exact: true })).toBeVisible();
  await screen("access-denied-mobile");
  await expect(admin.getByLabel("操作权限")).toHaveValue("导出客户");
  await admin.getByLabel("操作权限").fill("未知操作");
  await expect(admin.getByRole("heading", { name: /林雨.*拒绝/ })).toHaveCount(0);
  await admin.getByRole("button", { name: "核对权限" }).click();
  await expect(admin.getByRole("alert")).toContainText("未找到该操作");
  await admin.getByLabel("操作权限").fill("business:customer:list");
  await admin.getByRole("button", { name: "核对权限" }).click();
  await expect(admin.getByRole("heading", { name: /林雨.*允许/ })).toBeVisible();
  await expect(admin.getByText("业务专员", { exact: true })).toBeVisible();
  await expect(admin.locator("dd").first()).toHaveText("售后服务部");
  await expect(admin.locator("section span").filter({ hasText: "客户列表" })).toBeVisible();
  for (const width of [320, 768, 1440]) {
    await admin.setViewportSize({ width, height: width > 900 ? 960 : 844 });
    await screen("access-" + width);
  }
  const staff = await newPage(true);
  await staff.goto("/login");
  await expect(staff).toHaveTitle(/海岳服务/);
  await expect(staff.getByRole("heading", { name: "登录海岳服务" })).toBeVisible();
  await expect(staff.getByRole("link", { name: "使用帮助" })).toHaveAttribute("href", "https://help.example.test/desk");
  await screen("branded-login", staff);
  await signIn(staff, password, "service_first");
  await staff.goto("/business/customer");
  await expect(staff.getByPlaceholder("客户名称")).toBeVisible();
  await expect(staff.getByRole("button", { name: /^(新增|导出|批量操作)/ })).toHaveCount(0);
  const empty = staff.getByText("没有符合条件的数据");
  await expect(empty).toBeVisible();
  const bounds = (await empty.boundingBox())!;
  expect(Math.abs(bounds.x + bounds.width / 2 - staff.viewportSize()!.width / 2)).toBeLessThan(2);
  await screen("staff-customer-mobile", staff);
  await staff.goto("/delivery/modules");
  await staff.waitForURL("**/401");
  await expect(staff.getByRole("heading", { name: "你没有访问这个功能的权限" })).toBeVisible();

  await admin.goto("/delivery/setup");
  await expect(admin.getByRole("heading", { name: "首个团队已创建" })).toBeVisible();
  await step.getByRole("button", { name: "设置企业品牌" }).click();
  await admin.getByLabel("登录与接口语言").selectOption("en");
  await admin.getByRole("button", { name: "保存并继续" }).click();
  await expect(admin.getByRole("button", { name: "继续建组" })).toBeVisible();
  const english = await newPage(true);
  await english.goto("/login");
  await expect(english.locator("html")).toHaveAttribute("lang", "en");
  await expect(english.getByRole("heading", { name: "Sign in to 海岳服务" })).toBeVisible();
  await english.setViewportSize({ width: 320, height: 800 });
  await expect(english.getByRole("button", { name: "Show password" })).toBeVisible();
  await screen("branded-english", english);
  await english.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(english.getByRole("alert")).toHaveText("Enter your account and password.");
  await english.getByPlaceholder("Account").fill("service_first");
  await english.getByPlaceholder("Password").fill(password);
  const request = english.waitForRequest(req => req.url().endsWith("/dev-api/login") && req.method() === "POST");
  await english.getByRole("button", { name: "Sign in", exact: true }).click();
  expect((await request).headers()["accept-language"]).toBe("en");
  await english.waitForURL("**/index");
  console.log("品牌、团队首次建组、权限解释、员工只读入口和登录语言已核对。");
});
