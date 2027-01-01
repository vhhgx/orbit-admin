import Router from "@koa/router";
import type { AuthService } from "../auth/auth.service.js";
import { requireAuth } from "../../middleware/auth.js";
import { hasPermission } from "../../middleware/permission.js";
import { exportPage, getPage } from "../../shared/pagination.js";
import { success, table, toAjax } from "../../shared/response.js";
import { DictService } from "./dict.service.js";
import { writeExcel } from "../../shared/excel.js";
import { pathLong, pathLongArray, requestText } from "../../shared/request-parameters.js";

export function createDictRouters(authService: AuthService, service: DictService): Router[] {
  const auth = requireAuth(authService);
  const types = new Router({ prefix: "/system/dict/type" });
  types.use(auth);
  types.get("/list", hasPermission("system:dict:list"), async (ctx) => {
    const result = await service.listTypes({ ...getPage(ctx), dictName: text(ctx.query.dictName), dictType: text(ctx.query.dictType), status: text(ctx.query.status), beginTime: text(ctx.query["params[beginTime]"]), endTime: text(ctx.query["params[endTime]"]) });
    ctx.body = table(result.rows, result.total);
  });
  types.post("/export", hasPermission("system:dict:export"), async (ctx) => {
    const result = await service.listTypes({ ...exportPage, dictName: requestText(ctx, "dictName"), dictType: requestText(ctx, "dictType"), status: requestText(ctx, "status"), beginTime: requestText(ctx, "params[beginTime]"), endTime: requestText(ctx, "params[endTime]") });
    await writeExcel(ctx, "字典类型", "字典类型", [
      { header: "字典主键", key: "dictId", type: "numeric" }, { header: "字典名称", key: "dictName" }, { header: "字典类型", key: "dictType" },
      { header: "状态", key: "status", converter: { "0": "正常", "1": "停用" } }
    ], result.rows as Array<Record<string, unknown>>);
  });
  types.get("/optionselect", async (ctx) => { ctx.body = success(await service.typeOptions()); });
  types.delete("/refreshCache", hasPermission("system:dict:remove"), async (ctx) => { await service.resetCache(); ctx.body = success(); });
  types.get("/:dictId", hasPermission("system:dict:query"), async (ctx) => { ctx.body = success(await service.typeDetail(pathLong(ctx.params.dictId, "dictId"))); });
  types.post("/", hasPermission("system:dict:add"), async (ctx) => { ctx.body = toAjax(await service.createType(ctx.request.body, ctx.state.loginUser!)); });
  types.put("/", hasPermission("system:dict:edit"), async (ctx) => { ctx.body = toAjax(await service.updateType(ctx.request.body, ctx.state.loginUser!)); });
  types.delete("/:dictIds", hasPermission("system:dict:remove"), async (ctx) => { await service.removeTypes(pathLongArray(ctx.params.dictIds, "dictIds")); ctx.body = success(); });

  const data = new Router({ prefix: "/system/dict/data" });
  data.use(auth);
  data.get("/list", hasPermission("system:dict:list"), async (ctx) => {
    const result = await service.listData({ ...getPage(ctx), dictLabel: text(ctx.query.dictLabel), dictType: text(ctx.query.dictType), status: text(ctx.query.status) });
    ctx.body = table(result.rows, result.total);
  });
  data.post("/export", hasPermission("system:dict:export"), async (ctx) => {
    const result = await service.listData({ ...exportPage, dictLabel: requestText(ctx, "dictLabel"), dictType: requestText(ctx, "dictType"), status: requestText(ctx, "status") });
    await writeExcel(ctx, "字典数据", "字典数据", [
      { header: "字典编码", key: "dictCode", type: "numeric" }, { header: "字典排序", key: "dictSort", type: "numeric" }, { header: "字典标签", key: "dictLabel" },
      { header: "字典键值", key: "dictValue" }, { header: "字典类型", key: "dictType" },
      { header: "是否默认", key: "isDefault", converter: { Y: "是", N: "否" } }, { header: "状态", key: "status", converter: { "0": "正常", "1": "停用" } }
    ], result.rows as Array<Record<string, unknown>>);
  });
  data.get("/type/:dictType", async (ctx) => { ctx.body = success(await service.getByType(String(ctx.params.dictType))); });
  data.get("/:dictCode", hasPermission("system:dict:query"), async (ctx) => { ctx.body = success(await service.dataDetail(pathLong(ctx.params.dictCode, "dictCode"))); });
  data.post("/", hasPermission("system:dict:add"), async (ctx) => { ctx.body = toAjax(await service.createData(ctx.request.body, ctx.state.loginUser!)); });
  data.put("/", hasPermission("system:dict:edit"), async (ctx) => { ctx.body = toAjax(await service.updateData(ctx.request.body, ctx.state.loginUser!)); });
  data.delete("/:dictCodes", hasPermission("system:dict:remove"), async (ctx) => { await service.removeData(pathLongArray(ctx.params.dictCodes, "dictCodes")); ctx.body = success(); });
  return [types, data];
}

function text(value: unknown): string | undefined { return typeof value === "string" && value ? value : undefined; }
