import { createHash } from "node:crypto";
import { dirname, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ESLint } from "eslint";
import ts from "typescript";
import { renderGeneratorArtifacts } from "../src/modules/generator/generator-renderer.js";

const officialFrontendHashes: Record<string, string> = {
  "vm/js/api.js.vm": "b52f0a2eeba254085f87a01a46247a923a146681faef9982196e9e809bbafee1",
  "vm/sql/sql.vm": "cc20f26e9e5738ec2e0ff0a985a54d7457296db0c1e17be30794231af824ab67",
  "vm/vue/index.vue.vm": "e9b121d4c6f4fe3246adcd9e699add3fe46cbeb05f42f99bf3569f98d882d9da"
};

const advancedFrontendHashes: Record<string, string> = {
  "crud-v3/vm/vue/v3/index.vue.vm": "bd66b1fc0fd0dd6cb91c91037cfae2db8d57ff4ba59f719c1176dd4429bc3656",
  "crud-v3/vm/vue/v3/view.vue.vm": "b7dc60a0bc0dfb298653be721471dc95d945a857d45bee099c08f080ae5bc2bb",
  "sub-v3ts/vm/ts/api.ts.vm": "2d551ee6e80628ab05c3fff3990ca745d2b31d1e47d8b7249e427f06a9c7ae5e",
  "sub-v3ts/vm/ts/index.ts.vm": "36afbdafb37b348d4eea3a52160d8604799bdf34f0a0b129778006cd6324ad26",
  "sub-v3ts/vm/ts/type.ts.vm": "e7435f2836c7f14183eacb8283359271b9135672cc92a4463f1dfd4828fb5c25",
  "sub-v3ts/vm/vue/v3ts/index.vue.vm": "17fcf90573c9a0d0971a50cb73ad00f32b4879cda580abb33d33e1e1e231e8d4",
  "sub-v3ts/vm/vue/v3ts/view.vue.vm": "d714a6bb61285a8d98c40284562b2357019d0710269136aa000163d7ba696cbe",
  "tree-v2/vm/vue/index-tree.vue.vm": "137195cf6eb11d0caf7897111abce6824f987a5524f6b81f5adeef4549a5e5a1",
  "tree-v2/vm/vue/view.vue.vm": "e713acc8517d064d6802b046b141878b00deb631f662c2f72fbb1685a3dff905",
  "tree-v3/vm/vue/v3/index-tree.vue.vm": "34f981480f214d789e7c04405f3559137cdcd2e05018deeacb41d94fc942bada",
  "tree-v3ts/vm/vue/v3ts/index-tree.vue.vm": "5a7170b1ef8110282c438294995e5d5f399857b19153f2ae087773c3d5b7d484"
};

