import type { GeneratorArtifacts } from "./generator-renderer.js";
import { parseDefinition, type Definition } from "../atelier/definition.js";
import { ValidationError } from "../../shared/errors.js";

type Column = Record<string, unknown>;
const yes = (v: unknown) => v === true || String(v) === "1";
const flag = (row: Column, key: string) => yes(row[key]);

function kind(column: Column): Definition["fields"][number]["kind"] {
  const type = String(column.columnType).toLowerCase().split(/[\s(]/)[0]!;
  if (type.endsWith("int") || ["integer", "boolean"].includes(type)) return "integer";
  if (["decimal", "float", "double", "numeric", "real"].includes(type)) return "number";
  if (type === "date") return "date";
  if (["datetime", "timestamp"].includes(type)) return "datetime";
  if (/^(?:var)?char$|text$|^string$/.test(type)) return "text";
  throw new ValidationError("暂不支持字段 " + column.columnName + " 的类型 " + type);
}

export function renderNative(table: Column, columns: Column[]): GeneratorArtifacts {
  const primary = columns.filter(c => flag(c, "isPk"));
  const pk = primary[0];
  if (table.tplCategory !== "crud") throw new ValidationError("揽星模板只支持单表 CRUD");
  if (!pk || primary.length !== 1 || !flag(pk, "isIncrement") || kind(pk) !== "integer") {
    throw new ValidationError("揽星单表模板要求一个自增整数主键");
  }
  const id = String(table.businessName).replaceAll("_", "").toLowerCase();
  const fields = columns.filter(c => !flag(c, "isPk") && !["dept_id", "create_by_user_id", "rh_revision"].includes(String(c.columnName)));
  return renderDefinition(parseDefinition({
    format: 1, id, title: table.functionName || table.tableName, version: "1.0.0", table: table.tableName,
    pk: pk.columnName, key: pk.javaField,
    fields: fields.map(c => {
      const length = /\((\d+)\)/.exec(String(c.columnType))?.[1];
      return {
        column: c.columnName, key: c.javaField, label: c.columnComment || c.columnName, kind: kind(c),
        length: Math.min(12000, Number(length || (/text/i.test(String(c.columnType)) ? 4000 : 255))),
        required: flag(c, "isRequired"), insert: flag(c, "isInsert"), edit: flag(c, "isEdit"), list: flag(c, "isList"),
        query: flag(c, "isQuery") ? c.queryType || "EQ" : "", dict: c.dictType || "", multiline: c.htmlType === "textarea"
      };
    })
  }));
}

// Regenerate from the validated JSON manifest. Never execute code from a downloaded archive.
export function renderDefinition(input: unknown): GeneratorArtifacts {
  const def = parseDefinition(input);
  const { id, title, key, fields } = def;
  const server = "src/extensions/" + id;
  const client = "web/src/extensions/" + id;
  const base = "/business/" + id;
  const manifest = JSON.stringify(def, null, 2);
  const field = (f: Definition["fields"][number]) => ({
    key: f.key, label: f.label, type: f.dict ? "select" : f.multiline ? "textarea" :
      ["number", "integer"].includes(f.kind) ? "number" : f.kind === "text" ? "text" : f.kind,
    required: f.required, dict: f.dict, createOnly: !f.edit, editOnly: !f.insert
  });
  const resource = {
    key: id, title, idKey: key, endpoint: base, permission: "business:" + id, exportable: true,
    eyebrow: "业务应用", description: "数据按角色和所属部门授权，详情、编辑和导出分别校验。",
    columns: [{ key, label: "编号" }, ...fields.filter(f => f.list).map(f => ({ key: f.key, label: f.label, dict: f.dict }))],
    fields: fields.filter(f => f.edit || f.insert).map(field), filters: fields.filter(f => f.query).map(field)
  };
  const files = {
    [server + "/module.json"]: manifest + "\n",
    [server + "/definition.generated.ts"]: "export const definition = " + manifest + " as const;\n",
    [server + "/index.ts"]: `// 本文件保留手写业务规则。数据结构更新由 definition.generated.ts 管理。
import { defineGeneratedModule } from "../../modules/atelier/generated.js";
import { definition } from "./definition.generated.js";

export default defineGeneratedModule(definition);
`,
    [client + "/resource.generated.ts"]: "import type { ResourceConfig } from '@/config/resources'\n\nexport const resource: ResourceConfig = " + JSON.stringify(resource, null, 2) + "\n",
    [client + "/index.vue"]: `<script setup lang="ts">
import ResourceView from '@/views/resources/ResourceView.vue'
import { resource } from './resource.generated'
</script>

<template>
  <ResourceView :resource="resource.key" :definition="resource" />
</template>
`,
    ["test/" + id + ".generated.test.ts"]: `import { expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";

it("installs and gates ${id}", async () => {
  const deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
  try {
    const api = request(createApp(deps).callback());
    const { body } = await api.post("/login").send({ username: "admin", password: "admin123" });
    const auth = { Authorization: "Bearer " + body.token };
    expect((await api.put("/atelier/modules/${id}").set(auth).send({ enabled: true })).body.code).toBe(200);
    expect((await api.get("${base}/list").set(auth)).body.code).toBe(200);
    expect((await api.get("${base}/list")).body.code).toBe(401);
  } finally { await closeTestDependencies(deps); }
});
`,
    ["docs/extensions/" + id + ".md"]: `# ${id}

在项目根目录执行 npm run module -- 下载包.zip 预检，再加 --apply 安装。运行 npm run typecheck、npm run build、npm --prefix web run build 和 npx vitest run test/${id}.generated.test.ts。重启服务，在交付中心的业务模块中启用，按需给角色分配业务目录、页面和操作。

生成区只在显式 --regenerate 时更新。手工规则写在前后端的 index 文件中。表结构变化先自行迁移，已有数据如缺少归属，仅全部数据角色可见。权限前缀 business:${id}，服务和页面路径 ${base}。
`
  };
  return { files, preview: files, backendFiles: {} };
}
