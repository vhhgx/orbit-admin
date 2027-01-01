import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import JSZip from "jszip";
import type { Knex } from "knex";

// Reproduce the extension guide through the custom frontend without a pre-populated generator table.
export async function verifyNativeGenerator(page: Page, db: Knex) {
  await db.schema.createTable("biz_instrument", table => {
    table.increments("instrument_id");
    table.string("instrument_name", 100).notNullable();
    table.string("serial_no", 64).notNullable();
    table.date("calibration_date");
    table.string("status", 1).notNullable();
    table.text("remark");
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  await page.goto("/tool/gen");
  await button("导入数据表").click();
  await dialog.getByPlaceholder("搜索表名").fill("biz_instrument");
  await dialog.getByRole("combobox").selectOption("web");
  await dialog.getByRole("button", { name: "查询" }).click();
  await dialog.locator("tbody tr").filter({ hasText: "biz_instrument" }).locator("input[type=checkbox]").check();
  await dialog.getByRole("button", { name: "导入 1 张表" }).click();
  await expect(dialog).toHaveCount(0);
  await button("编辑配置").click();
  await button("基本信息").click();
  await page.getByLabel("表描述").fill("仪器档案");
  await button("字段信息").click();
  await expect(page.getByRole("columnheader", { name: "字段属性" })).toBeVisible();
  const labels = ["仪器编号", "仪器名称", "出厂编号", "校准日期", "使用状态", "备注"];
  for (const [i, label] of labels.entries()) {
    await page.locator("tbody tr").nth(i).locator("input:not([type=checkbox])").first().fill(label);
  }
  await button("生成设置").click();
  await page.getByLabel("生成业务名").fill("instrument");
  await page.getByLabel("生成功能名").fill("仪器台账");
  await button("保存配置").click();
  await page.waitForURL("**/tool/gen");
  await button("预览代码").click();
  const paths = [
    "src/extensions/instrument/module.json", "src/extensions/instrument/definition.generated.ts",
    "src/extensions/instrument/index.ts", "web/src/extensions/instrument/resource.generated.ts",
    "web/src/extensions/instrument/index.vue", "test/instrument.generated.test.ts", "docs/extensions/instrument.md"
  ];
  const previews = new Map<string, string>();
  for (const path of paths) {
    const item = dialog.getByRole("button", { name: path, exact: true });
    await item.click();
    await expect(item).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.locator('[aria-live="polite"]')).toHaveText(path);
    const text = await dialog.locator("pre").textContent();
    expect(text?.trim()).toBeTruthy();
    previews.set(path, text!);
  }
  await button(paths[0]!).click();
  if (process.env.SCREEN_DIR) {
    await page.screenshot({ path: join(process.env.SCREEN_DIR, "generator.png"), animations: "disabled" });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  const pending = page.waitForEvent("download");
  await button("生成代码").click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe("biz_instrument.zip");
  const zip = await JSZip.loadAsync(await readFile(await file.path()));
  expect(Object.keys(zip.files).filter(name => !zip.files[name]!.dir).sort()).toEqual([...paths].sort());
  for (const [path, preview] of previews) expect(await zip.file(path)!.async("string")).toBe(preview);
  const module = JSON.parse(previews.get(paths[0]!)!);
  expect(module).toMatchObject({ title: "仪器台账", table: "biz_instrument" });
  expect(module.fields.map((field: { label: string }) => field.label)).toEqual(labels.slice(1));
  console.log("仪器台账导入、配置、窄屏预览及 ZIP 内 7 个文件与预览逐项核对通过");
}
