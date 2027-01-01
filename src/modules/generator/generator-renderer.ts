import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderNative } from "./native.js";
import { Compile, parse } from "velocityjs";

interface GeneratorTable {
  table: Record<string, unknown>;
  columns: Array<Record<string, unknown>>;
}

export interface GeneratorArtifacts {
  preview: Record<string, string>;
  files: Record<string, string>;
  backendFiles: Record<string, string>;
}

const templateCache = new Map<string, string>();
const baseEntityFields = new Set(["createby", "createtime", "updateby", "updatetime", "remark"]);
const treeEntityFields = new Set(["parentname", "parentid", "ordernum", "ancestors"]);

export function renderGeneratorArtifacts(
  rawTable: Record<string, unknown>,
  rawColumns: Array<Record<string, unknown>>,
  rawSub?: GeneratorTable,
  _renderDate = new Date()
): GeneratorArtifacts {
  if (rawTable.tplWebType === "web") return renderNative(rawTable, rawColumns);
  const columns = rawColumns.map(columnContext);
  const subTable = rawSub ? tableContext(rawSub.table, rawSub.columns.map(columnContext)) : undefined;
  const table = tableContext(rawTable, columns, subTable);
  const context = velocityContext(table, columns, subTable);
  const preview: Record<string, string> = {};
  const files: Record<string, string> = {};
  const backendFiles: Record<string, string> = {};

  for (const template of templateList(table)) {
    const content = renderTemplate(template, context);
    const fileName = outputFileName(template, table);
    preview[template] = content;
    files[fileName] = content;
    if (isBackendTemplate(template)) backendFiles[fileName] = content;
  }
  return { preview, files, backendFiles };
}

function velocityContext(
  table: Record<string, unknown>,
  columns: Array<Record<string, unknown>>,
  subTable: Record<string, unknown> | undefined
): Record<string, unknown> {
  const className = String(table.className);
  const businessName = String(table.businessName);
  const moduleName = String(table.moduleName);
  const options = table.optionsObject as Record<string, unknown>;
  const dicts = dictTypes(columns, subTable?.columns as Array<Record<string, unknown>> | undefined);
  const context: Record<string, unknown> = {
    tplCategory: table.tplCategory,
    tableName: table.tableName,
    functionName: String(table.functionName || "【请填写功能名称】"),
    ClassName: className,
    className: uncapitalize(className),
    moduleName,
    BusinessName: capitalize(businessName),
    businessName,
    colSpan: Number(table.formColNum) === 2 ? "12" : Number(table.formColNum) === 3 ? "8" : "24",
    pkColumn: table.pkColumn,
    permissionPrefix: `${moduleName}:${businessName}`,
    columns,
    table,
    dicts: dicts.map((value) => `'${value}'`).join(", "),
    genView: booleanValue(options.genView),
    parentMenuId: options.parentMenuId === undefined || options.parentMenuId === "" ? "3" : String(options.parentMenuId)
  };
  if (String(table.tplCategory) === "tree") {
    const treeCodeName = String(options.treeCode ?? "");
    const treeParentName = String(options.treeParentCode ?? "");
    const treeNameName = String(options.treeName ?? "");
    context.treeCode = toCamel(treeCodeName);
    context.treeParentCode = toCamel(treeParentName);
    context.treeName = toCamel(treeNameName);
    context.expandColumn = expandColumn(columns, treeNameName);
    if (Object.hasOwn(options, "treeParentCode")) context.tree_parent_code = treeParentName;
    if (Object.hasOwn(options, "treeName")) context.tree_name = treeNameName;
  }
  if (String(table.tplCategory) === "sub" && subTable) {
    const subClassName = String(subTable.className);
    const fkClassName = capitalize(toCamel(String(table.subTableFkName)));
    Object.assign(context, {
      subTable,
      subTableName: table.subTableName,
      subTableFkName: table.subTableFkName,
      subTableFkClassName: fkClassName,
      subTableFkclassName: uncapitalize(fkClassName),
      subClassName,
      subclassName: uncapitalize(subClassName)
    });
  }
  return context;
}

