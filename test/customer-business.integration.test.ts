import request from "supertest";
import type { Response } from "superagent";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { readExcel } from "../src/shared/excel.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";

describe("generated-style customer business module", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let adminToken: string;
  let ryToken: string;
  const auth = (token = adminToken) => ({ Authorization: `Bearer ${token}` });

  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    http = request(createApp(deps).callback());
    adminToken = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
    ryToken = (await http.post("/login").send({ username: "ry", password: "admin123" })).body.token;
  });
  afterEach(async () => closeTestDependencies(deps));

  it("mounts CRUD and export with validation, permissions and audit logging", async () => {
    expect((await http.get("/business/customer/list")).body).toMatchObject({ code: 401 });
    expect((await http.post("/business/customer").set(auth(ryToken)).send({ customerName: "无权限客户" })).body).toMatchObject({ code: 403 });

    const created = await http.post("/business/customer").set(auth()).send({
      deptId: 105, customerName: "北辰服务", contactName: "王芳", phone: "13900000001", email: "contact@beichen.example", status: "0", remark: "集成测试"
    });
    expect(created.body).toMatchObject({ code: 200, data: { customerId: expect.any(Number) } });
    const customerId = created.body.data.customerId as number;

    const duplicate = await http.post("/business/customer").set(auth()).send({ deptId: 105, customerName: "北辰服务" });
    expect(duplicate.body.msg).toContain("已存在");
    const updated = await http.put("/business/customer").set(auth()).send({ customerId, contactName: "王芳修改", status: "1" });
    expect(updated.body.code).toBe(200);
    expect((await http.get(`/business/customer/${customerId}`).set(auth())).body).toMatchObject({
      code: 200, data: { customerId, customerName: "北辰服务", contactName: "王芳修改", status: "1", deptId: 105 }
    });

    const exported = await http.post("/business/customer/export").set(auth()).send({ customerName: "北辰" }).buffer(true).parse(binaryParser);
    expect(exported.status).toBe(200);
    expect(exported.headers["content-type"]).toContain("application/vnd.openxmlformats");
    expect((exported.body as Buffer).subarray(0, 2).toString()).toBe("PK");
    expect(await readExcel(exported.body as Buffer)).toEqual(expect.arrayContaining([
      expect.objectContaining({ "客户名称": "北辰服务", "联系人": "王芳修改" })
    ]));
    expect((await http.delete(`/business/customer/${customerId}`).set(auth())).body.code).toBe(200);
    expect((await http.get(`/business/customer/${customerId}`).set(auth())).body.msg).toContain("不存在");

    await deps.taskQueue.drain();
    const operations = await deps.db("sys_oper_log").where({ title: "客户管理" }).orderBy("oper_id");
    expect(operations.map((row) => Number(row.business_type))).toEqual(expect.arrayContaining([1, 2, 3, 5]));
  });

  it("applies current role department scope to lists and details", async () => {
    const adminList = await http.get("/business/customer/list?pageNum=1&pageSize=20").set(auth());
    expect(adminList.body.rows.map((row: { customerName: string }) => row.customerName)).toEqual(expect.arrayContaining(["星海科技", "远山制造"]));

    const scoped = await http.get("/business/customer/list?pageNum=1&pageSize=20").set(auth(ryToken));
    expect(scoped.body.rows.map((row: { customerName: string }) => row.customerName)).toContain("远山制造");
    expect(scoped.body.rows.map((row: { customerName: string }) => row.customerName)).not.toContain("星海科技");
    expect((await http.get("/business/customer/1").set(auth(ryToken))).body.msg).toContain("无权访问");
    expect((await http.get("/business/customer/2").set(auth(ryToken))).body).toMatchObject({ code: 200, data: { customerName: "远山制造" } });
  });

  it("registers concrete OpenAPI operations and schemas", async () => {
    const document = (await http.get("/v3/api-docs")).body;
    expect(document.paths["/business/customer/list"].get).toMatchObject({ tags: ["客户管理"], security: [{ BearerAuth: [] }] });
    expect(document.paths["/business/customer"].post.requestBody.content["application/json"].schema.$ref).toBe("#/components/schemas/CustomerInput");
    expect(document.components.schemas.Customer.properties).toMatchObject({ customerId: { type: "integer" }, customerName: { type: "string" }, deptId: { type: "integer" } });
  });
});

function binaryParser(response: Response, callback: (error: Error | null, body?: Buffer) => void): void {
  const chunks: Buffer[] = [];
  response.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
  response.on("end", () => callback(null, Buffer.concat(chunks)));
  response.on("error", callback);
}
