import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";
import type Koa from "koa";

describe("OpenAPI and test controller", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let token: string;
  let app: Koa;

  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    app = createApp(deps);
    http = request(app.callback());
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
  });
  afterEach(async () => closeTestDependencies(deps));

  it("publishes an OpenAPI document and self-hosted Swagger UI", async () => {
    const spec = await http.get("/v3/api-docs").expect(200);
    expect(spec.body).toMatchObject({ openapi: "3.0.3", info: { title: "RuoYi-Vue Koa 3 API" } });
    const router = (app.middleware.find((middleware) => "router" in middleware) as Koa.Middleware & { router: { stack: Array<{ path: string | RegExp; methods: string[] }> } }).router;
    const registered = new Set(router.stack.flatMap((layer) => {
      if (typeof layer.path !== "string") return [];
      const path = normalizePath(layer.path);
      return layer.methods.filter((method) => ["GET", "POST", "PUT", "DELETE"].includes(method)).map((method) => `${method.toLowerCase()} ${path}`);
    }));
    const documented = new Set(Object.entries(spec.body.paths).flatMap(([path, operations]) => Object.keys(operations as object).map((method) => `${method} ${path}`)));
    expect([...registered].filter((route) => !documented.has(route))).toEqual([]);
    expect(documented.size).toBe(registered.size);
    expect(spec.body.paths["/login"].post.security).toBeUndefined();
    expect(spec.body.paths["/system/user/list"].get.security).toEqual([{ BearerAuth: [] }]);
    expect(spec.body.components.schemas).toHaveProperty("TableDataInfo");
    expect(spec.body.components.schemas).toHaveProperty("User");
    expect(spec.body.paths["/system/user/list"].get.parameters).toContainEqual({ $ref: "#/components/parameters/PageNum" });
    expect(spec.body.paths["/login"].post.requestBody.content["application/json"].schema.$ref).toBe("#/components/schemas/LoginBody");
    expect(spec.body.paths["/system/user/list"].get.responses["401"].$ref).toBe("#/components/responses/Unauthorized");

    const uploadProperties = spec.body.paths["/common/upload"].post.requestBody.content["multipart/form-data"].schema.properties;
    expect(uploadProperties.file).toMatchObject({ type: "string", format: "binary" });
    const uploadsSchema = spec.body.paths["/common/uploads"].post.requestBody.content["multipart/form-data"].schema;
    expect(uploadsSchema.required).toEqual(["files"]);
    expect(uploadsSchema.properties.files).toMatchObject({ type: "array", minItems: 1, items: { type: "string", format: "binary" } });
    const avatarSchema = spec.body.paths["/system/user/profile/avatar"].post.requestBody.content["multipart/form-data"].schema;
    expect(avatarSchema.required).toEqual(["avatarfile"]);
    expect(avatarSchema.properties.avatarfile).toMatchObject({ type: "string", format: "binary" });
    const importSchema = spec.body.paths["/system/user/importData"].post.requestBody.content["multipart/form-data"].schema;
    expect(importSchema.required).toEqual(["file"]);
    expect(importSchema.properties).toMatchObject({ file: { type: "string", format: "binary" }, updateSupport: { type: "boolean" } });

    const asyncImport = spec.body.paths["/system/dataTask/user/import"].post;
    expect(asyncImport.tags).toEqual(["异步数据任务"]);
    expect(asyncImport.requestBody.content["multipart/form-data"].schema).toMatchObject({
      required: ["file"], properties: { file: { type: "string", format: "binary" }, updateSupport: { type: "boolean", default: false } }
    });
    expect(asyncImport.parameters).toContainEqual(expect.objectContaining({ name: "Idempotency-Key", in: "header", required: false }));
    expect(spec.body.paths["/system/dataTask/user/export"].post.requestBody.content["application/json"].schema.$ref).toBe("#/components/schemas/DataTaskExportInput");
    expect(spec.body.paths["/system/dataTask/list"].get.parameters).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "status", in: "query" }),
      expect.objectContaining({ name: "taskType", in: "query" })
    ]));
    expect(spec.body.paths["/system/dataTask/{taskId}/download"].get.parameters).toContainEqual(expect.objectContaining({ name: "kind", in: "query" }));
    expect(spec.body.paths["/system/dataTask/{taskId}/download"].get.responses["200"].content["application/octet-stream"].schema).toEqual({ type: "string", format: "binary" });
    expect(spec.body.paths["/system/dataTask/{taskId}"].get.responses["200"].content["application/json"].schema.allOf[1].properties.data.$ref).toBe("#/components/schemas/DataTask");
    expect(spec.body.components.schemas.DataTask.properties.status.enum).toEqual(["PENDING", "RUNNING", "SUCCEEDED", "PARTIAL", "FAILED", "CANCELLED"]);
    expect(spec.body.components.schemas.DataTask.required).toEqual(expect.arrayContaining(["taskId", "taskType", "status", "progress", "hasOutputFile"]));

    const writeSchemas: Array<[string, "post" | "put", string]> = [
      ["/system/user", "post", "UserInput"], ["/system/role", "post", "RoleInput"],
      ["/system/menu", "post", "MenuInput"], ["/system/dept", "post", "DeptInput"],
      ["/system/post", "post", "PostInput"], ["/system/dict/type", "post", "DictTypeInput"],
      ["/system/dict/data", "post", "DictDataInput"], ["/system/config", "post", "ConfigInput"],
      ["/system/notice", "post", "NoticeInput"], ["/monitor/job", "post", "JobInput"],
      ["/tool/gen", "put", "GenTableInput"]
    ];
    for (const [path, method, schema] of writeSchemas) {
      expect(spec.body.paths[path][method].requestBody.content["application/json"].schema.$ref, `${method} ${path}`).toBe(`#/components/schemas/${schema}`);
    }
    expect(spec.body.components.schemas.UserInput.required).toContain("userName");
    expect(spec.body.components.schemas.RoleInput.required).toEqual(expect.arrayContaining(["roleName", "roleKey", "roleSort"]));
    expect(spec.body.components.schemas.GenTableInput.properties.columns.items.$ref).toBe("#/components/schemas/GenTableColumn");

    const userQueryNames = spec.body.paths["/system/user/list"].get.parameters.map((parameter: { name?: string; $ref?: string }) => parameter.name ?? parameter.$ref);
    expect(userQueryNames).toEqual(expect.arrayContaining(["#/components/parameters/PageNum", "userName", "phonenumber", "status", "deptId", "params[beginTime]", "params[endTime]"]));
    const importQuery = spec.body.paths["/tool/gen/importTable"].post.parameters;
    expect(importQuery).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "tables", in: "query", required: true }),
      expect.objectContaining({ name: "tplWebType", in: "query", required: true })
    ]));

    const userRows = spec.body.paths["/system/user/list"].get.responses["200"].content["application/json"].schema.allOf[1].properties.rows.items;
    expect(userRows.$ref).toBe("#/components/schemas/User");
    const generatorColumns = spec.body.paths["/tool/gen/column/{tableId}"].get.responses["200"].content["application/json"].schema.allOf[1].properties.rows.items;
    expect(generatorColumns.$ref).toBe("#/components/schemas/GenTableColumn");

    const ui = await http.get("/swagger-ui.html").expect(200);
    expect(ui.text).toContain("SwaggerUIBundle");
    expect((await http.get("/swagger-ui/index.html").expect(200)).text).toContain("SwaggerUIBundle");
    const script = await http.get("/swagger-ui/swagger-ui-bundle.js").expect(200);
    expect(script.text.length).toBeGreaterThan(100_000);
    expect((await http.get("/swagger-ui/missing.js")).status).toBe(404);
    expect((await http.post("/v3/api-docs")).body).toEqual({ code: 500, msg: "Request method 'POST' is not supported" });
  });

  it("provides the official authenticated sample CRUD contract", async () => {
    const auth = { Authorization: `Bearer ${token}` };
    const initial = await http.get("/test/user/list").set(auth);
    expect(initial.body.data).toHaveLength(2);
    expect(initial.body.data[0]).toMatchObject({ userId: 1, username: "admin", password: "admin123" });
    await http.post("/test/user/save").set(auth).type("form").send({ userId: 3, username: "sample", password: "sample123", mobile: "13000000000" });
    const list = await http.get("/test/user/list").set(auth);
    const sample = list.body.data.find((item: { username: string }) => item.username === "sample");
    expect(sample.userId).toBe(3);
    await http.put("/test/user/update").set(auth).send({ userId: sample.userId, username: "updated", password: "sample123", mobile: "" });
    expect((await http.get(`/test/user/${sample.userId}`).set(auth)).body.data.username).toBe("updated");
    expect((await http.delete(`/test/user/${sample.userId}`).set(auth)).body.code).toBe(200);
    expect((await http.get(`/test/user/${sample.userId}`).set(auth)).body).toEqual({ code: 500, msg: "用户不存在", data: null });
    expect((await http.post("/test/user/save").set(auth).type("form").send({ username: "missing" })).body).toEqual({ code: 500, msg: "用户ID不能为空", data: null });
    expect((await http.get("/test/user/not-a-number").set(auth)).body).toEqual({
      code: 500,
      msg: "请求参数类型不匹配，参数[userId]要求类型为：'java.lang.Integer'，但输入值为：'not-a-number'"
    });
    expect((await http.get("/test/user/2147483648").set(auth)).body.msg).toContain("java.lang.Integer");
    expect((await http.get("/test/user/list")).body).toEqual({ code: 401, msg: "用户未登录" });
  });
});

function normalizePath(path: string): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, "{$1}").replace(/\{\*([^}]+)\}/g, "{$1}");
}