describe("Node.js code generator", () => {
  it("generates a complete strict-TypeScript backend without Java artifacts", async () => {
    const artifacts = renderGeneratorArtifacts(customerTable(), customerColumns());
    const backendPaths = Object.keys(artifacts.backendFiles);
    expect(backendPaths).toEqual([
      "src/modules/business/customer.types.ts",
      "src/modules/business/customer.schema.ts",
      "src/modules/business/customer.repository.ts",
      "src/modules/business/customer.service.ts",
      "src/modules/business/customer.routes.ts",
      "src/modules/business/customer.module.ts"
    ]);
    expect(Object.keys(artifacts.files).some((name) => /\.(?:java|xml)$/.test(name) || name.includes("main/java"))).toBe(false);

    const repository = artifacts.backendFiles["src/modules/business/customer.repository.ts"]!;
    const routes = artifacts.backendFiles["src/modules/business/customer.routes.ts"]!;
    const service = artifacts.backendFiles["src/modules/business/customer.service.ts"]!;
    expect(repository).toContain("export class CustomerRepository");
    expect(repository).toContain("orderColumns");
    expect(repository).toContain("softDeleteRow(actor)");
    expect(routes).toContain("export function createCustomerRouter");
    expect(routes).toContain('hasPermission("business:customer:list")');
    expect(service).toContain("new ExcelJS.Workbook()");
    expect(typeScriptErrors(artifacts.backendFiles)).toEqual([]);
    expect(await lintErrors(artifacts.backendFiles)).toEqual([]);
  }, 15_000);

  it("keeps the official Vue and menu SQL outputs byte-compatible", () => {
    const preview = renderGeneratorArtifacts({
      tableName: "sys_post", functionName: "岗位", className: "Post", moduleName: "system", businessName: "post",
      packageName: "com.ruoyi.system", functionAuthor: "ruoyi", tplCategory: "crud", tplWebType: "element-ui",
      formColNum: 1, options: "{}"
    }, [
      column("post_id", "岗位编号", "Long", "postId", true),
      column("post_name", "岗位名称", "String", "postName"),
      column("status", "状态（0正常 1停用）", "String", "status")
    ], undefined, new Date(2026, 6, 22)).preview;
    const actual = Object.fromEntries(Object.keys(officialFrontendHashes).map((name) => [name, hash(preview[name] ?? "")]));
    expect(actual).toEqual(officialFrontendHashes);
  });

  it("generates transactional master-detail and tree backends", async () => {
    const date = new Date(2026, 6, 22);
    const itemColumns = [
      advancedColumn("item_id", "明细编号", "Long", "itemId", true),
      advancedColumn("order_id", "订单编号", "Long", "orderId"),
      advancedColumn("amount", "金额", "BigDecimal", "amount")
    ];
    const orderColumns = [
      advancedColumn("order_id", "订单编号", "Long", "orderId", true),
      advancedColumn("order_name", "订单名称", "String", "orderName")
    ];
    const order = {
      tableName: "biz_order", functionName: "订单", className: "Order", moduleName: "business", businessName: "order",
      packageName: "com.ruoyi.system", functionAuthor: "ruoyi", tplCategory: "sub", tplWebType: "element-plus-typescript",
      formColNum: 1, subTableName: "biz_order_item", subTableFkName: "order_id", options: JSON.stringify({ genView: true })
    };
    const item = {
      table: {
        tableName: "biz_order_item", functionName: "订单明细", className: "OrderItem", moduleName: "business", businessName: "orderItem",
        packageName: "com.ruoyi.system", functionAuthor: "ruoyi", tplCategory: "crud", tplWebType: "element-plus-typescript", formColNum: 1, options: "{}"
      },
      columns: itemColumns
    };
    const subArtifacts = renderGeneratorArtifacts(order, orderColumns, item, date);
    const subRepository = subArtifacts.backendFiles["src/modules/business/order.repository.ts"]!;
    expect(subRepository).toContain("this.db.transaction");
    expect(subRepository).toContain('const SUB_TABLE = "biz_order_item"');
    expect(subRepository).toContain("orderItemList");
    expect(typeScriptErrors(subArtifacts.backendFiles)).toEqual([]);
    expect(await lintErrors(subArtifacts.backendFiles)).toEqual([]);

    const treeOptions = { treeCode: "dept_id", treeParentCode: "parent_id", treeName: "dept_name" };
    const treeArtifacts = renderGeneratorArtifacts(advancedTable("tree", "element-ui", treeOptions), [
      advancedColumn("dept_id", "部门编号", "Long", "deptId", true),
      advancedColumn("parent_id", "父部门", "Long", "parentId"),
      advancedColumn("dept_name", "部门名称", "String", "deptName")
    ], undefined, date);
    expect(treeArtifacts.backendFiles["src/modules/system/dept.routes.ts"]).toContain("ctx.body = success(result.rows)");
    expect(typeScriptErrors(treeArtifacts.backendFiles)).toEqual([]);
    expect(await lintErrors(treeArtifacts.backendFiles)).toEqual([]);
  }, 15_000);

  it("keeps every supported Vue template variant byte-compatible", () => {
    const date = new Date(2026, 6, 22);
    const deptColumns = [
      advancedColumn("dept_id", "部门编号", "Long", "deptId", true),
      advancedColumn("parent_id", "父部门", "Long", "parentId"),
      advancedColumn("dept_name", "部门名称", "String", "deptName"),
      advancedColumn("status", "状态（0正常 1停用）", "String", "status", false, "select", "sys_normal_disable")
    ];
    const treeOptions = { treeCode: "dept_id", treeParentCode: "parent_id", treeName: "dept_name" };
    const cases: Array<[string, Record<string, string>]> = [
      ["tree-v2", renderGeneratorArtifacts(advancedTable("tree", "element-ui", { ...treeOptions, genView: true }), deptColumns, undefined, date).preview],
      ["crud-v3", renderGeneratorArtifacts(advancedTable("crud", "element-plus", { genView: true }), deptColumns, undefined, date).preview],
      ["tree-v3", renderGeneratorArtifacts(advancedTable("tree", "element-plus", treeOptions), deptColumns, undefined, date).preview],
      ["tree-v3ts", renderGeneratorArtifacts(advancedTable("tree", "element-plus-typescript", treeOptions), deptColumns, undefined, date).preview]
    ];
    const itemColumns = [
      advancedColumn("item_id", "明细编号", "Long", "itemId", true),
      advancedColumn("order_id", "订单编号", "Long", "orderId"),
      advancedColumn("amount", "金额", "BigDecimal", "amount")
    ];
    const orderColumns = [advancedColumn("order_id", "订单编号", "Long", "orderId", true), advancedColumn("order_name", "订单名称", "String", "orderName")];
    const order = {
      tableName: "biz_order", functionName: "订单", className: "Order", moduleName: "system", businessName: "order",
      packageName: "com.ruoyi.system", functionAuthor: "ruoyi", tplCategory: "sub", tplWebType: "element-plus-typescript",
      formColNum: 1, subTableName: "biz_order_item", subTableFkName: "order_id", options: JSON.stringify({ genView: true })
    };
    const item = {
      table: {
        tableName: "biz_order_item", functionName: "订单明细", className: "OrderItem", moduleName: "system", businessName: "orderItem",
        packageName: "com.ruoyi.system", functionAuthor: "ruoyi", tplCategory: "crud", tplWebType: "element-plus-typescript", formColNum: 1, options: "{}"
      },
      columns: itemColumns
    };
    cases.push(["sub-v3ts", renderGeneratorArtifacts(order, orderColumns, item, date).preview]);
    const actual: Record<string, string> = {};
    for (const [scenario, preview] of cases) {
      for (const key of Object.keys(preview)) {
        const fixture = `${scenario}/${key}`;
        if (fixture in advancedFrontendHashes) actual[fixture] = hash(preview[key] ?? "");
      }
    }
    expect(actual).toEqual(advancedFrontendHashes);
  });
});

