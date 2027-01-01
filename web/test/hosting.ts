import { expect } from "@playwright/test";
import { currentActor } from "../../src/modules/auth/authority.js";
import { signIn, workspaceTest } from "./workspace.js";

await workspaceTest(async (deps, newPage) => {
  const root = await newPage();
  await root.goto("/login");
  await signIn(root);
  await root.getByRole("link", { name: "企业运营台" }).click();
  const hub = deps.platform!;
  const operator = await currentActor(deps.db, 1);
  const password = "hosted-test-2026";
  for (const id of ["alpha", "beta"]) {
    const created = await hub.create({
      id, name: "公司" + id, plan: "trial", modules: ["customer", "equipment"], seats: 5, storageMb: 10, expiresAt: Date.now() + 86400000
    }, operator);
    await hub.activate({ ...created, password });
  }
  await root.reload();
  await expect(root.getByText("公司alpha", { exact: true })).toBeVisible();
  await root.locator("article").filter({ hasText: "公司alpha" }).getByRole("button", { name: "账单与对账" }).click();
  const billing = root.getByRole("dialog");
  await billing.getByLabel("每席每月单价").fill("12.34");
  await billing.getByRole("button", { name: "试算本月" }).click();
  await billing.getByRole("button", { name: "确认开账" }).click();
  await billing.getByLabel("流水号").fill("receipt-alpha");
  await billing.getByLabel("到账金额").fill("12.34");
  await billing.getByRole("button", { name: "登记收款" }).click();
  await billing.getByLabel("核销处理").selectOption("renew");
  await billing.getByRole("button", { name: "确认核销" }).click();
  await expect(billing).toContainText("已续期至");
  await root.keyboard.press("Escape");
  const a = await newPage();
  const b = await newPage();
  await a.goto("/login?tenant=alpha");
  await signIn(a, password);
  await b.goto("/login?tenant=beta");
  await signIn(b, password);
  const list = "/business/customer";
  await a.goto(list);
  await a.getByPlaceholder("客户名称").fill("只在甲查询");
  await a.getByLabel("每页条数").selectOption("50");
  await b.goto(list);
  await expect(b.getByPlaceholder("客户名称")).toHaveValue("");
  await expect(b.getByLabel("每页条数")).toHaveValue("10");
  await b.getByRole("link", { name: "设备台账" }).click();
  // Click immediately after navigation to catch stale actions during the leaving animation.
  await b.getByRole("button", { name: "新增", exact: true }).click();
  const dialog = b.getByRole("dialog");
  await dialog.getByLabel("设备名称").fill("冷却机");
  await dialog.getByLabel("资产编码").fill("BB01");
  await dialog.getByLabel("使用状态").selectOption("0");
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(b.getByText("冷却机", { exact: true })).toBeVisible();
  await a.getByRole("button", { name: /管理员/ }).click();
  await a.getByRole("menuitem", { name: "切换企业" }).click();
  await a.getByPlaceholder("留空返回平台工作区").fill("beta");
  await a.getByRole("button", { name: "退出并切换" }).click();
  await a.waitForURL("**/login");
  await signIn(a, password);
  await expect(a.getByRole("heading", { name: "企业与套餐" })).toHaveCount(0);
  await a.goto(list);
  await expect(a.getByPlaceholder("客户名称")).toHaveValue("");
  await expect(a.getByLabel("每页条数")).toHaveValue("10");
  await b.reload();
  await expect(b.getByText("冷却机", { exact: true })).toBeVisible();
  console.log("双企业同时登录、切换重验、表格偏好隔离和原生设备模块通过");
}, true);
