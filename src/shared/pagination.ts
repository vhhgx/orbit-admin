import type { Context } from "koa";
import type { Knex } from "knex";
import { AppError } from "./errors.js";

export interface PageQuery {
  pageNum: number;
  pageSize: number;
  orderByColumn?: string | undefined;
  isAsc?: "asc" | "desc" | undefined;
  reasonable?: boolean | undefined;
  unpaged?: boolean | undefined;
}

export const exportPage: PageQuery = { pageNum: 1, pageSize: 0, reasonable: false, unpaged: true };

export function getPage(ctx: Context): PageQuery {
  const pageNum = integer(ctx.query.pageNum, 1);
  const pageSize = integer(ctx.query.pageSize, 10);
  const orderByColumn = typeof ctx.query.orderByColumn === "string" ? ctx.query.orderByColumn : undefined;
  const direction = String(ctx.query.isAsc ?? "asc").toLowerCase();
  const isAsc = direction === "descending" || direction === "desc" ? "desc" : "asc";
  const orderBy = orderByColumn ? `${orderByColumn} ${isAsc}` : "";
  if (orderBy && !/^[A-Za-z0-9_ ,.]+$/.test(orderBy)) throw new AppError("参数不符合规范，不能进行查询");
  if (orderBy.length > 500) throw new AppError("参数已超过最大限制，不能进行查询");
  const reasonable = String(ctx.query.reasonable ?? "true").toLowerCase() !== "false";
  return { pageNum: reasonable && pageNum <= 0 ? 1 : pageNum, pageSize, orderByColumn, isAsc, reasonable };
}

export function applyPage(query: Knex.QueryBuilder, page: PageQuery, total: number): Knex.QueryBuilder {
  if (page.unpaged) return query;
  let pageNum = page.pageNum;
  if (page.reasonable !== false && page.pageSize > 0) {
    const pages = Math.ceil(total / page.pageSize);
    if (pages > 0 && pageNum > pages) pageNum = pages;
  }
  const offset = pageNum > 0 ? (pageNum - 1) * page.pageSize : 0;
  return query.limit(page.pageSize).offset(Math.max(0, offset));
}

export function applyOrder(
  query: Knex.QueryBuilder,
  page: PageQuery,
  allowed: Record<string, string>,
  fallbackColumn: string,
  fallbackDirection: "asc" | "desc" = "asc"
): void {
  const column = page.orderByColumn ? allowed[page.orderByColumn] : undefined;
  query.orderBy(column ?? fallbackColumn, column ? page.isAsc ?? "asc" : fallbackDirection);
}

function integer(value: unknown, fallback: number): number {
  if (typeof value !== "string" || !/^[+-]?\d+$/.test(value)) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}