function customerTable(): Record<string, unknown> {
  return {
    tableName: "biz_customer", functionName: "客户", className: "Customer", moduleName: "business", businessName: "customer",
    packageName: "com.ruoyi.business", functionAuthor: "ruoyi", tplCategory: "crud", tplWebType: "element-plus-typescript",
    formColNum: 1, options: "{}"
  };
}

function customerColumns(): Array<Record<string, unknown>> {
  return [
    advancedColumn("customer_id", "客户编号", "Long", "customerId", true),
    advancedColumn("customer_name", "客户名称", "String", "customerName"),
    advancedColumn("status", "状态", "String", "status"),
    advancedColumn("create_by", "创建者", "String", "createBy"),
    advancedColumn("create_time", "创建时间", "Date", "createTime"),
    advancedColumn("update_by", "更新者", "String", "updateBy"),
    advancedColumn("update_time", "更新时间", "Date", "updateTime"),
    advancedColumn("del_flag", "删除标志", "String", "delFlag")
  ];
}

function typeScriptErrors(files: Record<string, string>): string[] {
  const virtualRoot = resolve(".generator-typecheck");
  const virtualFiles = new Map(Object.entries(files).filter(([name]) => name.endsWith(".ts")).map(([name, source]) => [resolve(virtualRoot, name), source]));
  const options: ts.CompilerOptions = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    strict: true,
    noUncheckedIndexedAccess: true,
    exactOptionalPropertyTypes: true,
    esModuleInterop: true,
    skipLibCheck: true,
    noEmit: true
  };
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile.bind(host);
  const virtualSource = (name: string): string | undefined => virtualFiles.get(name)
    ?? (name.endsWith(".js") ? virtualFiles.get(`${name.slice(0, -3)}.ts`) : undefined);
  host.fileExists = (name) => virtualSource(name) !== undefined || ts.sys.fileExists(name);
  host.readFile = (name) => virtualSource(name) ?? ts.sys.readFile(name);
  host.getSourceFile = (name, languageVersion, onError, shouldCreateNewSourceFile) => {
    const source = virtualSource(name);
    return source === undefined
      ? getSourceFile(name, languageVersion, onError, shouldCreateNewSourceFile)
      : ts.createSourceFile(name, source, languageVersion, true);
  };
  host.resolveModuleNameLiterals = (moduleLiterals, containingFile, redirectedReference, compilerOptions, containingSourceFile) => moduleLiterals.map((literal) => {
    const name = literal.text;
    if (name.startsWith(".") && name.endsWith(".js")) {
      const target = resolve(dirname(containingFile), `${name.slice(0, -3)}.ts`);
      if (virtualFiles.has(target)) {
        return { resolvedModule: { resolvedFileName: target, extension: ts.Extension.Ts, isExternalLibraryImport: false } };
      }
      if (containingFile.startsWith(`${virtualRoot}/`)) {
        const actualContainingFile = resolve(relative(virtualRoot, containingFile));
        const actualTarget = resolve(dirname(actualContainingFile), `${name.slice(0, -3)}.ts`);
        if (ts.sys.fileExists(actualTarget)) {
          return { resolvedModule: { resolvedFileName: actualTarget, extension: ts.Extension.Ts, isExternalLibraryImport: false } };
        }
      }
    }
    const mode = ts.getModeForUsageLocation(containingSourceFile, literal, compilerOptions);
    return ts.resolveModuleName(name, containingFile, compilerOptions, host, undefined, redirectedReference, mode);
  });
  return ts.getPreEmitDiagnostics(ts.createProgram([...virtualFiles.keys()], options, host))
    .filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)
    .map((diagnostic) => {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
      if (!diagnostic.file || diagnostic.start === undefined) return message;
      const position = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
      return `${diagnostic.file.fileName}:${position.line + 1}:${position.character + 1} ${message}`;
    });
}

