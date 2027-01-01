type Method = "get" | "post" | "put" | "delete";
interface RouteDoc { method: Method; path: string; tag: string; summary: string; public?: boolean }

let registeredRoutes: RouteDoc[] = [];

export function registerOpenApiRoutes(layers: ReadonlyArray<{ path: string | RegExp; methods: string[] }>): void {
  const seen = new Set<string>();
  registeredRoutes = [];
  for (const layer of layers) {
    if (typeof layer.path !== "string") continue;
    const path = koaPathToOpenApi(layer.path);
    for (const rawMethod of layer.methods) {
      const method = rawMethod.toLowerCase();
      if (!isMethod(method)) continue;
      const key = `${method} ${path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const hint = routes.find((route) => route.method === method && canonicalPath(route.path) === canonicalPath(path));
      registeredRoutes.push(hint ? { ...hint, path } : {
        method, path, tag: inferTag(path), summary: inferSummary(method, path), public: isPublicPath(path)
      });
    }
  }
}

const routes: RouteDoc[] = [
  doc("get", "/captchaImage", "认证", "获取验证码", true), doc("post", "/login", "认证", "用户登录", true),
  doc("post", "/register", "认证", "用户注册", true), doc("post", "/logout", "认证", "退出登录"),
  doc("get", "/getInfo", "认证", "当前用户信息"), doc("get", "/getRouters", "认证", "当前用户动态路由"),
  ...crud("/system/user", "用户管理"), doc("post", "/system/user/export", "用户管理", "导出用户"),
  doc("post", "/system/user/importData", "用户管理", "导入用户"), doc("post", "/system/user/importTemplate", "用户管理", "用户导入模板"),
  doc("put", "/system/user/resetPwd", "用户管理", "重置密码"), doc("put", "/system/user/changeStatus", "用户管理", "修改用户状态"),
  doc("get", "/system/user/deptTree", "用户管理", "部门选择树"), doc("get", "/system/user/authRole/{userId}", "用户管理", "用户角色"),
  doc("put", "/system/user/authRole", "用户管理", "分配用户角色"),
  doc("get", "/system/user/profile", "个人中心", "个人资料"), doc("put", "/system/user/profile", "个人中心", "修改个人资料"),
  doc("put", "/system/user/profile/updatePwd", "个人中心", "修改个人密码"), doc("post", "/system/user/profile/avatar", "个人中心", "上传头像"),
  ...crud("/system/role", "角色管理"), doc("put", "/system/role/dataScope", "角色管理", "修改数据权限"),
  doc("put", "/system/role/changeStatus", "角色管理", "修改角色状态"), doc("get", "/system/role/optionselect", "角色管理", "角色选项"),
  doc("get", "/system/role/deptTree/{roleId}", "角色管理", "角色部门树"),
  ...crud("/system/menu", "菜单管理", false), doc("get", "/system/menu/treeselect", "菜单管理", "菜单选择树"),
  doc("get", "/system/menu/roleMenuTreeselect/{roleId}", "菜单管理", "角色菜单树"), doc("put", "/system/menu/updateSort", "菜单管理", "菜单排序"),
  ...crud("/system/dept", "部门管理", false), doc("get", "/system/dept/list/exclude/{deptId}", "部门管理", "排除部门子树"),
  doc("put", "/system/dept/updateSort", "部门管理", "部门排序"), ...crud("/system/post", "岗位管理"),
  ...crud("/system/dict/type", "字典类型"), ...crud("/system/dict/data", "字典数据"),
  doc("get", "/system/dict/data/type/{dictType}", "字典数据", "按类型查询字典"), doc("delete", "/system/dict/type/refreshCache", "字典类型", "刷新字典缓存"),
  ...crud("/system/config", "参数管理"), doc("get", "/system/config/configKey/{configKey}", "参数管理", "按键读取参数"),
  doc("delete", "/system/config/refreshCache", "参数管理", "刷新参数缓存"), ...crud("/system/notice", "通知公告"),
  doc("get", "/system/notice/listTop", "通知公告", "顶部公告"), doc("post", "/system/notice/markRead", "通知公告", "标记已读"),
  doc("post", "/system/notice/markReadAll", "通知公告", "批量标记已读"), doc("get", "/system/notice/readUsers/list", "通知公告", "已读用户"),
  doc("post", "/common/upload", "通用接口", "单文件上传"), doc("post", "/common/uploads", "通用接口", "多文件上传"),
  doc("post", "/common/upload/chunk/init", "通用接口", "初始化分片上传"), doc("get", "/common/upload/chunk/{uploadId}", "通用接口", "查询分片上传状态"),
  doc("put", "/common/upload/chunk/{uploadId}/{chunkIndex}", "通用接口", "上传文件分片"), doc("post", "/common/upload/chunk/{uploadId}/complete", "通用接口", "合并文件分片"),
  doc("delete", "/common/upload/chunk/{uploadId}", "通用接口", "取消分片上传"),
  doc("get", "/common/download", "通用接口", "文件下载"), doc("get", "/common/download/resource", "通用接口", "资源下载"),
  doc("get", "/monitor/operlog/list", "操作日志", "操作日志列表"), doc("delete", "/monitor/operlog/{operIds}", "操作日志", "删除操作日志"),
  doc("delete", "/monitor/operlog/clean", "操作日志", "清空操作日志"), doc("get", "/monitor/logininfor/list", "登录日志", "登录日志列表"),
  doc("delete", "/monitor/logininfor/{infoIds}", "登录日志", "删除登录日志"), doc("delete", "/monitor/logininfor/clean", "登录日志", "清空登录日志"),
  doc("get", "/monitor/logininfor/unlock/{userName}", "登录日志", "账户解锁"), doc("get", "/monitor/online/list", "在线用户", "在线用户列表"),
  doc("delete", "/monitor/online/{tokenId}", "在线用户", "强制下线"), doc("get", "/monitor/cache", "缓存监控", "缓存统计"),
  doc("get", "/monitor/cache/getNames", "缓存监控", "缓存名称"), doc("get", "/monitor/cache/getKeys/{cacheName}", "缓存监控", "缓存键"),
  doc("get", "/monitor/cache/getValue/{cacheName}/{cacheKey}", "缓存监控", "缓存值"), doc("delete", "/monitor/cache/clearCacheName/{cacheName}", "缓存监控", "按名称清理"),
  doc("delete", "/monitor/cache/clearCacheKey/{cacheKey}", "缓存监控", "按键清理"), doc("delete", "/monitor/cache/clearCacheAll", "缓存监控", "清空缓存"),
  doc("get", "/monitor/server", "服务监控", "服务器信息"), ...crud("/monitor/job", "定时任务"),
  doc("put", "/monitor/job/changeStatus", "定时任务", "任务状态"), doc("put", "/monitor/job/run", "定时任务", "立即执行"),
  doc("get", "/monitor/jobLog/list", "任务日志", "任务日志列表"), doc("get", "/monitor/jobLog/{jobLogId}", "任务日志", "任务日志详情"),
  doc("delete", "/monitor/jobLog/{jobLogIds}", "任务日志", "删除任务日志"), doc("delete", "/monitor/jobLog/clean", "任务日志", "清空任务日志"),
  doc("get", "/tool/gen/list", "代码生成", "生成配置列表"), doc("get", "/tool/gen/db/list", "代码生成", "数据库表列表"),
  doc("get", "/tool/gen/{tableId}", "代码生成", "生成配置详情"), doc("get", "/tool/gen/column/{tableId}", "代码生成", "生成字段列表"),
  doc("post", "/tool/gen/importTable", "代码生成", "导入表"), doc("post", "/tool/gen/createTable", "代码生成", "在线建表"),
  doc("put", "/tool/gen", "代码生成", "修改生成配置"), doc("delete", "/tool/gen/{tableIds}", "代码生成", "删除生成配置"),
  doc("get", "/tool/gen/preview/{tableId}", "代码生成", "预览代码"), doc("get", "/tool/gen/download/{tableName}", "代码生成", "下载代码"),
  doc("get", "/tool/gen/genCode/{tableName}", "代码生成", "生成到目录"), doc("get", "/tool/gen/synchDb/{tableName}", "代码生成", "同步表结构"),
  doc("get", "/tool/gen/batchGenCode", "代码生成", "批量生成"), ...crud("/test/user", "测试模块", false),
  doc("post", "/system/dataTask/user/import", "异步数据任务", "创建用户导入任务"),
  doc("post", "/system/dataTask/user/export", "异步数据任务", "创建用户导出任务"),
  doc("get", "/system/dataTask/list", "异步数据任务", "当前用户的数据任务列表"),
  doc("get", "/system/dataTask/{taskId}", "异步数据任务", "数据任务详情"),
  doc("put", "/system/dataTask/{taskId}/cancel", "异步数据任务", "取消数据任务"),
  doc("get", "/system/dataTask/{taskId}/download", "异步数据任务", "下载任务结果或错误文件"),
  ...crud("/business/customer", "客户管理")
];

export function openApiDocument(): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of registeredRoutes.length ? registeredRoutes : routes) {
    paths[route.path] ??= {};
    paths[route.path]![route.method] = {
      tags: [route.tag], summary: route.summary,
      ...(route.public ? {} : { security: [{ BearerAuth: [] }] }),
      parameters: [
        ...[...route.path.matchAll(/\{([^}]+)\}/g)].map((match) => ({ name: match[1], in: "path", required: true, schema: { type: "string" } })),
        ...(isPagedRoute(route.path) ? [{ $ref: "#/components/parameters/PageNum" }, { $ref: "#/components/parameters/PageSize" }, { $ref: "#/components/parameters/OrderByColumn" }, { $ref: "#/components/parameters/IsAsc" }] : []),
        ...queryParameters(route),
        ...headerParameters(route)
      ],
      ...requestBody(route),
      responses: operationResponses(route)
    };
  }
  return {
    openapi: "3.0.3",
    info: { title: "RuoYi-Vue Koa 3 API", version: "0.1.0", description: "RuoYi-Vue v3.9.2 compatible API implemented entirely with Koa 3 and TypeScript." },
    servers: [{ url: "/" }], paths,
    components: {
      securitySchemes: { BearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
      parameters: {
        PageNum: { name: "pageNum", in: "query", schema: { type: "integer", minimum: 1, default: 1 } },
        PageSize: { name: "pageSize", in: "query", schema: { type: "integer", minimum: 1, maximum: 500, default: 10 } },
        OrderByColumn: { name: "orderByColumn", in: "query", schema: { type: "string" }, description: "Endpoint-specific whitelisted camelCase sort field" },
        IsAsc: { name: "isAsc", in: "query", schema: { type: "string", enum: ["asc", "desc", "ascending", "descending"] } }
      },
      responses: {
        BadRequest: errorResponse("参数错误", 400), Unauthorized: errorResponse("未认证", 401), Forbidden: errorResponse("无权限", 403),
        NotFound: errorResponse("资源不存在", 404), TooManyRequests: errorResponse("请求过于频繁", 429), InternalError: errorResponse("系统错误", 500)
      },
      schemas: componentSchemas()
    }
  };
}

function doc(method: Method, path: string, tag: string, summary: string, isPublic = false): RouteDoc { return { method, path, tag, summary, public: isPublic }; }
function crud(prefix: string, tag: string, paged = true): RouteDoc[] { return [doc("get", `${prefix}${paged ? "/list" : "/list"}`, tag, `${tag}列表`), doc("get", `${prefix}/{id}`, tag, `${tag}详情`), doc("post", prefix, tag, `新增${tag}`), doc("put", prefix, tag, `修改${tag}`), doc("delete", `${prefix}/{ids}`, tag, `删除${tag}`), ...(paged ? [doc("post", `${prefix}/export`, tag, `导出${tag}`)] : [])]; }

function isMethod(value: string): value is Method { return value === "get" || value === "post" || value === "put" || value === "delete"; }
function koaPathToOpenApi(path: string): string { return path.replace(/:([A-Za-z0-9_]+)/g, "{$1}").replace(/\{\*([^}]+)\}/g, "{$1}"); }
function canonicalPath(path: string): string { return path.replace(/\{[^}]+\}/g, "{}"); }
function isPublicPath(path: string): boolean {
  return new Set(["/", "/health", "/captchaImage", "/login", "/register", "/v3/api-docs", "/swagger-ui.html", "/swagger-ui/index.html", "/swagger-ui/{asset}", "/profile/{resource}"]).has(path)
    || path.startsWith("/druid/");
}
function inferTag(path: string): string {
  const prefixes: Array<[string, string]> = [["/system/dataTask", "异步数据任务"], ["/system/user/profile", "个人中心"], ["/system/user", "用户管理"], ["/system/role", "角色管理"], ["/system/menu", "菜单管理"], ["/system/dept", "部门管理"], ["/system/post", "岗位管理"], ["/system/dict", "字典管理"], ["/system/config", "参数管理"], ["/system/notice", "通知公告"], ["/monitor/metrics", "可观测性"], ["/monitor/jobLog", "任务日志"], ["/monitor/job", "定时任务"], ["/monitor/operlog", "操作日志"], ["/monitor/logininfor", "登录日志"], ["/monitor/online", "在线用户"], ["/monitor/cache", "缓存监控"], ["/monitor/server", "服务监控"], ["/monitor/druid", "数据源监控"], ["/druid", "数据源监控"], ["/tool/gen", "代码生成"], ["/test/user", "测试模块"], ["/business/customer", "客户管理"], ["/common", "通用接口"], ["/profile", "静态资源"], ["/swagger", "API文档"], ["/v3/api-docs", "API文档"]];
  return prefixes.find(([prefix]) => path.startsWith(prefix))?.[1] ?? "认证";
}
function inferSummary(method: Method, path: string): string { return `${method.toUpperCase()} ${path}`; }
function isPagedRoute(path: string): boolean {
  return new Set(["/business/customer/list", "/system/dataTask/list", "/system/user/list", "/system/role/list", "/system/role/authUser/allocatedList", "/system/role/authUser/unallocatedList", "/system/post/list", "/system/dict/type/list", "/system/dict/data/list", "/system/config/list", "/system/notice/list", "/system/notice/readUsers/list", "/monitor/operlog/list", "/monitor/logininfor/list", "/monitor/online/list", "/monitor/job/list", "/monitor/jobLog/list", "/tool/gen/list", "/tool/gen/db/list"]).has(path);
}
function requestBody(route: RouteDoc): Record<string, unknown> {
  const path = normalizedPath(route.path);
  if (route.method === "put" && path === "/common/upload/chunk/{uploadId}/{chunkIndex}") {
    return { requestBody: { required: true, content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } } };
  }
  const multipart = multipartSchemas[path];
  if (multipart) {
    return { requestBody: { required: true, content: { "multipart/form-data": { schema: multipart } } } };
  }
  const schemaName = bodySchemas[`${route.method} ${path}`];
  if (schemaName) {
    return { requestBody: { required: true, content: { "application/json": { schema: schemaRef(schemaName) } } } };
  }
  if (path === "/test/user/save") {
    return { requestBody: { required: true, content: { "application/x-www-form-urlencoded": { schema: schemaRef("SampleUserInput") } } } };
  }
  if ((route.method === "post" || route.method === "put") && !isBinaryRoute(route)) {
    return { requestBody: { content: { "application/json": { schema: { type: "object", additionalProperties: true } } } } };
  }
  return {};
}

function isBinaryRoute(route: RouteDoc): boolean {
  return route.path.includes("/download") || route.path.includes("batchGenCode") || route.path.endsWith("/export") || route.path.endsWith("/importTemplate") || route.path.includes("/common/download");
}

function operationResponses(route: RouteDoc): Record<string, unknown> {
  const itemSchema = tableItemSchemas[normalizedPath(route.path)];
  const dataSchema = responseDataSchemas[`${route.method} ${normalizedPath(route.path)}`];
  const success = isBinaryRoute(route)
    ? { description: "二进制文件", content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } }
    : { description: "若依统一响应", content: { "application/json": { schema: itemSchema ? typedTable(itemSchema) : dataSchema ? ajaxWithData(dataSchema) : schemaRef("AjaxResult") } } };
  return { "200": success, "400": { $ref: "#/components/responses/BadRequest" }, "401": { $ref: "#/components/responses/Unauthorized" }, "403": { $ref: "#/components/responses/Forbidden" }, "404": { $ref: "#/components/responses/NotFound" }, "429": { $ref: "#/components/responses/TooManyRequests" }, "500": { $ref: "#/components/responses/InternalError" } };
}

function errorResponse(description: string, example: number): Record<string, unknown> {
  return { description, content: { "application/json": { schema: schemaRef("RuoYiError"), example: { code: example, msg: description } } } };
}

interface QueryParameterSpec {
  name: string;
  type?: "string" | "integer" | "boolean";
  required?: boolean;
  values?: string[];
  description?: string;
}

const querySpecs: Record<string, QueryParameterSpec[]> = {
  "/system/user/list": [q("userName"), q("phonenumber"), status(), intQ("deptId"), beginTime(), endTime()],
  "/system/user/deptTree": [q("deptName"), status()],
  "/system/user/authRole": [intQ("userId", true), q("roleIds", true, "逗号分隔的角色 ID")],
  "/system/role/list": [q("roleName"), q("roleKey"), status(), beginTime(), endTime()],
  "/system/role/authUser/allocatedList": [intQ("roleId", true), q("userName"), q("phonenumber")],
  "/system/role/authUser/unallocatedList": [intQ("roleId", true), q("userName"), q("phonenumber")],
  "/system/role/authUser/cancelAll": [intQ("roleId", true), q("userIds", true, "逗号分隔的用户 ID")],
  "/system/role/authUser/selectAll": [intQ("roleId", true), q("userIds", true, "逗号分隔的用户 ID")],
  "/system/menu/list": [q("menuName"), status()],
  "/system/menu/treeselect": [q("menuName"), status()],
  "/system/dept/list": [q("deptName"), status()],
  "/system/post/list": [q("postCode"), q("postName"), status()],
  "/system/dict/type/list": [q("dictName"), q("dictType"), status(), beginTime(), endTime()],
  "/system/dict/data/list": [q("dictLabel"), q("dictType"), status()],
  "/system/config/list": [q("configName"), q("configKey"), q("configType", false, "Y=系统内置，N=自定义", ["Y", "N"]), beginTime(), endTime()],
  "/system/notice/list": [q("noticeTitle"), q("noticeType", false, undefined, ["1", "2"]), q("createBy")],
  "/system/notice/readUsers/list": [intQ("noticeId", true), q("searchValue")],
  "/monitor/operlog/list": [q("title"), q("businessType"), q("operName"), q("operIp"), status(), beginTime(), endTime()],
  "/monitor/logininfor/list": [q("userName"), q("ipaddr"), status(), beginTime(), endTime()],
  "/monitor/online/list": [q("userName"), q("ipaddr")],
  "/monitor/job/list": [q("jobName"), q("jobGroup"), status()],
  "/monitor/jobLog/list": [q("jobName"), q("jobGroup"), status(), beginTime(), endTime()],
  "/tool/gen/list": [q("tableName"), q("tableComment"), beginTime(), endTime()],
  "/tool/gen/db/list": [q("tableName"), q("tableComment")],
  "/tool/gen/importTable": [q("tables", true, "逗号分隔的数据库表名"), q("tplWebType", true)],
  "/tool/gen/createTable": [q("sql", true), q("tplWebType", true)],
  "/tool/gen/batchGenCode": [q("tables", true, "逗号分隔的生成表名")],
  "/system/dataTask/list": [q("status", false, "任务状态", ["PENDING", "RUNNING", "SUCCEEDED", "PARTIAL", "FAILED", "CANCELLED"]), q("taskType", false, "任务类型", ["USER_IMPORT", "USER_EXPORT"])],
  "/system/dataTask/{taskId}/download": [q("kind", false, "output=导出结果，error=导入错误文件", ["output", "error"])],
  "/business/customer/list": [q("customerName"), q("contactName"), q("phone"), status(), beginTime(), endTime()],
  "/common/download": [q("fileName", true), { name: "delete", type: "boolean", description: "下载完成后删除文件" }],
  "/common/download/resource": [q("resource", true)]
};

function queryParameters(route: RouteDoc): Record<string, unknown>[] {
  return (querySpecs[normalizedPath(route.path)] ?? []).map((parameter) => ({
    name: parameter.name,
    in: "query",
    required: parameter.required ?? false,
    ...(parameter.description ? { description: parameter.description } : {}),
    schema: { type: parameter.type ?? "string", ...(parameter.values ? { enum: parameter.values } : {}) }
  }));
}

function headerParameters(route: RouteDoc): Record<string, unknown>[] {
  const path = normalizedPath(route.path);
  if (route.method !== "post" || (path !== "/system/dataTask/user/import" && path !== "/system/dataTask/user/export")) return [];
  return [{
    name: "Idempotency-Key", in: "header", required: false,
    description: "同一用户和任务类型内的幂等键，最长 100 个字符",
    schema: { type: "string", maxLength: 100 }
  }];
}

const multipartSchemas: Record<string, Record<string, unknown>> = {
  "/common/upload": objectSchema({ file: binaryFile() }, ["file"]),
  "/common/uploads": objectSchema({ files: { type: "array", minItems: 1, items: binaryFile() } }, ["files"]),
  "/system/user/profile/avatar": objectSchema({ avatarfile: binaryFile() }, ["avatarfile"]),
  "/system/user/importData": objectSchema({ file: binaryFile(), updateSupport: { type: "boolean", default: false } }, ["file"]),
  "/system/dataTask/user/import": objectSchema({ file: binaryFile(), updateSupport: { type: "boolean", default: false } }, ["file"])
};

const bodySchemas: Record<string, string> = {
  "post /login": "LoginBody",
  "post /common/upload/chunk/init": "ChunkUploadInit",
  "post /register": "RegisterBody",
  "post /unlockscreen": "UnlockBody",
  "post /system/user": "UserInput",
  "put /system/user": "UserInput",
  "put /system/user/resetPwd": "UserPasswordReset",
  "put /system/user/changeStatus": "IdStatusChange",
  "put /system/user/profile": "ProfileInput",
  "put /system/user/profile/updatePwd": "PasswordUpdate",
  "post /system/role": "RoleInput",
  "put /system/role": "RoleInput",
  "put /system/role/dataScope": "RoleDataScopeInput",
  "put /system/role/changeStatus": "IdStatusChange",
  "put /system/role/authUser/cancel": "RoleUserInput",
  "post /system/menu": "MenuInput",
  "put /system/menu": "MenuInput",
  "put /system/menu/updateSort": "SortInput",
  "post /system/dept": "DeptInput",
  "put /system/dept": "DeptInput",
  "put /system/dept/updateSort": "SortInput",
  "post /system/post": "PostInput",
  "put /system/post": "PostInput",
  "post /system/dict/type": "DictTypeInput",
  "put /system/dict/type": "DictTypeInput",
  "post /system/dict/data": "DictDataInput",
  "put /system/dict/data": "DictDataInput",
  "post /system/config": "ConfigInput",
  "put /system/config": "ConfigInput",
  "post /system/notice": "NoticeInput",
  "put /system/notice": "NoticeInput",
  "post /system/notice/markRead": "NoticeReadInput",
  "post /system/notice/markReadAll": "NoticeReadAllInput",
  "post /monitor/job": "JobInput",
  "put /monitor/job": "JobInput",
  "put /monitor/job/changeStatus": "IdStatusChange",
  "put /monitor/job/run": "JobRunInput",
  "put /tool/gen": "GenTableInput",
  "put /test/user/update": "SampleUserInput",
  "post /system/dataTask/user/export": "DataTaskExportInput",
  "post /business/customer": "CustomerInput",
  "put /business/customer": "CustomerInput"
};

const tableItemSchemas: Record<string, string> = {
  "/business/customer/list": "Customer",
  "/system/dataTask/list": "DataTask",
  "/system/user/list": "User",
  "/system/role/list": "Role",
  "/system/role/authUser/allocatedList": "User",
  "/system/role/authUser/unallocatedList": "User",
  "/system/post/list": "Post",
  "/system/dict/type/list": "DictType",
  "/system/dict/data/list": "DictData",
  "/system/config/list": "Config",
  "/system/notice/list": "Notice",
  "/system/notice/readUsers/list": "User",
  "/monitor/operlog/list": "OperationLog",
  "/monitor/logininfor/list": "LoginLog",
  "/monitor/online/list": "OnlineUser",
  "/monitor/job/list": "Job",
  "/monitor/jobLog/list": "JobLog",
  "/tool/gen/list": "GenTable",
  "/tool/gen/db/list": "GenTable",
  "/tool/gen/column/{tableId}": "GenTableColumn"
};

const responseDataSchemas: Record<string, string> = {
  "post /system/dataTask/user/import": "DataTask",
  "post /system/dataTask/user/export": "DataTask",
  "get /system/dataTask/{taskId}": "DataTask",
  "put /system/dataTask/{taskId}/cancel": "DataTask"
};

function componentSchemas(): Record<string, unknown> {
  const statusField = { type: "string", enum: ["0", "1"] };
  const idArray = { type: "array", items: longField() };
  return {
    AjaxResult: objectSchema({ code: { type: "integer", example: 200 }, msg: { type: "string", example: "操作成功" }, data: {} }, ["code", "msg"], true),
    TableDataInfo: objectSchema({ code: { type: "integer" }, msg: { type: "string", nullable: true }, rows: { type: "array", items: {} }, total: longField() }, ["code", "msg", "rows", "total"]),
    RuoYiError: objectSchema({ code: { type: "integer", enum: [400, 401, 403, 404, 429, 500] }, msg: { type: "string" }, data: {} }, ["code", "msg"]),
    ChunkUploadInit: objectSchema({
      originalFilename: { type: "string", minLength: 1, maxLength: 100 }, fileSize: { type: "integer", minimum: 1 },
      fileHash: { type: "string", maxLength: 128 }, contentType: { type: "string", maxLength: 255 },
      chunkSize: { type: "integer", minimum: 1048576, maximum: 52428800 }, storageFolder: { type: "string", pattern: "^upload(?:/[A-Za-z0-9_-]+){0,4}$" },
      preserveFilename: { type: "boolean", default: false }
    }, ["originalFilename", "fileSize"]),
    LoginBody: objectSchema({ username: textField(30), password: passwordField(100), code: textField(), uuid: textField() }, ["username", "password"]),
    RegisterBody: objectSchema({ username: textField(20, 2), password: passwordField(20, 5), confirmPassword: passwordField(20, 5), code: textField(), uuid: textField() }, ["username", "password"]),
    UnlockBody: objectSchema({ password: passwordField() }, ["password"]),
    ProfileInput: objectSchema({ nickName: textField(30), email: { type: "string", format: "email", maxLength: 50 }, phonenumber: textField(11), sex: { type: "string", enum: ["0", "1", "2"] } }),
    PasswordUpdate: objectSchema({ oldPassword: passwordField(), newPassword: passwordField() }, ["oldPassword", "newPassword"]),
    UserPasswordReset: objectSchema({ userId: longField(), password: passwordField() }, ["userId", "password"]),
    IdStatusChange: objectSchema({ userId: longField(), roleId: longField(), jobId: longField(), status: statusField }, ["status"], true),
    UserInput: objectSchema({
      userId: longField(),
      deptId: nullableLong(),
      userName: textField(30),
      nickName: textField(30),
      password: passwordField(),
      email: { type: "string", format: "email", maxLength: 50 },
      phonenumber: textField(11),
      sex: { type: "string", enum: ["0", "1", "2"] },
      status: statusField,
      remark: nullableText(500),
      roleIds: idArray,
      postIds: idArray
    }, ["userName"]),
    RoleInput: objectSchema({
      roleId: longField(),
      roleName: textField(30),
      roleKey: textField(100),
      roleSort: integerField(),
      dataScope: { type: "string", enum: ["1", "2", "3", "4", "5"] },
      menuCheckStrictly: { type: "boolean" },
      deptCheckStrictly: { type: "boolean" },
      status: statusField,
      remark: nullableText(500),
      menuIds: idArray,
      deptIds: idArray
    }, ["roleName", "roleKey", "roleSort"]),
    RoleDataScopeInput: objectSchema({ roleId: longField(), dataScope: { type: "string", enum: ["1", "2", "3", "4", "5"] }, deptIds: idArray }, ["roleId", "dataScope"]),
    RoleUserInput: objectSchema({ roleId: longField(), userId: longField() }, ["roleId", "userId"]),
    MenuInput: objectSchema({
      menuId: longField(), menuName: textField(50), parentId: longField(), orderNum: integerField(), path: textField(200), component: nullableText(200),
      query: nullableText(255), routeName: textField(50), isFrame: { type: "string", enum: ["0", "1"] }, isCache: { type: "string", enum: ["0", "1"] },
      menuType: { type: "string", enum: ["M", "C", "F"] }, visible: statusField, status: statusField, perms: nullableText(100), icon: textField(100), remark: nullableText(500)
    }, ["menuName", "orderNum", "menuType"]),
    DeptInput: objectSchema({
      deptId: longField(), parentId: longField(), deptName: textField(30), orderNum: integerField(), leader: nullableText(20), phone: nullableText(11),
      email: { type: "string", format: "email", maxLength: 50, nullable: true }, status: statusField
    }, ["deptName", "orderNum"]),
    SortInput: objectSchema({
      menuIds: { type: "string", description: "逗号分隔 ID" }, deptIds: { type: "string", description: "逗号分隔 ID" }, orderNums: { type: "string", description: "逗号分隔排序值" }
    }, ["orderNums"], true),
    PostInput: objectSchema({ postId: longField(), postCode: textField(64), postName: textField(50), postSort: integerField(), status: statusField, remark: nullableText(500) }, ["postCode", "postName", "postSort", "status"]),
    DictTypeInput: objectSchema({ dictId: longField(), dictName: textField(100), dictType: { type: "string", maxLength: 100, pattern: "^[a-z][a-z0-9_]*$" }, status: statusField, remark: nullableText(500) }, ["dictName", "dictType", "status"]),
    DictDataInput: objectSchema({
      dictCode: longField(), dictSort: integerField(), dictLabel: textField(100), dictValue: textField(100), dictType: textField(100), cssClass: nullableText(100),
      listClass: nullableText(100), isDefault: { type: "string", enum: ["Y", "N"] }, status: statusField, remark: nullableText(500)
    }, ["dictSort", "dictLabel", "dictValue", "dictType", "isDefault", "status"]),
    ConfigInput: objectSchema({ configId: longField(), configName: textField(100), configKey: textField(100), configValue: textField(500), configType: { type: "string", enum: ["Y", "N"] }, remark: nullableText(500) }, ["configName", "configKey", "configValue", "configType"]),
    NoticeInput: objectSchema({ noticeId: longField(), noticeTitle: textField(50), noticeType: { type: "string", enum: ["1", "2"] }, noticeContent: nullableText(), status: statusField, remark: nullableText(500) }, ["noticeTitle", "noticeType", "status"]),
    NoticeReadInput: objectSchema({ noticeId: longField() }, ["noticeId"]),
    NoticeReadAllInput: objectSchema({ ids: { type: "string", description: "逗号分隔公告 ID" } }),
    JobInput: objectSchema({
      jobId: longField(), jobName: textField(64), jobGroup: textField(64), invokeTarget: textField(500), cronExpression: textField(255),
      misfirePolicy: { type: "string", enum: ["0", "1", "2", "3"] }, concurrent: { type: "string", enum: ["0", "1"] }, status: statusField, remark: nullableText(500)
    }, ["jobName", "jobGroup", "invokeTarget", "cronExpression"]),
    JobRunInput: objectSchema({ jobId: longField(), jobGroup: textField() }, ["jobId", "jobGroup"]),
    GenTableInput: objectSchema({
      tableId: longField(), tableName: textField(200), tableComment: textField(500), className: textField(100), tplCategory: { type: "string", enum: ["crud", "tree", "sub"] },
      tplWebType: textField(30), packageName: textField(100), moduleName: textField(30), businessName: textField(30), functionName: textField(50), functionAuthor: textField(50),
      genType: { type: "string", enum: ["0", "1"] }, genPath: textField(200), columns: { type: "array", items: schemaRef("GenTableColumn") }, params: { type: "object", additionalProperties: true }
    }, ["tableId", "tableName", "tableComment", "className", "tplCategory", "tplWebType", "packageName", "moduleName", "businessName", "functionName", "functionAuthor", "columns"]),
    SampleUserInput: objectSchema({ userId: integerField(), username: nullableText(), password: nullableText(), mobile: nullableText(20) }, ["userId"]),
    CustomerInput: objectSchema({
      customerId: longField(), deptId: longField(), customerName: textField(100), contactName: nullableText(50),
      phone: nullableText(20), email: { type: "string", format: "email", maxLength: 100, nullable: true },
      status: statusField, remark: nullableText(500)
    }, ["customerName"]),
    DataTaskExportInput: objectSchema({
      userName: nullableText(30), phonenumber: nullableText(11), status: statusField, deptId: nullableLong(),
      beginTime: nullableText(), endTime: nullableText(), orderByColumn: nullableText(), isAsc: { type: "string", enum: ["asc", "desc"] }
    }),
    DataTask: objectSchema({
      taskId: { type: "string", format: "uuid" },
      taskType: { type: "string", enum: ["USER_IMPORT", "USER_EXPORT"] },
      status: { type: "string", enum: ["PENDING", "RUNNING", "SUCCEEDED", "PARTIAL", "FAILED", "CANCELLED"] },
      ownerUserId: longField(), ownerName: textField(), idempotencyKey: nullableText(100),
      inputFile: nullableText(), outputFile: nullableText(), errorFile: nullableText(),
      progress: { type: "integer", minimum: 0, maximum: 100 }, totalCount: longField(), processedCount: longField(),
      successCount: longField(), failureCount: longField(), cancelRequested: { type: "boolean" }, errorMessage: nullableText(),
      startedAt: nullableDateTime(), finishedAt: nullableDateTime(), expiresAt: nullableDateTime(), filesCleanedAt: nullableDateTime(),
      createTime: { type: "string", format: "date-time" }, updateTime: { type: "string", format: "date-time" },
      hasInputFile: { type: "boolean" }, hasOutputFile: { type: "boolean" }, hasErrorFile: { type: "boolean" }
    }, ["taskId", "taskType", "status", "ownerUserId", "ownerName", "progress", "totalCount", "processedCount", "successCount", "failureCount", "cancelRequested", "createTime", "updateTime", "hasInputFile", "hasOutputFile", "hasErrorFile"]),
    Customer: entitySchema({ customerId: "integer", deptId: "integer", customerName: "string", contactName: "string", phone: "string", email: "string", status: "string", createTime: "string" }),
    User: entitySchema({ userId: "integer", userName: "string", nickName: "string", email: "string", phonenumber: "string", sex: "string", status: "string", deptId: "integer", createTime: "string" }),
    Role: entitySchema({ roleId: "integer", roleName: "string", roleKey: "string", roleSort: "integer", dataScope: "string", status: "string", createTime: "string" }),
    Menu: entitySchema({ menuId: "integer", menuName: "string", parentId: "integer", orderNum: "integer", path: "string", component: "string", menuType: "string", perms: "string" }),
    Dept: entitySchema({ deptId: "integer", deptName: "string", parentId: "integer", ancestors: "string", orderNum: "integer", status: "string" }),
    Post: entitySchema({ postId: "integer", postCode: "string", postName: "string", postSort: "integer", status: "string" }),
    DictType: entitySchema({ dictId: "integer", dictName: "string", dictType: "string", status: "string" }),
    DictData: entitySchema({ dictCode: "integer", dictSort: "integer", dictLabel: "string", dictValue: "string", dictType: "string", status: "string" }),
    Config: entitySchema({ configId: "integer", configName: "string", configKey: "string", configValue: "string", configType: "string" }),
    Notice: entitySchema({ noticeId: "integer", noticeTitle: "string", noticeType: "string", noticeContent: "string", status: "string", createTime: "string" }),
    Job: entitySchema({ jobId: "integer", jobName: "string", jobGroup: "string", invokeTarget: "string", cronExpression: "string", misfirePolicy: "string", concurrent: "string", status: "string" }),
    JobLog: entitySchema({ jobLogId: "integer", jobName: "string", jobGroup: "string", invokeTarget: "string", jobMessage: "string", status: "string", exceptionInfo: "string" }),
    OperationLog: entitySchema({ operId: "integer", title: "string", businessType: "integer", operName: "string", operUrl: "string", operIp: "string", status: "integer", operTime: "string", costTime: "integer" }),
    LoginLog: entitySchema({ infoId: "integer", userName: "string", ipaddr: "string", loginLocation: "string", browser: "string", os: "string", status: "string", loginTime: "string" }),
    OnlineUser: entitySchema({ tokenId: "string", userName: "string", ipaddr: "string", loginLocation: "string", browser: "string", os: "string", loginTime: "integer" }),
    GenTable: entitySchema({ tableId: "integer", tableName: "string", tableComment: "string", className: "string", tplCategory: "string", tplWebType: "string", packageName: "string", moduleName: "string", businessName: "string", functionName: "string" }),
    GenTableColumn: entitySchema({ columnId: "integer", tableId: "integer", columnName: "string", columnComment: "string", columnType: "string", javaType: "string", javaField: "string", isPk: "string", isIncrement: "string", isRequired: "string", isInsert: "string", isEdit: "string", isList: "string", isQuery: "string", queryType: "string", htmlType: "string", dictType: "string", sort: "integer" })
  };
}

function normalizedPath(path: string): string { return path.length > 1 ? path.replace(/\/$/, "") : path; }
function schemaRef(name: string): Record<string, unknown> { return { $ref: `#/components/schemas/${name}` }; }
function typedTable(itemSchema: string): Record<string, unknown> {
  return { allOf: [schemaRef("TableDataInfo"), { type: "object", properties: { rows: { type: "array", items: schemaRef(itemSchema) } } }] };
}
function ajaxWithData(dataSchema: string): Record<string, unknown> {
  return { allOf: [schemaRef("AjaxResult"), { type: "object", properties: { data: schemaRef(dataSchema) } }] };
}
function binaryFile(): Record<string, unknown> { return { type: "string", format: "binary" }; }
function objectSchema(properties: Record<string, unknown>, required: string[] = [], additionalProperties = false): Record<string, unknown> {
  return { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties };
}
function textField(maxLength?: number, minLength?: number): Record<string, unknown> { return { type: "string", ...(maxLength ? { maxLength } : {}), ...(minLength ? { minLength } : {}) }; }
function passwordField(maxLength?: number, minLength?: number): Record<string, unknown> { return { ...textField(maxLength, minLength), format: "password" }; }
function nullableText(maxLength?: number): Record<string, unknown> { return { ...textField(maxLength), nullable: true }; }
function nullableDateTime(): Record<string, unknown> { return { type: "string", format: "date-time", nullable: true }; }
function integerField(): Record<string, unknown> { return { type: "integer", format: "int32" }; }
function longField(): Record<string, unknown> { return { type: "integer", format: "int64" }; }
function nullableLong(): Record<string, unknown> { return { ...longField(), nullable: true }; }
function q(name: string, required = false, description?: string, values?: string[]): QueryParameterSpec { return { name, required, ...(description ? { description } : {}), ...(values ? { values } : {}) }; }
function intQ(name: string, required = false): QueryParameterSpec { return { name, type: "integer", required }; }
function status(): QueryParameterSpec { return q("status", false, "0=正常，1=停用/失败", ["0", "1"]); }
function beginTime(): QueryParameterSpec { return q("params[beginTime]", false, "开始时间，格式 yyyy-MM-dd HH:mm:ss"); }
function endTime(): QueryParameterSpec { return q("params[endTime]", false, "结束时间，格式 yyyy-MM-dd HH:mm:ss"); }
function entitySchema(fields: Record<string, "integer" | "string">): Record<string, unknown> {
  return {
    type: "object",
    properties: Object.fromEntries(Object.entries(fields).map(([name, type]) => [
      name,
      type === "integer" ? longField() : { type, ...(name.endsWith("Time") ? { format: "date-time" } : {}) }
    ]))
  };
}
