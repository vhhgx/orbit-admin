import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("database code generator", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let token: string;
  let genRoot: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeEach(async () => {
    genRoot = await mkdtemp(join(tmpdir(), "ruoyi-gen-"));
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false", GEN_ROOT: genRoot, GEN_ALLOW_OVERWRITE: "true" });
    http = request(createApp(deps).callback());
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
  });
  afterEach(async () => { await closeTestDependencies(deps); await rm(genRoot, { recursive: true, force: true }); });

  it("imports metadata, infers columns, previews files, and generates ZIP and disk output", async () => {
    const missing = await http.get("/tool/gen/999999").set(auth());
    expect(missing.body).toEqual({
      code: 500,
      msg: 'Cannot invoke "com.ruoyi.generator.domain.GenTable.getOptions()" because "genTable" is null'
    });
    const database = await http.get("/tool/gen/db/list?pageNum=1&pageSize=100").set(auth());
    const databasePost = database.body.rows.find((item: { tableName: string }) => item.tableName === "sys_post");
    expect(databasePost).toBeTruthy();
    expect(Object.keys(databasePost)).toHaveLength(34);
    expect(databasePost).toMatchObject({ crud: false, sub: false, tree: false, view: false, columns: null });
    expect((await http.post("/tool/gen/importTable?tables=sys_post&tplWebType=element-ui").set(auth())).body.code).toBe(200);
    const table = await deps.db("gen_table").where({ table_name: "sys_post" }).first();
    const tableId = Number(table.table_id);
    expect(table.class_name).toBe("SysPost");
    expect(await deps.db("gen_table_column").where({ table_id: tableId, column_name: "post_id", is_pk: "1" }).first()).toBeTruthy();

    const columnList = await http.get(`/tool/gen/column/${tableId}`).set(auth());
    expect(columnList.body).toMatchObject({ code: 0, msg: null, total: expect.any(Number) });
    expect(columnList.body.total).toBe(columnList.body.rows.length);
    expect(columnList.body.rows.find((column: { columnName: string }) => column.columnName === "post_id")).toMatchObject({
      columnName: "post_id", javaField: "postId", pk: true
    });

    expect((await http.get("/tool/gen/column/999999").set(auth())).body).toEqual({ code: 0, msg: null, rows: [], total: 0 });
    expect((await http.get("/tool/gen/column/not-a-number").set(auth())).body).toEqual({
      code: 500,
      msg: "请求参数类型不匹配，参数[tableId]要求类型为：'java.lang.Long'，但输入值为：'not-a-number'"
    });
    expect((await http.get(`/tool/gen/column/${tableId}`)).body.code).toBe(401);
    await deps.db("sys_role_menu").where({ role_id: 2 }).delete();
    const unprivilegedToken = (await http.post("/login").send({ username: "ry", password: "admin123" })).body.token;
    expect((await http.get(`/tool/gen/column/${tableId}`).set("Authorization", `Bearer ${unprivilegedToken}`)).body.code).toBe(403);

    const detail = (await http.get(`/tool/gen/${tableId}`).set(auth())).body.data;
    expect(Object.keys(detail.info)).toHaveLength(34);
    expect(detail.info).toMatchObject({ crud: true, sub: false, tree: false, view: false });
    expect(Object.keys(detail.rows[0])).toHaveLength(33);
    expect(detail.rows.find((column: { columnName: string }) => column.columnName === "post_id")).toMatchObject({
      pk: true, increment: true, required: false, insert: true, edit: false, list: false, query: false
    });

    const preview = await http.get(`/tool/gen/preview/${tableId}`).set(auth());
    const paths = Object.keys(preview.body.data);
    expect(paths).toEqual(expect.arrayContaining([
      "vm/koa/types.ts.vm",
      "vm/koa/schema.ts.vm",
      "vm/koa/repository.ts.vm",
      "vm/koa/service.ts.vm",
      "vm/koa/routes.ts.vm",
      "vm/koa/module.ts.vm",
      "vm/js/api.js.vm",
      "vm/vue/index.vue.vm"
    ]));
    expect(preview.body.data["vm/koa/types.ts.vm"]).toContain("export interface SysPost");
    expect(preview.body.data["vm/koa/repository.ts.vm"]).toContain("export class SysPostRepository");
    expect(preview.body.data["vm/koa/routes.ts.vm"]).toContain("export function createSysPostRouter");
    expect(preview.body.data["vm/koa/routes.ts.vm"]).toContain('router.delete("/:ids"');
    expect(paths.some((name) => name.startsWith("vm/java/") || name.startsWith("vm/xml/"))).toBe(false);

    const archive = await http.get("/tool/gen/download/sys_post").set(auth()).buffer(true).parse(binaryParser);
    expect(archive.headers["content-type"]).toContain("application/octet-stream");
    expect(archive.headers["access-control-allow-origin"]).toBe("*");
    expect(archive.headers["content-disposition"]).toBe('attachment; filename="ruoyi.zip"');
    expect(Number(archive.headers["content-length"])).toBe((archive.body as Buffer).length);
    const zip = await JSZip.loadAsync(archive.body as Buffer);
    expect(Object.keys(zip.files)).toEqual(expect.arrayContaining([
      "src/modules/system/post.types.ts",
      "src/modules/system/post.schema.ts",
      "src/modules/system/post.repository.ts",
      "src/modules/system/post.service.ts",
      "src/modules/system/post.routes.ts",
      "src/modules/system/post.module.ts",
      "vue/views/system/post/index.vue",
      "postMenu.sql"
    ]));
    expect(Object.keys(zip.files).some((name) => name.endsWith(".java") || name.endsWith(".xml"))).toBe(false);

    expect((await http.get("/tool/gen/genCode/sys_post").set(auth())).body.code).toBe(200);
    const generated = await readFile(join(genRoot, "src/modules/system/post.service.ts"), "utf8");
    expect(generated).toContain("export class SysPostService");
  });

  it("synchronizes schema changes and restricts online CREATE TABLE SQL", async () => {
    await http.post("/tool/gen/importTable?tables=sys_post&tplWebType=element-ui").set(auth());
    await deps.db.schema.table("sys_post", (table) => table.string("post_category", 30));
    expect((await http.get("/tool/gen/synchDb/sys_post").set(auth())).body.code).toBe(200);
    const gen = await deps.db("gen_table").where({ table_name: "sys_post" }).first();
    expect(await deps.db("gen_table_column").where({ table_id: gen.table_id, column_name: "post_category" }).first()).toBeTruthy();

    const unsafe = await http.post("/tool/gen/createTable").set(auth()).query({ sql: "DROP TABLE sys_user", tplWebType: "element-ui" });
    expect(unsafe.body.msg).toBe("创建表结构异常");
    const safe = await http.post("/tool/gen/createTable").set(auth()).query({ sql: "CREATE TABLE demo_sample (sample_id INTEGER PRIMARY KEY, sample_name VARCHAR(50))", tplWebType: "element-ui" });
    expect(safe.body.code).toBe(200);
    expect(await deps.db.schema.hasTable("demo_sample")).toBe(true);
    expect(await deps.db("gen_table").where({ table_name: "demo_sample", tpl_web_type: "element-ui" }).first()).toBeTruthy();

    expect((await http.delete(`/tool/gen/${gen.table_id}`).set(auth())).body.code).toBe(200);
    expect(await deps.db("gen_table_column").where({ table_id: gen.table_id }).first()).toBeUndefined();
  });

  it("validates and renders tree and master-detail template categories", async () => {
    await http.post("/tool/gen/importTable?tables=sys_dept,sys_user&tplWebType=element-ui").set(auth());
    const main = await deps.db("gen_table").where({ table_name: "sys_dept" }).first();
    const tableId = Number(main.table_id);
    const detail = await http.get(`/tool/gen/${tableId}`).set(auth());
    const base = detail.body.data.info as Record<string, unknown>;
    const columns = detail.body.data.rows as Array<Record<string, unknown>>;

    const invalidTree = await http.put("/tool/gen").set(auth()).send({
      ...base, columns, tplCategory: "tree", params: { treeCode: "dept_id", treeParentCode: "parent_id" }
    });
    expect(invalidTree.body.msg).toContain("树名称字段不能为空");

    const tree = await http.put("/tool/gen").set(auth()).send({
      ...base, columns, tplCategory: "tree",
      params: { treeCode: "dept_id", treeParentCode: "parent_id", treeName: "dept_name", parentMenuId: 3 }
    });
    expect(tree.body.code).toBe(200);
    const hydrated = await http.get(`/tool/gen/${tableId}`).set(auth());
    expect(hydrated.body.data.info).toMatchObject({ treeCode: "dept_id", treeParentCode: "parent_id", treeName: "dept_name" });
    const treePreview = await http.get(`/tool/gen/preview/${tableId}`).set(auth());
    const treeSource = Object.values(treePreview.body.data).join("\n");
    expect(treeSource).toContain('row-key="deptId"');
    expect(treeSource).toContain('handleTree(response.data, "deptId", "parentId")');

    const invalidSub = await http.put("/tool/gen").set(auth()).send({
      ...base, columns, tplCategory: "sub", subTableName: "sys_user", subTableFkName: "missing_fk", params: {}
    });
    expect(invalidSub.body.msg).toContain("子表关联的外键不存在");

    const sub = await http.put("/tool/gen").set(auth()).send({
      ...base, columns, tplCategory: "sub", subTableName: "sys_user", subTableFkName: "dept_id", params: {}
    });
    expect(sub.body.code).toBe(200);
    const subPreview = await http.get(`/tool/gen/preview/${tableId}`).set(auth());
    expect(Object.keys(subPreview.body.data)).toContain("vm/koa/repository.ts.vm");
    const subSource = Object.values(subPreview.body.data).join("\n");
    expect(subSource).toContain("sysUserList?: SysUser[]");
    expect(subSource).toContain('const SUB_TABLE = "sys_user"');
    expect(subSource).toContain("this.db.transaction");
    expect(subSource).toContain("<el-divider content-position=\"center\">用户信息信息</el-divider>");
  });

  it("renders the official Element Plus TypeScript and detail-view template set", async () => {
    await http.post("/tool/gen/importTable?tables=sys_config,sys_dict_type&tplWebType=element-plus-typescript").set(auth());
    const table = await deps.db("gen_table").where({ table_name: "sys_config" }).first();
    const detail = (await http.get(`/tool/gen/${table.table_id}`).set(auth())).body.data;
    const updated = await http.put("/tool/gen").set(auth()).send({
      ...detail.info,
      columns: detail.rows,
      tplWebType: "element-plus-typescript",
      params: { genView: true, parentMenuId: 3 }
    });
    expect(updated.body.code).toBe(200);

    const preview = (await http.get(`/tool/gen/preview/${table.table_id}`).set(auth())).body.data as Record<string, string>;
    expect(Object.keys(preview)).toEqual(expect.arrayContaining([
      "vm/ts/api.ts.vm", "vm/ts/type.ts.vm", "vm/ts/index.ts.vm",
      "vm/vue/v3ts/index.vue.vm", "vm/vue/v3ts/view.vue.vm"
    ]));
    expect(preview["vm/ts/type.ts.vm"]).toContain("export interface SysConfig extends BaseEntity");
    expect(preview["vm/vue/v3ts/index.vue.vm"]).toContain("<script setup lang=\"ts\" name=\"Config\">");
    for (const [name, source] of Object.entries(preview)) {
      if (name.startsWith("vm/")) expect(source).not.toMatch(/#(?:if|foreach|set|end|else|elseif|break)\b/);
    }

    const archive = await http.get("/tool/gen/batchGenCode?tables=sys_config,sys_dict_type").set(auth()).buffer(true).parse(binaryParser);
    const zip = await JSZip.loadAsync(archive.body as Buffer);
    const index = await zip.file("vue/types/api/index-bak.ts")!.async("string");
    expect(index).toContain('export * from "./system/config";');
    expect(index).toContain('export * from "./system/dictType";');
  });
});

function binaryParser(response: import("superagent").Response, callback: (error: Error | null, body?: Buffer) => void): void {
  const chunks: Buffer[] = [];
  response.on("data", (chunk: Buffer) => chunks.push(chunk));
  response.on("end", () => callback(null, Buffer.concat(chunks)));
  response.on("error", callback);
}
