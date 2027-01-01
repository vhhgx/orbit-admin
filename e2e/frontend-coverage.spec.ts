import { test, expect } from "./fixtures.js";
import { authorization, expectRuoYiSuccess, login } from "./helpers.js";

const visibleModuleRoutes = [
  "/system/user",
  "/system/role",
  "/system/menu",
  "/system/dept",
  "/system/post",
  "/system/dict",
  "/system/config",
  "/system/notice",
  "/system/log/operlog",
  "/system/log/logininfor",
  "/monitor/online",
  "/monitor/job",
  "/monitor/druid",
  "/monitor/server",
  "/monitor/cache",
  "/monitor/cacheList",
  "/tool/build",
  "/tool/gen",
  "/tool/swagger",
  "/user/profile"
];

const permissionRoutes = [
  "/system/user-auth/role/1",
  "/system/role-auth/user/1",
  "/system/dict-data/index/1",
  "/monitor/job-log/index/1"
];

test.describe("完整模块和权限路由覆盖", () => {
  test("所有可见模块和隐藏授权页面都能加载", async ({ page }) => {
    test.setTimeout(120_000);
    const headers = authorization(await login(page));
    const list = async () => {
      const info = await expectRuoYiSuccess(await page.request.get("/dev-api/tool/gen/list?tableName=sys_post", { headers }));
      return (info.rows as { tableName: string; tableId: number }[]).find(item => item.tableName === "sys_post");
    };
    let record = await list();
    if (!record) {
      await expectRuoYiSuccess(await page.request.post("/dev-api/tool/gen/importTable?tables=sys_post&tplWebType=element-ui", { headers }));
      record = await list();
    }
    expect(record?.tableId).toBeTruthy();
    const editPath = "/tool/gen-edit/index/" + record!.tableId;

    for (const path of [...visibleModuleRoutes, ...permissionRoutes, editPath]) {
      await page.goto(path);
      await page.waitForLoadState("domcontentloaded");
      await expect(page.locator("#app"), `${path} did not mount the Vue app`).toBeVisible();
      await expect(page.locator(".app-main"), `${path} did not render the layout content`).toBeVisible();
      if (path === editPath) await expect(page.getByPlaceholder("请输入仓库名称")).toHaveValue("sys_post");
      await expect(page.locator(".error-page"), `${path} rendered an error page`).toHaveCount(0);
    }
  });
});
