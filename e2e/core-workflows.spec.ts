import { test, expect } from "./fixtures.js";
import { authorization, expectRuoYiSuccess, login } from "./helpers.js";

test("login, dynamic menu, user query, add dialog and logout", async ({ page }) => {
  await login(page);
  await expect(page.getByText("首页", { exact: true }).first()).toBeVisible();

  await page.goto("/system/user");
  await expect(page.getByRole("columnheader", { name: "用户名称" })).toBeVisible();
  await expect(page.getByText("admin", { exact: true }).first()).toBeVisible();
  await expect(page.locator(".mb8").getByRole("button", { name: "新增" })).toBeVisible();
  await expect(page.locator(".mb8").getByRole("button", { name: "导入" })).toBeVisible();
  await expect(page.locator(".mb8").getByRole("button", { name: "导出" })).toBeVisible();

  await page.getByPlaceholder("请输入用户名称").fill("admin");
  await Promise.all([
    page.waitForResponse((response) => response.url().includes("/dev-api/system/user/list")),
    page.getByPlaceholder("请输入用户名称").press("Enter")
  ]);
  await expect(page.getByText("admin", { exact: true }).first()).toBeVisible();

  await page.locator(".mb8").getByRole("button", { name: "新增" }).click();
  await expect(page.getByRole("dialog").getByText("添加用户", { exact: true })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "取 消" }).click();

  await page.locator(".avatar-container").hover();
  await page.getByText("退出登录", { exact: true }).click();
  await page.getByRole("button", { name: "确定" }).click();
  await page.waitForURL(/\/login(?:\?.*)?$/);
  await expect(page.getByPlaceholder("账号")).toBeVisible();
});

test("button permissions hide writes from a read-only role", async ({ page }) => {
  const adminToken = await login(page);
  const suffix = Date.now().toString(36);
  const roleKey = `e2e_read_${suffix}`;
  const userName = `e2e${suffix}`.slice(0, 20);
  let roleId: number | undefined;
  let userId: number | undefined;

  try {
    await expectRuoYiSuccess(await page.request.post("/dev-api/system/role", {
      headers: authorization(adminToken),
      data: { roleName: `E2E只读${suffix}`, roleKey, roleSort: 99, status: "0", menuIds: [1, 100] }
    }));
    const roles = await expectRuoYiSuccess(await page.request.get(`/dev-api/system/role/list?pageNum=1&pageSize=20&roleKey=${roleKey}`, { headers: authorization(adminToken) }));
    roleId = Number((roles.rows as Array<{ roleId: number }>)[0]?.roleId);
    expect(roleId).toBeGreaterThan(0);

    await expectRuoYiSuccess(await page.request.post("/dev-api/system/user", {
      headers: authorization(adminToken),
      data: { deptId: 103, userName, nickName: "E2E只读用户", password: "ReadOnly123!", status: "0", roleIds: [roleId], postIds: [1] }
    }));
    const users = await expectRuoYiSuccess(await page.request.get(`/dev-api/system/user/list?pageNum=1&pageSize=20&userName=${userName}`, { headers: authorization(adminToken) }));
    userId = Number((users.rows as Array<{ userId: number }>)[0]?.userId);
    expect(userId).toBeGreaterThan(0);

    await page.context().clearCookies();
    const readOnlyToken = await login(page, userName, "ReadOnly123!");
    await page.goto("/system/user");
    await expect(page.getByRole("columnheader", { name: "用户名称" })).toBeVisible();
    await expect(page.locator(".mb8").getByRole("button", { name: "新增" })).toHaveCount(0);
    await expect(page.locator(".mb8").getByRole("button", { name: "导入" })).toHaveCount(0);
    await expect(page.locator(".mb8").getByRole("button", { name: "导出" })).toHaveCount(0);

    const forbidden = await page.request.post("/dev-api/system/user", {
      headers: authorization(readOnlyToken),
      data: { userName: `denied${suffix}`, nickName: "Denied", password: "Denied123!" }
    });
    expect((await forbidden.json() as { code: number }).code).toBe(403);
  } finally {
    if (userId) await page.request.delete(`/dev-api/system/user/${userId}`, { headers: authorization(adminToken) });
    if (roleId) await page.request.delete(`/dev-api/system/role/${roleId}`, { headers: authorization(adminToken) });
  }
});

test("generator import, list and Node TypeScript preview", async ({ page }) => {
  const token = await login(page);
  const headers = authorization(token);
  const listed = await expectRuoYiSuccess(await page.request.get("/dev-api/tool/gen/list?pageNum=1&pageSize=20&tableName=sys_post", { headers }));
  if (!(listed.rows as Array<{ tableName: string }>).some((row) => row.tableName === "sys_post")) {
    await expectRuoYiSuccess(await page.request.post("/dev-api/tool/gen/importTable?tables=sys_post&tplWebType=element-ui", { headers }));
  }

  await page.goto("/tool/gen");
  const row = page.getByRole("row").filter({ hasText: "sys_post" });
  await expect(row).toBeVisible();
  await Promise.all([
    page.waitForResponse((response) => /\/dev-api\/tool\/gen\/preview\//.test(response.url())),
    row.getByRole("button", { name: "预览" }).click()
  ]);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "types.ts" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "schema.ts" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "repository.ts" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "service.ts" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "routes.ts" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "module.ts" })).toBeVisible();
  await expect(dialog.getByRole("tab", { name: /\.java$/ })).toHaveCount(0);
});

