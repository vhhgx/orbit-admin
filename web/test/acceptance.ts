import { chromium, expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const path = resolve(import.meta.dirname, "../../docs/product/roadmap.html");
const executablePath = process.env.CHROME_BIN || (existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined);
const browser = await chromium.launch(executablePath ? { executablePath } : {});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.goto(pathToFileURL(path).href);
  const rows = page.locator("#results details");
  await expect(rows).toHaveCount(33);
  const ids = await rows.locator(".code").allTextContents();
  expect(new Set(ids).size).toBe(33);
  for (const id of ids) {
    const proof = page.locator("#task-" + id + " .tests");
    expect(await proof.textContent()).not.toContain("undefined");
  }
  await page.locator("#task-F01 summary").click();
  await page.getByLabel("我已核对 F01 的交付内容").check();
  await page.reload();
  await expect(page.locator("#task-F01 em")).toHaveText("已复核");
  await page.getByLabel("复核范围").selectOption("done");
  await expect(rows).toHaveCount(1);
  const download = page.waitForEvent("download");
  await page.locator("#export").click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv.split("\r\n")).toHaveLength(2);
  expect(csv).toContain('"已实现","已复核"');
  expect(csv).not.toContain("F02");
  await page.locator("#reset").click();
  await page.getByLabel("复核范围").selectOption("external");
  expect(await rows.count()).toBeGreaterThan(2);
  await expect(page.locator("#task-S05 .alert").first()).toHaveText("需外部验证");
  await page.locator("#search").fill("试点 账单");
  await expect(rows).toHaveCount(1);
  await page.locator("#expand").click();
  await expect(rows).toHaveAttribute("open", "");
  await page.locator("#reset").click();
  for (const width of [1440, 1120, 900, 760, 390, 320]) {
    await page.setViewportSize({ width, height: width < 800 ? 842 : 980 });
    await page.locator("#expand").click();
    const overflowing = await page.locator("body,.sheet,.row,.more,.task,.side").evaluateAll(nodes => nodes
      .map(el => el as unknown as { scrollWidth: number; clientWidth: number; className: string })
      .filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.className).slice(0, 4));
    expect(overflowing, "水平滚动 " + width).toEqual([]);
    if (process.env.SCREEN_DIR && [1440, 390].includes(width)) {
      await page.evaluate("window.scrollTo(0, 0)");
      await page.screenshot({ path: join(process.env.SCREEN_DIR, "roadmap-" + width + ".png") });
    }
    await page.locator("#expand").click();
  }
  expect(errors).toEqual([]);
  console.log("33 项验收、个人复核、导出、筛选和 6 种屏宽均通过");
} finally { await browser.close(); }