function tableContext(
  raw: Record<string, unknown>,
  columns: Array<Record<string, unknown>>,
  subTable?: Record<string, unknown>
): Record<string, unknown> {
  const category = String(raw.tplCategory ?? "crud");
  const options = parseOptions(raw.options);
  const pkColumn = columns.find((column) => column.pk) ?? columns[0] ?? {};
  return {
    ...raw,
    columns,
    pkColumn,
    subTable,
    optionsObject: options,
    softDelete: columns.some((column) => column.columnName === "del_flag"),
    hasQueryColumns: columns.some((column) => column.query),
    crud: category === "crud",
    tree: category === "tree",
    sub: category === "sub",
    isSuperColumn: (field: string) => isTableSuperColumn(category, field)
  };
}

function columnContext(raw: Record<string, unknown>): Record<string, unknown> {
  const javaField = String(raw.javaField ?? "");
  const javaType = String(raw.javaType ?? "String");
  return {
    ...raw,
    tsType: typescriptType(javaType),
    zodSchema: zodSchema(javaType),
    pk: raw.isPk === "1",
    increment: raw.isIncrement === "1",
    required: raw.isRequired === "1",
    insert: raw.isInsert === "1",
    edit: raw.isEdit === "1",
    list: raw.isList === "1",
    query: raw.isQuery === "1",
    audit: ["createby", "createtime", "updateby", "updatetime"].includes(javaField.toLowerCase()),
    superColumn: isColumnSuperColumn(javaField),
    usableColumn: ["parentid", "ordernum", "remark"].includes(javaField.toLowerCase())
  };
}

function templateList(table: Record<string, unknown>): string[] {
  const webType = String(table.tplWebType ?? "element-ui");
  const category = String(table.tplCategory ?? "crud");
  const options = table.optionsObject as Record<string, unknown>;
  const webRoot = webType === "element-plus" ? "vm/vue/v3" : webType === "element-plus-typescript" ? "vm/vue/v3ts" : "vm/vue";
  const api = webType === "element-plus-typescript" ? "vm/ts/api.ts.vm" : "vm/js/api.js.vm";
  const templates = [
    "vm/koa/types.ts.vm", "vm/koa/schema.ts.vm", "vm/koa/repository.ts.vm",
    "vm/koa/service.ts.vm", "vm/koa/routes.ts.vm", "vm/koa/module.ts.vm",
    "vm/sql/sql.vm", api
  ];
  if (webType === "element-plus-typescript") templates.push("vm/ts/type.ts.vm", "vm/ts/index.ts.vm");
  templates.push(category === "tree" ? `${webRoot}/index-tree.vue.vm` : `${webRoot}/index.vue.vm`);
  if (booleanValue(options.genView)) templates.push(`${webRoot}/view.vue.vm`);
  return templates;
}

function outputFileName(template: string, table: Record<string, unknown>): string {
  const moduleName = String(table.moduleName);
  const businessName = String(table.businessName);
  if (template.startsWith("vm/koa/")) {
    const kind = template.slice("vm/koa/".length, -".ts.vm".length);
    return `src/modules/${moduleName}/${businessName}.${kind}.ts`;
  }
  if (template.endsWith("sql.vm")) return `${businessName}Menu.sql`;
  if (template.endsWith("api.js.vm")) return `vue/api/${moduleName}/${businessName}.js`;
  if (template.endsWith("api.ts.vm")) return `vue/api/${moduleName}/${businessName}.ts`;
  if (template.endsWith("type.ts.vm")) return `vue/types/api/${moduleName}/${businessName}.ts`;
  if (template.endsWith("index.ts.vm")) return "vue/types/api/index-bak.ts";
  if (template.endsWith("view.vue.vm")) return `vue/views/${moduleName}/${businessName}/view.vue`;
  return `vue/views/${moduleName}/${businessName}/index.vue`;
}

function templateSource(template: string): string {
  const cached = templateCache.get(template);
  if (cached !== undefined) return cached;
  const source = readFileSync(resolve(process.cwd(), "generator-templates", template), "utf8")
    .replaceAll("this.$nextTick(", "this.#[[$nextTick]]#(");
  templateCache.set(template, source);
  return source;
}