async function lintErrors(files: Record<string, string>): Promise<string[]> {
  const eslint = new ESLint();
  const results = await Promise.all(Object.entries(files).filter(([name]) => name.endsWith(".ts")).map(([name, code]) => (
    eslint.lintText(code, { filePath: resolve(name), warnIgnored: false })
  )));
  return results.flatMap((items) => items.flatMap((result) => result.messages
    .filter((message) => message.severity === 2)
    .map((message) => `${result.filePath}:${message.line}:${message.column} ${message.message} (${message.ruleId ?? "config"})`)));
}

function column(columnName: string, columnComment: string, javaType: string, javaField: string, pk = false): Record<string, unknown> {
  return {
    columnName, columnComment, columnType: "varchar(64)", javaType, javaField,
    isPk: pk ? "1" : "0", isIncrement: pk ? "1" : "0", isRequired: "1", isInsert: pk ? "0" : "1",
    isEdit: pk ? "0" : "1", isList: "1", isQuery: "1", queryType: "LIKE", htmlType: "input", dictType: ""
  };
}

function advancedColumn(columnName: string, columnComment: string, javaType: string, javaField: string, pk = false, htmlType = "input", dictType = ""): Record<string, unknown> {
  return {
    ...column(columnName, columnComment, javaType, javaField, pk),
    isInsert: "1",
    queryType: "EQ",
    htmlType,
    dictType
  };
}

function advancedTable(category: string, webType: string, options: Record<string, unknown>): Record<string, unknown> {
  return {
    tableName: "sys_dept", functionName: "部门", className: "Dept", moduleName: "system", businessName: "dept",
    packageName: "com.ruoyi.system", functionAuthor: "ruoyi", tplCategory: category, tplWebType: webType,
    formColNum: 1, options: JSON.stringify(options)
  };
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
