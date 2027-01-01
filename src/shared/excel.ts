import ExcelJS from "exceljs";
import type { Context } from "koa";

export interface ExcelColumn {
  header: string;
  key: string;
  width?: number;
  group?: string;
  type?: "string" | "numeric" | "text" | "image";
  dateFormat?: string;
  converter?: Record<string, string>;
  suffix?: string;
  defaultValue?: string;
  prompt?: string;
  combo?: string[];
}

export async function writeExcel(ctx: Context, filename: string, sheetName: string, columns: ExcelColumn[], rows: Array<Record<string, unknown>>): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "orbit-admin";
  const sheet = workbook.addWorksheet(sheetName);
  const grouped = columns.some((column) => column.group);
  const headerRows = grouped ? 2 : 1;
  sheet.columns = columns.map((column) => ({ key: column.key, width: column.width ?? 16 }));
  writeHeaders(sheet, columns, grouped);

  for (const [rowIndex, source] of rows.entries()) {
    const target = sheet.getRow(headerRows + rowIndex + 1);
    for (const [columnIndex, column] of columns.entries()) {
      const value = formatValue(source[column.key], column);
      const targetCell = target.getCell(columnIndex + 1);
      if (column.type === "image" && value !== null && value !== "") {
        const image = imageData(value);
        if (image) {
          const imageId = workbook.addImage(image);
          sheet.addImage(imageId, { tl: { col: columnIndex + 0.1, row: headerRows + rowIndex + 0.1 }, ext: { width: 60, height: 60 } });
          target.height = Math.max(target.height ?? 14, 46);
        }
      } else {
        targetCell.value = Buffer.isBuffer(value) ? value.toString("base64") : value;
        if (column.type === "text") targetCell.numFmt = "@";
      }
      targetCell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    }
  }

  for (const [index, column] of columns.entries()) {
    if (column.prompt) sheet.getCell(headerRows, index + 1).note = column.prompt;
    if (column.combo?.length) {
      const letter = sheet.getColumn(index + 1).letter;
      (sheet as unknown as { dataValidations: { add(range: string, validation: ExcelJS.DataValidation): void } }).dataValidations
        .add(`${letter}${headerRows + 1}:${letter}65536`, { type: "list", allowBlank: true, formulae: [`"${column.combo.join(",")}"`] });
    }
  }
  sheet.views = [{ state: "frozen", ySplit: headerRows }];
  const buffer = await workbook.xlsx.writeBuffer();
  ctx.type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  ctx.set("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(filename)}.xlsx`);
  ctx.body = Buffer.from(buffer);
}

export async function readExcel(buffer: Buffer): Promise<Array<Record<string, string>>> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  const headerRow = sheet.model.merges.some((range) => /^[A-Z]+1:[A-Z]+2$/.test(range)) ? 2 : 1;
  const headers: string[] = [];
  sheet.getRow(headerRow).eachCell((cellValue, columnNumber) => { headers[columnNumber] = String(cellValue.value ?? "").trim(); });
  const rows: Array<Record<string, string>> = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber <= headerRow) return;
    const value: Record<string, string> = {};
    row.eachCell({ includeEmpty: true }, (cellValue, columnNumber) => {
      const header = headers[columnNumber];
      if (header) value[header] = String(cellValue.text ?? "").trim();
    });
    if (Object.values(value).some(Boolean)) rows.push(value);
  });
  return rows;
}

export async function writeExcelFile(
  filename: string,
  sheetName: string,
  columns: ExcelColumn[],
  rows: Iterable<Record<string, unknown>> | AsyncIterable<Record<string, unknown>>
): Promise<void> {
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ filename, useStyles: true, useSharedStrings: true });
  const sheet = workbook.addWorksheet(sheetName);
  sheet.columns = columns.map((column) => ({ header: column.header, key: column.key, width: column.width ?? 16 }));
  styleHeader(sheet.getRow(1));
  sheet.getRow(1).commit();
  for await (const source of rows) {
    const values: Record<string, unknown> = {};
    for (const column of columns) values[column.key] = formatValue(source[column.key], column);
    const row = sheet.addRow(values);
    row.eachCell((cell, index) => {
      if (columns[index - 1]?.type === "text") cell.numFmt = "@";
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    });
    row.commit();
  }
  sheet.commit();
  await workbook.commit();
}

export async function countExcelRows(filename: string): Promise<number> {
  let count = 0;
  const workbook = new ExcelJS.stream.xlsx.WorkbookReader(filename, { worksheets: "emit", sharedStrings: "cache", styles: "cache" });
  for await (const sheet of workbook) {
    for await (const row of sheet) if (row.number > 1 && rowHasValue(row)) count += 1;
    break;
  }
  return count;
}

