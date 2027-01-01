import { HttpCode } from "./constants.js";

export interface AjaxResult {
  code: number;
  msg: string;
  data?: unknown;
  [key: string]: unknown;
}

export interface TableDataInfo<T = unknown> {
  code: number;
  msg: string;
  rows: T[];
  total: number;
}

export function success(data?: unknown, msg = "操作成功"): AjaxResult {
  const result: AjaxResult = { code: HttpCode.SUCCESS, msg };
  if (data != null) result.data = data;
  return result;
}

export function successWith(fields: Record<string, unknown>, msg = "操作成功"): AjaxResult {
  return { code: HttpCode.SUCCESS, msg, ...fields };
}

export function error(msg = "操作失败", code: number = HttpCode.ERROR, data?: unknown): AjaxResult {
  const result: AjaxResult = { code, msg };
  if (data != null) result.data = data;
  return result;
}

export function toAjax(result: number | boolean): AjaxResult {
  return (typeof result === "boolean" ? result : result > 0) ? success() : error();
}

export function table<T>(rows: T[], total: number): TableDataInfo<T> {
  return { code: HttpCode.SUCCESS, msg: "查询成功", rows, total };
}