test("authenticated browser upload and download preserve file bytes", async ({ page }) => {
  const token = await login(page);
  const result = await page.evaluate(async ({ authToken }) => {
    const data = new FormData();
    data.append("file", new Blob(["browser-e2e-upload"], { type: "text/plain" }), "browser-e2e.txt");
    const upload = await fetch("/dev-api/common/upload", { method: "POST", headers: { Authorization: `Bearer ${authToken}` }, body: data });
    const body = await upload.json() as { code: number; fileName: string };
    const download = await fetch(`/dev-api${body.fileName}`);
    return { uploadStatus: upload.status, code: body.code, fileName: body.fileName, downloadStatus: download.status, content: await download.text() };
  }, { authToken: token });
  expect(result).toMatchObject({ uploadStatus: 200, code: 200, downloadStatus: 200, content: "browser-e2e-upload" });
  expect(result.fileName).toMatch(/^\/profile\/upload\//);
});

test("customer CRUD and XLSX export work through the browser network stack", async ({ page }) => {
  const token = await login(page);
  const suffix = Date.now().toString(36);
  const customerName = `浏览器客户${suffix}`;
  let customerId: number | undefined;

  try {
    const result = await page.evaluate(async ({ authToken, name }) => {
      const headers = { Authorization: `Bearer ${authToken}`, "Content-Type": "application/json" };
      const create = await fetch("/dev-api/business/customer", {
        method: "POST", headers,
        body: JSON.stringify({ deptId: 103, customerName: name, contactName: "浏览器联系人", phone: "13900000008", status: "0" })
      });
      const created = await create.json() as { code: number; data?: { customerId?: number }; msg?: string };
      if (created.code !== 200 || !created.data?.customerId) return { createStatus: create.status, created };

      const id = created.data.customerId;
      const list = await fetch(`/dev-api/business/customer/list?pageNum=1&pageSize=10&customerName=${encodeURIComponent(name)}`, { headers });
      const listed = await list.json() as { code: number; rows?: Array<{ customerId: number; customerName: string }> };
      const update = await fetch("/dev-api/business/customer", {
        method: "PUT", headers,
        body: JSON.stringify({ customerId: id, contactName: "浏览器联系人已更新", status: "1" })
      });
      const updated = await update.json() as { code: number };
      const detail = await fetch(`/dev-api/business/customer/${id}`, { headers });
      const detailed = await detail.json() as { code: number; data?: { contactName?: string; status?: string } };
      const exportResponse = await fetch("/dev-api/business/customer/export", {
        method: "POST", headers, body: JSON.stringify({ customerName: name })
      });
      const exported = new Uint8Array(await exportResponse.arrayBuffer());
      return {
        customerId: id,
        createStatus: create.status,
        createCode: created.code,
        listCode: listed.code,
        listed: listed.rows?.some((row) => row.customerId === id && row.customerName === name),
        updateCode: updated.code,
        detailCode: detailed.code,
        contactName: detailed.data?.contactName,
        status: detailed.data?.status,
        exportStatus: exportResponse.status,
        exportType: exportResponse.headers.get("content-type"),
        exportMagic: Array.from(exported.slice(0, 2))
      };
    }, { authToken: token, name: customerName });

    customerId = "customerId" in result ? result.customerId : undefined;
    expect(result).toMatchObject({
      createStatus: 200, createCode: 200, listCode: 200, listed: true, updateCode: 200,
      detailCode: 200, contactName: "浏览器联系人已更新", status: "1", exportStatus: 200,
      exportMagic: [80, 75]
    });
    expect("exportType" in result ? result.exportType : "").toContain("application/vnd.openxmlformats");
  } finally {
    if (customerId) {
      const removed = await page.request.delete(`/dev-api/business/customer/${customerId}`, { headers: authorization(token) });
      expect((await removed.json() as { code: number }).code).toBe(200);
    }
  }
});

test("Swagger UI renders customer and asynchronous data task contracts", async ({ page }) => {
  const apiUrl = process.env.E2E_API_URL;
  expect(apiUrl, "E2E_API_URL must be provided by the E2E runner").toBeTruthy();
  await page.goto(`${apiUrl}/swagger-ui.html`);
  await expect(page.locator(".swagger-ui")).toBeVisible();
  await expect(page.getByRole("heading", { name: /RuoYi-Vue Koa 3 API/ })).toBeVisible();
  await expect(page.getByText("客户管理", { exact: true })).toBeVisible();
  await expect(page.getByText("异步数据任务", { exact: true })).toBeVisible();
});

test("form builder cancellation does not surface an unhandled page error", async ({ page }) => {
  await login(page);
  await page.goto("/tool/build");
  await page.locator(".components-item").first().click();

  await page.getByRole("button", { name: "复制代码", exact: true }).click();
  const codeDialog = page.getByRole("dialog");
  await expect(codeDialog).toBeVisible();
  await codeDialog.getByRole("button", { name: "取消", exact: true }).click();

  await page.getByRole("button", { name: "清空", exact: true }).click();
  await page.getByRole("button", { name: "取消", exact: true }).click();
});