export async function readExcelChunks(
  filename: string,
  chunkSize: number,
  consume: (rows: Array<{ rowNumber: number; value: Record<string, string> }>) => Promise<void>
): Promise<void> {
  const workbook = new ExcelJS.stream.xlsx.WorkbookReader(filename, { worksheets: "emit", sharedStrings: "cache", styles: "cache" });
  for await (const sheet of workbook) {
    const headers: string[] = [];
    let chunk: Array<{ rowNumber: number; value: Record<string, string> }> = [];
    for await (const row of sheet) {
      if (row.number === 1) {
        row.eachCell((cell, column) => { headers[column] = String(cell.text ?? "").trim(); });
        continue;
      }
      if (!rowHasValue(row)) continue;
      const value: Record<string, string> = {};
      row.eachCell({ includeEmpty: true }, (cell, column) => {
        const header = headers[column];
        if (header) value[header] = String(cell.text ?? "").trim();
      });
      chunk.push({ rowNumber: row.number, value });
      if (chunk.length >= chunkSize) {
        await consume(chunk);
        chunk = [];
      }
    }
    if (chunk.length) await consume(chunk);
    break;
  }
}

function rowHasValue(row: ExcelJS.Row): boolean {
  let populated = false;
  row.eachCell({ includeEmpty: false }, (cell) => { if (String(cell.text ?? "").trim()) populated = true; });
  return populated;
}

function writeHeaders(sheet: ExcelJS.Worksheet, columns: ExcelColumn[], grouped: boolean): void {
  if (!grouped) {
    columns.forEach((column, index) => { sheet.getCell(1, index + 1).value = column.header; });
    styleHeader(sheet.getRow(1));
    return;
  }
  let index = 0;
  while (index < columns.length) {
    const column = columns[index]!;
    if (!column.group) {
      sheet.mergeCells(1, index + 1, 2, index + 1);
      sheet.getCell(1, index + 1).value = column.header;
      index += 1;
      continue;
    }
    let end = index;
    while (end + 1 < columns.length && columns[end + 1]!.group === column.group) end += 1;
    if (end > index) sheet.mergeCells(1, index + 1, 1, end + 1);
    sheet.getCell(1, index + 1).value = column.group;
    for (let child = index; child <= end; child += 1) sheet.getCell(2, child + 1).value = columns[child]!.header;
    index = end + 1;
  }
  styleHeader(sheet.getRow(1));
  styleHeader(sheet.getRow(2));
}

function styleHeader(row: ExcelJS.Row): void {
  row.height = 20;
  row.eachCell((value) => {
    value.font = { bold: true, color: { argb: "FFFFFFFF" } };
    value.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF808080" } };
    value.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    value.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
  });
}

function formatValue(value: unknown, column: ExcelColumn): string | number | boolean | Date | Buffer | null {
  if (value === null || value === undefined || value === "") return column.defaultValue ?? null;
  const mapped = column.converter?.[String(value)];
  let result: unknown = mapped ?? value;
  if (column.dateFormat) result = formatDate(result, column.dateFormat);
  if (column.suffix) result = `${String(result)}${column.suffix}`;
  if (column.type === "numeric") {
    const numeric = Number(result);
    return Number.isFinite(numeric) ? numeric : 0;
  }
  if (column.type === "text") return String(result);
  if (column.type === "image" && Buffer.isBuffer(result)) return result;
  if (typeof result === "string" || typeof result === "number" || typeof result === "boolean" || result instanceof Date) return result;
  return JSON.stringify(result);
}

function formatDate(value: unknown, pattern: string): string {
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  const parts: Record<string, string> = {
    yyyy: String(date.getFullYear()), MM: String(date.getMonth() + 1).padStart(2, "0"), dd: String(date.getDate()).padStart(2, "0"),
    HH: String(date.getHours()).padStart(2, "0"), mm: String(date.getMinutes()).padStart(2, "0"), ss: String(date.getSeconds()).padStart(2, "0")
  };
  return pattern.replace(/yyyy|MM|dd|HH|mm|ss/g, (token) => parts[token]!);
}

function imageData(value: unknown): { buffer: ExcelJS.Buffer; extension: "png" | "jpeg" } | undefined {
  let buffer: Buffer | undefined;
  if (Buffer.isBuffer(value)) buffer = value;
  else if (typeof value === "string" && value.startsWith("data:image/")) buffer = Buffer.from(value.slice(value.indexOf(",") + 1), "base64");
  if (!buffer) return undefined;
  const extension = buffer[0] === 0x89 && buffer[1] === 0x50 ? "png" : "jpeg";
  return { buffer: buffer as unknown as ExcelJS.Buffer, extension };
}
