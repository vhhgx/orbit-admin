import Router from "@koa/router";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { exportPage, getPage } from "../../shared/pagination.js";
import { success, table, toAjax } from "../../shared/response.js";
import { LogService } from "./log.service.js";
import { writeExcel } from "../../shared/excel.js";
import { pathLongArray, requestText } from "../../shared/request-parameters.js";

export function createLogRouters(authService: AuthService, service: LogService): Router[] {
  const auth = requireAuth(authService);
  const oper = new Router({ prefix: "/monitor/operlog" });
  oper.use(auth);
  oper.get("/list", hasPermission("monitor:operlog:list"), async (ctx) => {
    const result = await service.operationList({ ...getPage(ctx), operIp: text(ctx.query.operIp), title: text(ctx.query.title), operName: text(ctx.query.operName), businessType: text(ctx.query.businessType), status: text(ctx.query.status), beginTime: text(ctx.query["params[beginTime]"]), endTime: text(ctx.query["params[endTime]"]) });
    ctx.body = table(result.rows, result.total);
  });
  oper.post("/export", hasPermission("monitor:operlog:export"), async (ctx) => {
    const result = await service.operationList({ ...exportPage, operIp: requestText(ctx, "operIp"), title: requestText(ctx, "title"), operName: requestText(ctx, "operName"), businessType: requestText(ctx, "businessType"), status: requestText(ctx, "status"), beginTime: requestText(ctx, "params[beginTime]"), endTime: requestText(ctx, "params[endTime]") });
    await writeExcel(ctx, "操作日志", "操作日志", [
      { header: "操作序号", key: "operId", type: "numeric" }, { header: "操作模块", key: "title" },
      { header: "业务类型", key: "businessType", converter: { "0": "其它", "1": "新增", "2": "修改", "3": "删除", "4": "授权", "5": "导出", "6": "导入", "7": "强退", "8": "生成代码", "9": "清空数据" } },
      { header: "请求方法", key: "method" }, { header: "请求方式", key: "requestMethod" },
      { header: "操作类别", key: "operatorType", converter: { "0": "其它", "1": "后台用户", "2": "手机端用户" } },
      { header: "操作人员", key: "operName" }, { header: "部门名称", key: "deptName" }, { header: "请求地址", key: "operUrl" },
      { header: "操作地址", key: "operIp" }, { header: "操作地点", key: "operLocation" }, { header: "请求参数", key: "operParam" },
      { header: "返回参数", key: "jsonResult" }, { header: "状态", key: "status", converter: { "0": "正常", "1": "异常" } },
      { header: "错误消息", key: "errorMsg" }, { header: "操作时间", key: "operTime", width: 30, dateFormat: "yyyy-MM-dd HH:mm:ss" },
      { header: "消耗时间", key: "costTime", suffix: "毫秒" }
    ], result.rows as Array<Record<string, unknown>>);
  });
  oper.delete("/clean", hasPermission("monitor:operlog:remove"), async (ctx) => { await service.cleanOperations(); ctx.body = success(); });
  oper.delete("/:operIds", hasPermission("monitor:operlog:remove"), async (ctx) => { ctx.body = toAjax(await service.removeOperations(pathLongArray(ctx.params.operIds, "operIds"))); });

  const login = new Router({ prefix: "/monitor/logininfor" });
  login.use(auth);
  login.get("/list", hasPermission("monitor:logininfor:list"), async (ctx) => {
    const result = await service.loginList({ ...getPage(ctx), userName: text(ctx.query.userName), ipaddr: text(ctx.query.ipaddr), status: text(ctx.query.status), beginTime: text(ctx.query["params[beginTime]"]), endTime: text(ctx.query["params[endTime]"]) });
    ctx.body = table(result.rows, result.total);
  });
  login.post("/export", hasPermission("monitor:logininfor:export"), async (ctx) => {
    const result = await service.loginList({ ...exportPage, userName: requestText(ctx, "userName"), ipaddr: requestText(ctx, "ipaddr"), status: requestText(ctx, "status"), beginTime: requestText(ctx, "params[beginTime]"), endTime: requestText(ctx, "params[endTime]") });
    await writeExcel(ctx, "登录日志", "登录日志", [
      { header: "序号", key: "infoId", type: "numeric" }, { header: "用户账号", key: "userName" },
      { header: "登录状态", key: "status", converter: { "0": "成功", "1": "失败" } }, { header: "登录地址", key: "ipaddr" },
      { header: "登录地点", key: "loginLocation" }, { header: "浏览器", key: "browser" }, { header: "操作系统", key: "os" },
      { header: "提示消息", key: "msg" }, { header: "访问时间", key: "loginTime", width: 30, dateFormat: "yyyy-MM-dd HH:mm:ss" }
    ], result.rows as Array<Record<string, unknown>>);
  });
  login.get("/unlock/:userName", hasPermission("monitor:logininfor:unlock"), async (ctx) => { await service.unlock(String(ctx.params.userName)); ctx.body = success(); });
  login.delete("/clean", hasPermission("monitor:logininfor:remove"), async (ctx) => { await service.cleanLogins(); ctx.body = success(); });
  login.delete("/:infoIds", hasPermission("monitor:logininfor:remove"), async (ctx) => { ctx.body = toAjax(await service.removeLogins(pathLongArray(ctx.params.infoIds, "infoIds"))); });
  return [oper, login];
}
function text(value: unknown): string | undefined { return typeof value === "string" && value ? value : undefined; }