function renderTemplate(template: string, context: Record<string, unknown>): string {
  const source = templateSource(template);
  const usesCrlf = source.includes("\r\n");
  const newlineMarker = "__RUOYI_VELOCITY_NEWLINE__";
  const normalized = source.replaceAll("\r\n", "\n").split("\n").map((line) => {
    const trimmed = line.trimStart();
    if (/^#(?:if|foreach|set|else|elseif|end|break)\b/.test(trimmed)) return trimmed;
    const hasInlineDirective = /#(?:if|foreach|set|else|elseif|end|break)\b/.test(line);
    return hasInlineDirective ? `${line}#[[${newlineMarker}]]#` : line;
  }).join("\n");
  const rendered = new Compile(parse(normalized, {}, true), { customMethodHandlers }).render(context).replaceAll(newlineMarker, "");
  return usesCrlf ? rendered.replaceAll("\n", "\r\n") : rendered;
}

function isBackendTemplate(template: string): boolean {
  return template.startsWith("vm/koa/");
}

const customMethodHandlers = [
  {
    uid: "velocity-string-length",
    match: ({ property, context }: { property: string; context: unknown }) => property === "length" && typeof context === "string",
    resolve: ({ context }: { context: unknown }) => String(context).length
  },
  {
    uid: "velocity-string-matches",
    match: ({ property, context }: { property: string; context: unknown }) => property === "matches" && typeof context === "string",
    resolve: ({ context, params }: { context: unknown; params: unknown[] }) => new RegExp(`^(?:${String(params[0])})$`).test(String(context))
  },
  {
    uid: "velocity-string-replace",
    match: ({ property, context }: { property: string; context: unknown }) => property === "replace" && typeof context === "string",
    resolve: ({ context, params }: { context: unknown; params: unknown[] }) => String(context).split(String(params[0])).join(String(params[1]))
  }
];

function dictTypes(columns: Array<Record<string, unknown>>, subColumns: Array<Record<string, unknown>> = []): string[] {
  const values = new Set<string>();
  for (const column of [...columns, ...subColumns]) {
    if (!column.superColumn && column.dictType && ["select", "radio", "checkbox"].includes(String(column.htmlType))) values.add(String(column.dictType));
  }
  return stableSetOrder([...values]);
}

function isColumnSuperColumn(field: string): boolean {
  const value = field.toLowerCase();
  return baseEntityFields.has(value) || treeEntityFields.has(value);
}

function isTableSuperColumn(category: string, field: string): boolean {
  const value = field.toLowerCase();
  return baseEntityFields.has(value) || (category === "tree" && treeEntityFields.has(value));
}

function expandColumn(columns: Array<Record<string, unknown>>, treeName: string): number {
  let count = 0;
  for (const column of columns) {
    if (!column.list) continue;
    count += 1;
    if (column.columnName === treeName) break;
  }
  return count;
}

function parseOptions(value: unknown): Record<string, unknown> {
  if (typeof value !== "string" || !value) return {};
  try {
    const result: unknown = JSON.parse(value);
    return result && typeof result === "object" && !Array.isArray(result) ? result as Record<string, unknown> : {};
  } catch { return {}; }
}

function booleanValue(value: unknown): boolean { return value === true || value === "true" || value === 1 || value === "1"; }
function typescriptType(value: string): string {
  if (["Long", "Integer", "Double", "Float"].includes(value)) return "number";
  if (value === "BigDecimal") return "string";
  if (value === "Boolean") return "boolean";
  if (value === "Date") return "Date | string";
  return "string";
}
function zodSchema(value: string): string {
  if (["Long", "Integer"].includes(value)) return "z.coerce.number().int()";
  if (["Double", "Float"].includes(value)) return "z.coerce.number()";
  if (value === "BigDecimal") return "z.union([z.string(), z.number()]).transform(String)";
  if (value === "Boolean") return "z.union([z.boolean(), z.literal('0'), z.literal('1')]).transform((value) => value === true || value === '1')";
  if (value === "Date") return "z.coerce.date()";
  return "z.string()";
}
function stableSetOrder(values: string[]): string[] {
  let capacity = 16;
  while (values.length > capacity * 0.75) capacity *= 2;
  return values.map((value, index) => ({ value, index, bucket: stableHash(value) & (capacity - 1) }))
    .sort((left, right) => left.bucket - right.bucket || left.index - right.index).map((item) => item.value);
}

function stableHash(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(31, hash) + value.charCodeAt(index) | 0;
  return (hash ^ (hash >>> 16)) >>> 0;
}

function toCamel(value: string): string { return value.split("_").map((item, index) => index === 0 ? item : capitalize(item)).join(""); }
function capitalize(value: string): string { return value ? value[0]!.toUpperCase() + value.slice(1) : value; }
function uncapitalize(value: string): string { return value ? value[0]!.toLowerCase() + value.slice(1) : value; }
