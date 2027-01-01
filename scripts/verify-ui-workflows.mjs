import Redis from "ioredis";

const apiBase = (process.env.RUOYI_API_URL ?? "http://127.0.0.1:8081").replace(/\/$/, "");
const adminPassword = process.env.RUOYI_ADMIN_PASSWORD ?? "admin123";
const redis = new Redis({
  host: process.env.REDIS_HOST ?? "127.0.0.1",
  port: Number(process.env.REDIS_PORT ?? 6379),
  db: Number(process.env.REDIS_DB ?? 0),
  lazyConnect: true,
  maxRetriesPerRequest: 1
});

let token = "";
const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const state = {
  userId: null,
  roleId: null,
  menuId: null,
  deptId: null,
  postId: null,
  dictTypeId: null,
  dictDataId: null,
  configId: null,
  noticeId: null,
  jobId: null,
  importedGenId: null
};

try {
  token = await login("admin", adminPassword);
  await verifyIdentityAndReadContracts();
  await verifyPostWorkflow();
  await verifyRoleWorkflow();
  await verifyDepartmentWorkflow();
  await verifyMenuWorkflow();
  await verifyUserAndOnlineWorkflow();
  await verifyDictionaryWorkflow();
  await verifyConfigAndCacheWorkflow();
  await verifyNoticeWorkflow();
  await verifyJobWorkflow();
  await verifyGeneratorWorkflow();
  await verifyFileAndExportWorkflows();
  await verifyAuditWorkflows();

  await cleanup();
  await expectSuccess("/logout", { method: "POST", auth: true });
  const expired = await call("/getInfo", { auth: true });
  assert(expired.code === 401, "logout did not invalidate the active session");
  token = "";
  console.log(`Verified complete authenticated official ruoyi-ui workflows against ${apiBase}.`);
} finally {
  await cleanup();
  if (redis.status !== "end") redis.disconnect();
}

async function verifyIdentityAndReadContracts() {
  const info = await call("/getInfo", { auth: true });
  assert(info.user?.userName === "admin", "getInfo did not return the administrator");
  assert(Array.isArray(info.roles) && info.roles.includes("admin"), "getInfo administrator role mismatch");
  const routers = await call("/getRouters", { auth: true });
  assert(Array.isArray(routers.data) && routers.data.length > 0, "dynamic routers are empty");

  const tableEndpoints = [
    "/system/user/list", "/system/role/list", "/system/post/list", "/system/dict/type/list",
    "/system/dict/data/list", "/system/config/list", "/system/notice/list", "/monitor/operlog/list",
    "/monitor/logininfor/list", "/monitor/job/list", "/monitor/jobLog/list", "/tool/gen/list"
  ];
  for (const endpoint of tableEndpoints) {
    const response = await call(`${endpoint}?pageNum=1&pageSize=10`, { auth: true });
    assert(response.code === 200 && Array.isArray(response.rows) && typeof response.total === "number", `${endpoint} table response mismatch`);
  }

  for (const endpoint of ["/system/menu/list", "/system/dept/list"]) {
    const response = await call(endpoint, { auth: true });
    assert(response.code === 200 && Array.isArray(response.data), `${endpoint} list response mismatch`);
  }

  const details = [
    "/system/user/1", "/system/role/1", "/system/menu/1", "/system/dept/100", "/system/post/1",
    "/system/dict/type/1", "/system/dict/data/1", "/system/config/1", "/system/notice/1", "/monitor/job/1"
  ];
  for (const endpoint of details) {
    const response = await call(endpoint, { auth: true });
    assert(response.code === 200 && response.data && typeof response.data === "object", `${endpoint} detail response mismatch`);
  }

  const cache = await call("/monitor/cache", { auth: true });
  assert(cache.code === 200 && typeof cache.data?.info === "object" && typeof cache.data?.dbSize === "number", "cache monitor response mismatch");
  const server = await call("/monitor/server", { auth: true });
  assert(server.data?.jvm?.used !== undefined && typeof server.data?.sysFiles?.[0]?.total === "string", "server monitor response mismatch");
  const top = await call("/system/notice/listTop", { auth: true });
  assert(Array.isArray(top.data) && typeof top.unreadCount === "number", "top notice response mismatch");
}

