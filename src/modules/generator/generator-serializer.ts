import { toCamel } from "../../shared/case.js";

type Row = Record<string, unknown>;

function value(row: Row, key: string): unknown {
  return row[key] === undefined ? null : row[key];
}

function enabled(value: unknown): boolean {
  return value === "1" || value === 1 || value === true;
}

function capitalize(value: unknown): string | null {
  const text = typeof value === "string" ? value : "";
  return text ? text[0]!.toUpperCase() + text.slice(1) : null;
}

export function serializeGenColumn(input: object): Row {
  const row = toCamel<Row>(input);
  const field = typeof row.javaField === "string" ? row.javaField.toLowerCase() : "";
  const superColumn = ["createby", "createtime", "updateby", "updatetime", "remark", "parentname", "parentid", "ordernum", "ancestors"].includes(field);
  return {
    capJavaField: capitalize(row.javaField),
    columnComment: value(row, "columnComment"),
    columnId: value(row, "columnId"),
    columnName: value(row, "columnName"),
    columnType: value(row, "columnType"),
    createBy: value(row, "createBy"),
    createTime: value(row, "createTime"),
    dictType: value(row, "dictType"),
    edit: enabled(row.isEdit),
    htmlType: value(row, "htmlType"),
    increment: enabled(row.isIncrement),
    insert: enabled(row.isInsert),
    isEdit: value(row, "isEdit"),
    isIncrement: value(row, "isIncrement"),
    isInsert: value(row, "isInsert"),
    isList: value(row, "isList"),
    isPk: value(row, "isPk"),
    isQuery: value(row, "isQuery"),
    isRequired: value(row, "isRequired"),
    javaField: value(row, "javaField"),
    javaType: value(row, "javaType"),
    list: enabled(row.isList),
    pk: enabled(row.isPk),
    query: enabled(row.isQuery),
    queryType: value(row, "queryType"),
    remark: value(row, "remark"),
    required: enabled(row.isRequired),
    sort: value(row, "sort"),
    superColumn,
    tableId: value(row, "tableId"),
    updateBy: value(row, "updateBy"),
    updateTime: value(row, "updateTime"),
    usableColumn: ["parentid", "ordernum", "remark"].includes(field)
  };
}

export function serializeGenTable(input: object, columns: object[] | null = null): Row {
  const row = toCamel<Row>(input);
  const category = row.tplCategory;
  return {
    businessName: value(row, "businessName"),
    className: value(row, "className"),
    columns: columns?.map(serializeGenColumn) ?? value(row, "columns"),
    createBy: value(row, "createBy"),
    createTime: value(row, "createTime"),
    crud: category === "crud",
    formColNum: value(row, "formColNum"),
    functionAuthor: value(row, "functionAuthor"),
    functionName: value(row, "functionName"),
    genPath: value(row, "genPath"),
    genType: value(row, "genType"),
    moduleName: value(row, "moduleName"),
    options: value(row, "options"),
    packageName: value(row, "packageName"),
    parentMenuId: value(row, "parentMenuId"),
    parentMenuName: value(row, "parentMenuName"),
    pkColumn: value(row, "pkColumn"),
    remark: value(row, "remark"),
    sub: category === "sub",
    subTable: value(row, "subTable"),
    subTableFkName: value(row, "subTableFkName"),
    subTableName: value(row, "subTableName"),
    tableComment: value(row, "tableComment"),
    tableId: value(row, "tableId"),
    tableName: value(row, "tableName"),
    tplCategory: category ?? null,
    tplWebType: value(row, "tplWebType"),
    tree: category === "tree",
    treeCode: value(row, "treeCode"),
    treeName: value(row, "treeName"),
    treeParentCode: value(row, "treeParentCode"),
    updateBy: value(row, "updateBy"),
    updateTime: value(row, "updateTime"),
    view: enabled(row.view ?? row.isView)
  };
}
