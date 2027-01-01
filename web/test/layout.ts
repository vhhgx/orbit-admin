import { join } from "node:path";
import { expect } from "@playwright/test";
import { signIn, workspaceTest } from "./workspace.js";

const pages = [
  ["delivery/setup", "交付向导"], ["delivery/modules", "模块管理"], ["delivery/access", "权限解释"],
  ["delivery/release", "升级与恢复"], ["delivery/settings", "配置迁移"], ["delivery/identity", "组织与身份"],
  ["delivery/support", "现场支持"], ["platform", "企业运营台"], ["business/customer", "客户管理"],
  ["workspace/todo", "我的待办"], ["workspace/messages", "业务消息"], ["workspace/reports", "工作负载"],
  ["inbox", "个人收件箱"], ["index", "若依"], ["system/user", "用户管理"], ["tool/gen", "代码生成"],
  ["tool/build", "表单构建"]
] as const;
const widths = [1440, 1024, 768, 390, 320];

await workspaceTest(async (_deps, newPage) => {
  const page = await newPage();
  await page.goto("/login");
  await signIn(page);
  const tab = page.getByRole("tablist", { name: "已打开页面" }).getByRole("tab", { selected: true });

  async function check(name: string, taskOpen = false) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 860 });
      await page.evaluate("document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))");
      await page.evaluate("Promise.allSettled(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished))");
      const id = name + " " + width;
      const overflow = await page.evaluate<number>("document.documentElement.scrollWidth - innerWidth");
      expect(overflow, id + " 全页横向溢出").toBeLessThanOrEqual(1);
      if (taskOpen) {
        await expect(page.getByText("暂无任务记录")).toBeInViewport({ ratio: 0.98 });
      } else {
        await expect(tab, id + " 当前页签不可见").toBeInViewport({ ratio: 0.95 });
      }
      if (process.env.SCREEN_DIR && [320, 390, 1440].includes(width)) {
        await page.screenshot({ path: join(process.env.SCREEN_DIR, name.replace("/", "-") + "-" + width + ".png"), fullPage: true });
      }
    }
  }
  for (const [path, title] of pages) {
    await page.setViewportSize({ width: 1440, height: 860 });
    await page.goto("/" + path);
    await expect(page.locator("main h1").first()).toContainText(title);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("main [role=alert]")).toHaveCount(0);
    await check(path);
  }
  await page.getByRole("button", { name: "任务中心", exact: true }).click();
  await expect(page.getByText("暂无任务记录")).toBeVisible();
  await check("tasks", true);
  console.log(`${pages.length} 个页面与任务中心通过 ${widths.join("、")} 像素下的布局及页签检查。`);
}, true);
