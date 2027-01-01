import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import ExcelJS from "exceljs";
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { readExcel } from "../src/shared/excel.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";

describe("customer import and export tasks", () => {
  let deps: AppDependencies;
  let root: string;
  let api: ReturnType<typeof request>;
  let owner: { Authorization: string };
  let staff: typeof owner;
  const url = "/business/customer";
  const task = "/system/dataTask/";
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "rh-task-test-"));
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false", PROFILE_PATH: root });
    api = request(createApp(deps).callback());
    const login = async (username: string) => ({ Authorization: "Bearer " + (await api.post("/login").send({ username, password: "admin123" })).body.token });
    owner = await login("admin");
    staff = await login("ry");
  });
  afterEach(async () => { await closeTestDependencies(deps); await rm(root, { recursive: true, force: true }); });
  const preview = (buffer: Buffer, fields: Record<string, string> = {}) => api.post(url + "/import/preview").set(owner)
    .field({ version: "customer-v1", ...fields }).attach("file", buffer, "客户.xlsx");
  const commit = (id: string) => api.post(url + "/import/confirm").set(owner).send({ id });

  it("previews 100 custom rows, writes 97 once and retries only 3 corrected failures", async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("手工台账");
    sheet.addRow(["公司", "邮箱", "联系人"]);
    for (let i = 1; i <= 100; i++) sheet.addRow(["商户" + i, i % 30 ? "staff@example.org" : "无效邮箱", "张三"]);
    const source = Buffer.from(await book.xlsx.writeBuffer());
    const headers = await preview(source);
    expect(headers.body.data.headers).toEqual(["公司", "邮箱", "联系人"]);
    const test = await preview(source, { mapping: JSON.stringify({ customerName: "公司" }) });
    expect(test.body.data.counts).toEqual({ add: 97, error: 3, skip: 0, update: 0 });
    const id = test.body.data.id;
    expect((await deps.db("biz_customer")).length).toBe(2);
    const entry = await commit(id);
    expect(entry.body.code, entry.body.msg).toBe(200);
    const taskId = entry.body.data.taskId;
    expect((await commit(id)).body.data.taskId).toBe(taskId);
    await deps.taskQueue.drain();
    const first = (await api.get(task + taskId).set(owner)).body.data;
    expect(first).toMatchObject({ status: "PARTIAL", totalCount: 100, successCount: 97, failureCount: 3, processedCount: 100 });
    expect(first).not.toHaveProperty("inputFile");
    const download = await api.get(task + taskId + "/download?kind=error").set(owner);
    const retry = new ExcelJS.Workbook();
    await retry.xlsx.load(download.body);
    const failed = retry.worksheets[0]!;
    expect(failed.rowCount).toBe(4);
    for (const i of [2, 3, 4]) failed.getCell("E" + i).value = "fixed@example.org";
    const retried = await preview(Buffer.from(await retry.xlsx.writeBuffer()), { retryOf: taskId });
    expect(retried.body.data.counts.add).toBe(3);
    failed.getCell("A2").value = 2;
    const invalid = await preview(Buffer.from(await retry.xlsx.writeBuffer()), { retryOf: taskId });
    expect(invalid.body.msg).toContain("失败的行号");
    const second = (await commit(retried.body.data.id)).body.data;
    await deps.taskQueue.drain();
    expect((await api.get(task + second.taskId).set(owner)).body.data).toMatchObject({ status: "SUCCEEDED", totalCount: 3, successCount: 3 });
    expect((await deps.db("biz_customer")).length).toBe(102);
    const skipped = await preview(source, { strategy: "skip", mapping: JSON.stringify({ customerName: "公司", email: "" }) });
    expect(skipped.body.data.counts.skip).toBe(100);
  }, 30000);

  it("checks the current owner, module and field entitlements again when downloading", async () => {
    for (const name of ["export", "phoneRead", "phoneExport"]) {
      const menu = await deps.db("sys_menu").where("perms", "business:customer:" + name).first();
      await deps.db("sys_role_menu").insert({ role_id: 2, menu_id: menu.menu_id });
    }
    const { taskId } = (await api.post(url + "/export/task").set(staff).send({ ids: [1, 2] })).body.data;
    await deps.taskQueue.drain();
    const file = task + taskId + "/download?kind=output";
    expect((await api.get(file).set(owner)).body.code).toBe(404);
    expect(await readExcel((await api.get(file).set(staff)).body)).toMatchObject([{ 客户名称: "远山制造", 联系电话: "13800000002" }]);
    const permission = await deps.db("sys_menu").where("perms", "business:customer:phoneExport").first();
    await deps.db("sys_role_menu").where({ role_id: 2, menu_id: permission.menu_id }).del();
    expect((await api.get(file).set(staff)).body.code).toBe(403);
    await deps.db("rh_module").where("module_key", "customer").update({ enabled: false });
    expect((await api.get(file).set(staff)).body.code).toBe(403);
  });
});
