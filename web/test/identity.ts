import { expect } from "@playwright/test";
import { providerFixture } from "../../test/identity-provider.js";
import { signIn, workspaceTest } from "./workspace.js";
import { currentActor } from "../../src/modules/auth/authority.js";
import { setModule } from "../../src/modules/atelier/modules.js";

const provider = await providerFixture();
try {
  await workspaceTest(async (deps, newPage) => {
    const { db } = deps;
    await setModule(deps, "equipment", true, await currentActor(db, 1));
    await db("sys_role").insert({ role_id: 3, role_name: "报修专员", role_key: "tech", role_sort: 3, data_scope: "1", status: "0" });
    const menus = await db("sys_menu").whereIn("perms", ["business:equipment:list", "business:equipment:query"]);
    for (const menu of menus) await db("sys_role_menu").insert({ role_id: 3, menu_id: menu.menu_id });
    const page = await newPage();
    await page.goto("/login");
    Object.assign(deps.config, provider.options, { OIDC_REDIRECT_URI: new URL(page.url()).origin + "/sso/callback" });
    await signIn(page);
    await page.goto("/delivery/identity");
    await expect(page.locator("main")).toContainText("企业单点登录 · 已配置");
    const source = {
      format: "orbit-admin-directory/1", issuer: provider.issuer, members: [
        { account: "ry", name: "王工", subject: provider.subject.value, department: ["若依科技", "运营组"], bind: true, roles: ["tech", "common"] },
        { account: "other", name: "李工", subject: "missing-role", department: ["若依科技"], roles: ["invalid"] }
      ]
    };
    await page.locator('input[type="file"][accept=".json"]').setInputFiles({
      name: "directory.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(source))
    });
    await page.getByRole("button", { name: "同步有效行" }).click();
    await page.getByRole("button", { name: "确认同步" }).click();
    await expect(page.getByText("已变更 1 名成员，1 项异常")).toBeVisible();
    await page.getByRole("button", { name: "已人工处理" }).click();
    await expect(page.getByText("暂无待处理的异常")).toBeVisible();
    const person = await newPage(true);
    await person.route(provider.issuer + "/authorize**", route => route.continue());
    await person.goto("/login");
    await person.getByRole("button", { name: "企业单点登录" }).click();
    await person.waitForURL("**/index");
    await person.getByRole("button", { name: "切换应用" }).click();
    await expect(person.getByRole("menuitem", { name: /客户管理/ })).toContainText("普通角色");
    await person.getByRole("menuitem", { name: /设备台账.*报修专员/ }).click();
    await person.waitForURL("**/business/equipment");
    await expect(person.getByRole("button", { name: "新增" })).toHaveCount(0);
    await page.getByRole("button", { name: "成员与交接" }).click();
    await page.getByRole("button", { name: "离职交接" }).click();
    const modal = page.getByRole("dialog");
    await modal.getByRole("combobox").selectOption("admin");
    await modal.getByRole("button", { name: "预览交接" }).click();
    await modal.getByRole("button", { name: "交接并停用" }).click();
    await expect(page.locator("main")).toContainText("已交给 admin");
    await person.reload();
    await person.waitForURL(/\/login/);
    console.log("OIDC round trip, per-module roles, organization preview, issues and exit verified.");
  });
} finally { provider.server.close(); }
