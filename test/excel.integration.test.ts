import ExcelJS from "exceljs";
import request from "supertest";
import type { Response } from "superagent";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { readExcel, writeExcel } from "../src/shared/excel.js";
import type { Context } from "koa";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("Excel import and export", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let token: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    http = request(createApp(deps).callback());
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
  });
  afterEach(async () => closeTestDependencies(deps));

  it("exports users, roles, posts, dictionary, and configuration as valid workbooks", async () => {
    const endpoints = [
      "/system/user/export", "/system/role/export", "/system/post/export",
      "/system/dict/type/export", "/system/dict/data/export", "/system/config/export"
    ];
    for (const endpoint of endpoints) {
      const response = await http.post(endpoint).set(auth()).buffer(true).parse(binaryParser);
      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toContain("application/vnd.openxmlformats");
      expect((response.body as Buffer).subarray(0, 2).toString()).toBe("PK");
      const rows = await readExcel(response.body as Buffer);
      expect(rows.length).toBeGreaterThan(0);
    }
  });

  it("applies form-encoded filters to unpaginated exports", async () => {
    const users = await http.post("/system/user/export").set(auth()).type("form").send({ userName: "admin", pageNum: 99, pageSize: 1 }).buffer(true).parse(binaryParser);
    const userRows = await readExcel(users.body as Buffer);
    expect(userRows).toHaveLength(1);
    expect(userRows[0]?.["登录名称"]).toBe("admin");

    const configs = await http.post("/system/config/export").set(auth()).type("form").send({ configKey: "sys.account.registerUser" }).buffer(true).parse(binaryParser);
    const configRows = await readExcel(configs.body as Buffer);
    expect(configRows).toHaveLength(1);
    expect(configRows[0]?.["参数键名"]).toBe("sys.account.registerUser");
  });

  it("imports new users and updates existing users without replacing their grants", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("用户数据");
    sheet.addRow(["部门编号", "登录名称", "用户名称", "用户邮箱", "手机号码", "用户性别", "账号状态"]);
    sheet.addRow([105, "exceluser", "Excel User", "excel@example.com", "13600000000", "男", "正常"]);
    sheet.addRow([103, "ry", "若依更新", "ry.updated@example.com", "13500000000", "女", "正常"]);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

    const response = await http.post("/system/user/importData").set(auth()).field("updateSupport", "true").attach("file", buffer, "users.xlsx");
    expect(response.body.code).toBe(200);
    expect(response.body.msg).toContain("共 2 条");
    const imported = await deps.db("sys_user").where({ user_name: "exceluser" }).first();
    expect(imported.nick_name).toBe("Excel User");
    expect(imported.password).toMatch(/^\$2[aby]\$/);
    expect((await deps.db("sys_user").where({ user_name: "ry" }).first())).toMatchObject({ nick_name: "若依更新", dept_id: 105 });
    expect(await deps.db("sys_user_role").where({ user_id: 2, role_id: 2 }).first()).toBeTruthy();
  });

  it("keeps successful import rows but reports mixed files as failures", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("用户数据");
    sheet.addRow(["部门编号", "登录名称", "用户名称", "用户邮箱", "手机号码", "用户性别", "账号状态"]);
    sheet.addRow([105, "partialok", "Partial", "partial@example.com", "13400000000", "男", "正常"]);
    sheet.addRow([105, "ry", "Duplicate", "", "", "男", "正常"]);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const response = await http.post("/system/user/importData").set(auth()).field("updateSupport", "false").attach("file", buffer, "mixed.xlsx");
    expect(response.body).toMatchObject({ code: 500 });
    expect(response.body.msg).toContain("很抱歉，导入失败！共 1 条");
    expect(await deps.db("sys_user").where({ user_name: "partialok" }).first()).toBeTruthy();
  });

  it("matches annotated headers and converts exported codes", async () => {
    const user = await http.post("/system/user/export").set(auth()).buffer(true).parse(binaryParser);
    const userBook = new ExcelJS.Workbook();
    await userBook.xlsx.load(user.body as Buffer as unknown as ExcelJS.Buffer);
    expect((userBook.worksheets[0]!.getRow(1).values as unknown[]).slice(1)).toEqual([
      "用户序号", "登录名称", "用户名称", "用户邮箱", "手机号码", "用户性别", "账号状态", "最后登录IP", "最后登录时间", "部门名称", "部门负责人"
    ]);
    expect(["男", "女", "未知"]).toContain(userBook.worksheets[0]!.getCell("F2").text);
    expect(userBook.worksheets[0]!.getCell("G2").text).toBe("正常");
    expect(userBook.worksheets[0]!.getCell("E2").numFmt).toBe("@");

    const dict = await http.post("/system/dict/data/export").set(auth()).buffer(true).parse(binaryParser);
    const dictRows = await readExcel(dict.body as Buffer);
    expect(dictRows[0]).toHaveProperty("是否默认");
    expect(dictRows[0]).not.toHaveProperty("回显样式");
    expect(["是", "否"]).toContain(dictRows[0]!["是否默认"]);
  });

  it("supports grouped headers, embedded images, prompts, and dropdown validation", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    const target: { type?: string; body?: Buffer; headers: Record<string, string> } = { headers: {} };
    const context = {
      set(name: string, value: string) { target.headers[name] = value; },
      set type(value: string) { target.type = value; },
      set body(value: Buffer) { target.body = value; }
    } as unknown as Context;
    await writeExcel(context, "capabilities", "capabilities", [
      { header: "序号", key: "id", type: "numeric", prompt: "唯一编号" },
      { header: "状态", key: "status", group: "业务字段", converter: { "0": "正常" }, combo: ["正常", "停用"] },
      { header: "图像", key: "image", group: "业务字段", type: "image" }
    ], [{ id: "7", status: "0", image: png }]);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(target.body! as unknown as ExcelJS.Buffer);
    const sheet = book.worksheets[0]!;
    expect(sheet.getCell("A1").value).toBe("序号");
    expect(sheet.getCell("B1").value).toBe("业务字段");
    expect(sheet.getCell("B2").value).toBe("状态");
    expect(sheet.getCell("A3").value).toBe(7);
    expect(sheet.getCell("B3").value).toBe("正常");
    expect(sheet.getImages()).toHaveLength(1);
    expect(sheet.getCell("A2").note).toBe("唯一编号");
    expect(sheet.getCell("B3").dataValidation.type).toBe("list");
  });
});

function binaryParser(response: Response, callback: (error: Error | null, body?: Buffer) => void): void {
  const chunks: Buffer[] = [];
  response.on("data", (chunk: Buffer) => chunks.push(chunk));
  response.on("end", () => callback(null, Buffer.concat(chunks)));
  response.on("error", callback);
}
