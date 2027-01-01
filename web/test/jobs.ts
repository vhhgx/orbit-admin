import { expect } from "@playwright/test";
import ExcelJS from "exceljs";
import { readFile } from "node:fs/promises";
import { readExcel } from "../../src/shared/excel.js";
import { signIn, workspaceTest } from "./workspace.js";

await workspaceTest(async (deps, newPage) => {
  const page = await newPage();
  await page.goto("/login");
  await signIn(page);
  await page.goto("/business/customer");
  const dialog = page.getByRole("dialog");
  const book = new ExcelJS.Workbook();
  const input = book.addWorksheet("本月客户");
  input.addRow(["企业名称", "联系人"]);
  input.addRow(["海星贸易", "周琳"]);
  await page.getByRole("button", { name: "导入", exact: true }).click();
  await dialog.getByLabel("客户工作簿").setInputFiles({
    buffer: Buffer.from(await book.xlsx.writeBuffer()), name: "本月.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
  await dialog.getByLabel("客户名称").selectOption("企业名称");
  await dialog.getByRole("button", { name: "重新试算" }).click();
  await expect(dialog.getByText("海星贸易")).toBeVisible();
  await dialog.getByRole("button", { name: "确认导入" }).click();
  await expect(page.getByText("客户导入", { exact: true })).toBeVisible();
  await deps.taskQueue.drain();
  await page.reload();
  const row = page.locator("tbody tr").filter({ hasText: "海星贸易" });
  await row.locator("input[type=checkbox]").check();
  await page.getByRole("button", { name: "导出", exact: true }).click();
  await dialog.getByRole("button", { name: "确认导出" }).click();
  await expect(page.getByText("客户导出", { exact: true })).toBeVisible();
  await deps.taskQueue.drain();
  await page.goto("/system/user");
  await page.getByRole("button", { name: "任务中心", exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载结果" }).first().click();
  const rows = await readExcel(await readFile(await (await pending).path()));
  expect(rows).toMatchObject([{ 客户名称: "海星贸易" }]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "后台导出" }).click();
  await expect(page.getByText("用户导出", { exact: true })).toBeVisible();
  await deps.taskQueue.drain();
  expect((await deps.db("sys_data_task").where("status", "SUCCEEDED")).length).toBe(3);
  console.log("浏览器验证通过，覆盖自定义表头映射、离页取回选中记录和用户后台导出");
});