async function verifyPostWorkflow() {
  const postCode = `ui_probe_${suffix}`;
  const postName = `UI验收岗位${suffix}`;
  await expectSuccess("/system/post", { method: "POST", auth: true, body: { postCode, postName, postSort: 99, status: "0", remark: "ui workflow verification" } });
  const list = await call(`/system/post/list?pageNum=1&pageSize=100&postCode=${encodeURIComponent(postCode)}`, { auth: true });
  const created = list.rows?.find((row) => row.postCode === postCode);
  assert(created?.postId, `created post was not returned: ${JSON.stringify(list)}`);
  state.postId = created.postId;
  await expectSuccess("/system/post", { method: "PUT", auth: true, body: { postId: created.postId, postCode, postName: `${postName}修改`, postSort: 98, status: "1", remark: "updated" } });
  const detail = await call(`/system/post/${created.postId}`, { auth: true });
  assert(detail.data?.postName === `${postName}修改` && detail.data?.status === "1", "updated post detail mismatch");
}

async function verifyRoleWorkflow() {
  const roleKey = `ui_probe_${suffix}`;
  await expectSuccess("/system/role", {
    method: "POST", auth: true,
    body: { roleName: `UI验收角色${suffix}`, roleKey, roleSort: 99, status: "0", menuIds: [] }
  });
  const list = await call(`/system/role/list?pageNum=1&pageSize=100&roleKey=${encodeURIComponent(roleKey)}`, { auth: true });
  const role = list.rows?.find((row) => row.roleKey === roleKey);
  assert(role?.roleId, "created role was not returned");
  state.roleId = role.roleId;
  await expectSuccess("/system/role", {
    method: "PUT", auth: true,
    body: { roleId: role.roleId, roleName: `UI验收角色${suffix}修改`, roleKey, roleSort: 98, status: "0", menuIds: [] }
  });
  await expectSuccess("/system/role/dataScope", { method: "PUT", auth: true, body: { roleId: role.roleId, dataScope: "2", deptIds: [105] } });
  const tree = await call(`/system/role/deptTree/${role.roleId}`, { auth: true });
  assert(tree.checkedKeys?.includes(105), "role data-scope departments were not persisted");
}

async function verifyDepartmentWorkflow() {
  const name = `UI验收部门${suffix}`;
  await expectSuccess("/system/dept", { method: "POST", auth: true, body: { parentId: 100, deptName: name, orderNum: 99, leader: "UI", status: "0" } });
  const list = await call(`/system/dept/list?deptName=${encodeURIComponent(name)}`, { auth: true });
  const dept = list.data?.find((row) => row.deptName === name);
  assert(dept?.deptId, "created department was not returned");
  state.deptId = dept.deptId;
  await expectSuccess("/system/dept", { method: "PUT", auth: true, body: { deptId: dept.deptId, parentId: 100, deptName: `${name}修改`, orderNum: 98, leader: "UI", status: "0" } });
  await expectSuccess("/system/dept/updateSort", { method: "PUT", auth: true, body: { deptIds: String(dept.deptId), orderNums: "97" } });
  const detail = await call(`/system/dept/${dept.deptId}`, { auth: true });
  assert(detail.data?.deptName === `${name}修改` && detail.data?.orderNum === 97, "department update or sort mismatch");
}

async function verifyMenuWorkflow() {
  const name = `UI验收菜单${suffix}`;
  const path = `ui-probe-${suffix}`;
  await expectSuccess("/system/menu", { method: "POST", auth: true, body: { menuName: name, parentId: 0, orderNum: 99, path, menuType: "M", icon: "tool" } });
  const list = await call(`/system/menu/list?menuName=${encodeURIComponent(name)}`, { auth: true });
  const menu = list.data?.find((row) => row.path === path);
  assert(menu?.menuId, "created menu was not returned");
  state.menuId = menu.menuId;
  await expectSuccess("/system/menu", { method: "PUT", auth: true, body: { ...menu, menuName: `${name}修改`, parentId: 0, orderNum: 98, path, menuType: "M", icon: "tool" } });
  await expectSuccess("/system/menu/updateSort", { method: "PUT", auth: true, body: { menuIds: String(menu.menuId), orderNums: "97" } });
  const tree = await call("/system/menu/treeselect", { auth: true });
  assert(findTreeNode(tree.data, menu.menuId)?.label === `${name}修改`, "menu tree did not contain the updated menu");
  const role = await call(`/system/role/${state.roleId}`, { auth: true });
  await expectSuccess("/system/role", {
    method: "PUT", auth: true,
    body: {
      roleId: state.roleId,
      roleName: `UI验收角色${suffix}修改`,
      roleKey: `ui_probe_${suffix}`,
      roleSort: 98,
      dataScope: role.data?.dataScope ?? "2",
      menuCheckStrictly: role.data?.menuCheckStrictly ?? true,
      deptCheckStrictly: role.data?.deptCheckStrictly ?? true,
      status: "0",
      menuIds: [menu.menuId],
      deptIds: []
    }
  });
  const roleMenuTree = await call(`/system/menu/roleMenuTreeselect/${state.roleId}`, { auth: true });
  assert(roleMenuTree.checkedKeys?.includes(menu.menuId), "role menu authorization was not persisted");
}

async function verifyUserAndOnlineWorkflow() {
  const userName = `ui${suffix}`.slice(0, 30);
  const initialPassword = "UiProbe123!";
  const changedPassword = "UiProbe456!";
  await expectSuccess("/system/user", {
    method: "POST", auth: true,
    body: { deptId: state.deptId, userName, nickName: `UI用户${suffix}`, password: initialPassword, email: `${userName}@example.com`, phonenumber: "13800000001", sex: "2", status: "0", roleIds: [state.roleId], postIds: [1] }
  });
  const list = await call(`/system/user/list?pageNum=1&pageSize=100&userName=${encodeURIComponent(userName)}`, { auth: true });
  const user = list.rows?.find((row) => row.userName === userName);
  assert(user?.userId, "created user was not returned");
  state.userId = user.userId;
  await expectSuccess("/system/user", {
    method: "PUT", auth: true,
    body: { userId: user.userId, deptId: state.deptId, userName, nickName: `UI用户${suffix}修改`, email: `${userName}@example.com`, phonenumber: "13800000002", sex: "1", status: "0", roleIds: [state.roleId], postIds: [1] }
  });
  const exported = await callBinary(`/system/user/export?userName=${encodeURIComponent(userName)}`, { method: "POST", auth: true });
  assert(exported.bytes[0] === 0x50 && exported.bytes[1] === 0x4b, "user export was not an XLSX archive");
  const importForm = new FormData();
  importForm.append("file", new Blob([exported.bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `users-${suffix}.xlsx`);
  importForm.append("updateSupport", "true");
  const imported = await callMultipart("/system/user/importData", importForm);
  assert(imported.code === 200 && imported.msg?.includes("成功"), `user import workflow failed: ${JSON.stringify(imported)}`);
  await expectSuccess("/system/user/resetPwd", { method: "PUT", auth: true, body: { userId: user.userId, password: changedPassword } });
  const authRoles = await call(`/system/user/authRole/${user.userId}`, { auth: true });
  assert(authRoles.user?.userId === user.userId, "user role detail mismatch");
  await expectSuccess(`/system/user/authRole?userId=${user.userId}&roleIds=${state.roleId}`, { method: "PUT", auth: true });

  const secondaryToken = await login(userName, changedPassword);
  const online = await call(`/monitor/online/list?userName=${encodeURIComponent(userName)}`, { auth: true });
  const session = online.rows?.find((row) => row.userName === userName);
  assert(session?.tokenId, "secondary user session was not listed online");
  await expectSuccess(`/monitor/online/${encodeURIComponent(session.tokenId)}`, { method: "DELETE", auth: true });
  const forced = await call("/getInfo", { authToken: secondaryToken });
  assert(forced.code === 401, "forced logout did not invalidate the secondary session");
}

async function verifyDictionaryWorkflow() {
  const dictType = `ui_probe_${suffix}`;
  await expectSuccess("/system/dict/type", { method: "POST", auth: true, body: { dictName: `UI字典${suffix}`, dictType, status: "0" } });
  const types = await call(`/system/dict/type/list?pageNum=1&pageSize=100&dictType=${encodeURIComponent(dictType)}`, { auth: true });
  const type = types.rows?.find((row) => row.dictType === dictType);
  assert(type?.dictId, "created dictionary type was not returned");
  state.dictTypeId = type.dictId;
  await expectSuccess("/system/dict/data", { method: "POST", auth: true, body: { dictSort: 1, dictLabel: "UI选项", dictValue: "ui", dictType, isDefault: "N", status: "0" } });
  const data = await call(`/system/dict/data/list?pageNum=1&pageSize=100&dictType=${encodeURIComponent(dictType)}`, { auth: true });
  const item = data.rows?.find((row) => row.dictValue === "ui");
  assert(item?.dictCode, "created dictionary data was not returned");
  state.dictDataId = item.dictCode;
  await expectSuccess("/system/dict/data", { method: "PUT", auth: true, body: { ...item, dictLabel: "UI选项修改", dictSort: 2, isDefault: "Y", status: "0" } });
  const cached = await call(`/system/dict/data/type/${encodeURIComponent(dictType)}`, { auth: true });
  assert(cached.data?.some((row) => row.dictLabel === "UI选项修改"), "dictionary cache did not reflect the update");
}

async function verifyConfigAndCacheWorkflow() {
  const configKey = `ui.probe.${suffix}`;
  await expectSuccess("/system/config", { method: "POST", auth: true, body: { configName: `UI参数${suffix}`, configKey, configValue: "one", configType: "N" } });
  const list = await call(`/system/config/list?pageNum=1&pageSize=100&configKey=${encodeURIComponent(configKey)}`, { auth: true });
  const config = list.rows?.find((row) => row.configKey === configKey);
  assert(config?.configId, "created config was not returned");
  state.configId = config.configId;
  assert((await call(`/system/config/configKey/${encodeURIComponent(configKey)}`, { auth: true })).msg === "one", "config value lookup mismatch");
  await expectSuccess("/system/config", { method: "PUT", auth: true, body: { ...config, configName: `UI参数${suffix}修改`, configValue: "two", configType: "N" } });
  assert((await call(`/system/config/configKey/${encodeURIComponent(configKey)}`, { auth: true })).msg === "two", "config cache did not reflect the update");
  const keys = await call("/monitor/cache/getKeys/sys_config", { auth: true });
  assert(keys.data?.some((key) => key === `sys_config:${configKey}`), "config cache key was not visible in cache monitor");
  await expectSuccess(`/monitor/cache/clearCacheKey/${encodeURIComponent(`sys_config:${configKey}`)}`, { method: "DELETE", auth: true });
  assert((await call(`/system/config/configKey/${encodeURIComponent(configKey)}`, { auth: true })).msg === "two", "config did not reload after cache-key deletion");
}

async function verifyNoticeWorkflow() {
  const title = `UI公告${suffix}`;
  await expectSuccess("/system/notice", { method: "POST", auth: true, body: { noticeTitle: title, noticeType: "1", noticeContent: "UI workflow", status: "0" } });
  const list = await call(`/system/notice/list?pageNum=1&pageSize=100&noticeTitle=${encodeURIComponent(title)}`, { auth: true });
  const notice = list.rows?.find((row) => row.noticeTitle === title);
  assert(notice?.noticeId, "created notice was not returned");
  state.noticeId = notice.noticeId;
  await expectSuccess("/system/notice", { method: "PUT", auth: true, body: { ...notice, noticeTitle: `${title}修改`, noticeType: "1", noticeContent: "updated", status: "0" } });
  await expectSuccess("/system/notice/markRead", { method: "POST", auth: true, body: { noticeId: notice.noticeId } });
  const readers = await call(`/system/notice/readUsers/list?pageNum=1&pageSize=10&noticeId=${notice.noticeId}`, { auth: true });
  assert(readers.rows?.some((row) => row.userName === "admin"), "notice read-user workflow mismatch");
}

async function verifyJobWorkflow() {
  const jobName = `UI任务${suffix}`;
  await expectSuccess("/monitor/job", {
    method: "POST", auth: true,
    body: { jobName, jobGroup: "DEFAULT", invokeTarget: "ryTask.ryParams('ui')", cronExpression: "0 0 0 1 1 *", misfirePolicy: "3", concurrent: "1", status: "1" }
  });
  const list = await call(`/monitor/job/list?pageNum=1&pageSize=100&jobName=${encodeURIComponent(jobName)}`, { auth: true });
  const job = list.rows?.find((row) => row.jobName === jobName);
  assert(job?.jobId, "created job was not returned");
  state.jobId = job.jobId;
  await expectSuccess("/monitor/job/run", { method: "PUT", auth: true, body: { jobId: job.jobId, jobGroup: "DEFAULT" } });
  await expectSuccess("/monitor/job/changeStatus", { method: "PUT", auth: true, body: { jobId: job.jobId, status: "0" } });
  await expectSuccess("/monitor/job/changeStatus", { method: "PUT", auth: true, body: { jobId: job.jobId, status: "1" } });
  const logs = await call(`/monitor/jobLog/list?pageNum=1&pageSize=10&jobName=${encodeURIComponent(jobName)}`, { auth: true });
  assert(logs.rows?.some((row) => row.jobName === jobName && row.status === "0"), "immediate job execution log was not recorded");
}

async function verifyGeneratorWorkflow() {
  const existing = await call("/tool/gen/list?pageNum=1&pageSize=100&tableName=sys_post", { auth: true });
  let generated = existing.rows?.find((row) => row.tableName === "sys_post");
  if (!generated) {
    await expectSuccess("/tool/gen/importTable?tables=sys_post&tplWebType=element-ui", { method: "POST", auth: true });
    const imported = await call("/tool/gen/list?pageNum=1&pageSize=100&tableName=sys_post", { auth: true });
    generated = imported.rows?.find((row) => row.tableName === "sys_post");
    state.importedGenId = generated?.tableId ?? null;
  }
  assert(generated?.tableId, "generator table was not available");
  const columns = await call(`/tool/gen/column/${generated.tableId}`, { auth: true });
  assert(columns.code === 0 && columns.total > 0 && columns.rows?.some((column) => column.columnName === "post_id"), "generator column workflow mismatch");
  const detail = await call(`/tool/gen/${generated.tableId}`, { auth: true });
  assert(detail.data?.info?.tableName === "sys_post" && detail.data?.rows?.length > 0, "generator detail mismatch");
  await expectSuccess("/tool/gen", { method: "PUT", auth: true, body: { ...detail.data.info, columns: detail.data.rows } });
  const preview = await call(`/tool/gen/preview/${generated.tableId}`, { auth: true });
  const previewNames = Object.keys(preview.data ?? {});
  assert(previewNames.includes("vm/koa/routes.ts.vm") && previewNames.includes("vm/koa/repository.ts.vm"), "Node generator preview was incomplete");
  assert(!previewNames.some((name) => name.startsWith("vm/java/") || name.startsWith("vm/xml/")), "generator preview still contained Java artifacts");
  await expectSuccess("/tool/gen/synchDb/sys_post", { auth: true });
  const archive = await callBinary("/tool/gen/download/sys_post", { auth: true });
  assert(archive.bytes[0] === 0x50 && archive.bytes[1] === 0x4b, "generator download was not a ZIP archive");
}

async function verifyFileAndExportWorkflows() {
  const form = new FormData();
  form.append("file", new Blob(["ui workflow upload"], { type: "text/plain" }), `ui-${suffix}.txt`);
  const uploaded = await callMultipart("/common/upload", form);
  assert(uploaded.code === 200 && uploaded.fileName?.startsWith("/profile/upload/"), "common upload workflow failed");
  const resource = await fetch(`${apiBase}${uploaded.fileName}`);
  assert(resource.ok && await resource.text() === "ui workflow upload", "uploaded profile resource was not readable");

  const binaryEndpoints = [
    "/system/user/importTemplate", "/system/user/export", "/system/role/export", "/system/post/export",
    "/system/dict/type/export", "/system/dict/data/export", "/system/config/export",
    "/monitor/operlog/export", "/monitor/logininfor/export", "/monitor/job/export", "/monitor/jobLog/export"
  ];
  for (const endpoint of binaryEndpoints) {
    const file = await callBinary(endpoint, { method: "POST", auth: true });
    assert(file.bytes[0] === 0x50 && file.bytes[1] === 0x4b, `${endpoint} did not return an XLSX archive`);
  }
}

async function verifyAuditWorkflows() {
  const operations = await call(`/monitor/operlog/list?pageNum=1&pageSize=100&operName=admin`, { auth: true });
  assert(operations.total > 0 && operations.rows?.some((row) => row.status === 0), "operation audit logs were not recorded");
  const logins = await call(`/monitor/logininfor/list?pageNum=1&pageSize=100&userName=admin`, { auth: true });
  assert(logins.total > 0 && logins.rows?.some((row) => row.status === "0"), "login audit logs were not recorded");
}

async function cleanup() {
  if (!token) return;
  const tasks = [
    ["userId", `/system/user/${state.userId}`],
    ["jobId", `/monitor/job/${state.jobId}`],
    ["noticeId", `/system/notice/${state.noticeId}`],
    ["configId", `/system/config/${state.configId}`],
    ["dictDataId", `/system/dict/data/${state.dictDataId}`],
    ["dictTypeId", `/system/dict/type/${state.dictTypeId}`],
    ["roleId", `/system/role/${state.roleId}`],
    ["menuId", `/system/menu/${state.menuId}`],
    ["deptId", `/system/dept/${state.deptId}`],
    ["postId", `/system/post/${state.postId}`],
    ["importedGenId", `/tool/gen/${state.importedGenId}`]
  ];
  for (const [key, path] of tasks) {
    if (!state[key]) continue;
    try { await call(path, { method: "DELETE", auth: true }); } catch { /* preserve the original verification failure */ }
    state[key] = null;
  }
}

async function login(username, password) {
  const captcha = await call("/captchaImage");
  const body = { username, password };
  if (captcha.captchaEnabled !== false) {
    if (redis.status === "wait") await redis.connect();
    const answer = await redis.get(`captcha_codes:${captcha.uuid}`);
    assert(answer, "captcha answer was not written to Redis");
    Object.assign(body, { code: answer, uuid: captcha.uuid });
  }
  const response = await call("/login", { method: "POST", body });
  assert(typeof response.token === "string" && response.token.length > 20, `login failed for ${username}: ${JSON.stringify(response)}`);
  return response.token;
}

async function expectSuccess(path, options) {
  const response = await call(path, options);
  assert(response.code === 200, `${options.method ?? "GET"} ${path} failed: ${JSON.stringify(response)}`);
  return response;
}

async function call(path, { method = "GET", body, auth = false, authToken } = {}) {
  const headers = { Accept: "application/json" };
  const selectedToken = authToken ?? (auth ? token : "");
  if (selectedToken) headers.Authorization = `Bearer ${selectedToken}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${apiBase}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  try { return JSON.parse(text); } catch { throw new Error(`${method} ${path} returned non-JSON content: ${text.slice(0, 200)}`); }
}

async function callBinary(path, { method = "GET", auth = false } = {}) {
  const headers = {};
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${apiBase}${path}`, { method, headers });
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert(response.ok, `${method} ${path} returned HTTP ${response.status}`);
  return { response, bytes };
}

async function callMultipart(path, form) {
  const response = await fetch(`${apiBase}${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, body: form });
  const value = await response.json();
  assert(response.ok, `POST ${path} returned HTTP ${response.status}`);
  return value;
}

function findTreeNode(nodes, id) {
  for (const node of nodes ?? []) {
    if (Number(node.id) === Number(id)) return node;
    const child = findTreeNode(node.children, id);
    if (child) return child;
  }
  return null;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
