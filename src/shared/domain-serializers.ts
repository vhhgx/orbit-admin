import { toCamel } from "./case.js";
import { UserConstants } from "./constants.js";
import type { Knex } from "knex";

type Row = Record<string, unknown>;

function camel(row: object): Row {
  return toCamel<Row>(row);
}

function value(row: Row, key: string): unknown {
  const result = Object.prototype.hasOwnProperty.call(row, key) ? row[key] : null;
  return result === undefined ? null : result;
}

function bool(value: unknown): boolean {
  return value === true || value === 1 || value === "1";
}

function withParams(result: Row, includeParams: boolean): Row {
  if (includeParams) result.params = { "@type": "java.util.HashMap" };
  return result;
}

export function serializeRole(row: object, options: { includeParams?: boolean; flag?: boolean } = {}): Row {
  const source = camel(row);
  const roleId = value(source, "roleId");
  return withParams({
    roleId,
    admin: Number(roleId) === UserConstants.ADMIN_ROLE_ID,
    createBy: value(source, "createBy"),
    createTime: value(source, "createTime"),
    dataScope: value(source, "dataScope"),
    delFlag: value(source, "delFlag"),
    deptCheckStrictly: bool(source.deptCheckStrictly),
    deptIds: value(source, "deptIds"),
    flag: options.flag ?? bool(source.flag),
    menuCheckStrictly: bool(source.menuCheckStrictly),
    menuIds: value(source, "menuIds"),
    permissions: value(source, "permissions"),
    remark: value(source, "remark"),
    roleKey: value(source, "roleKey"),
    roleName: value(source, "roleName"),
    roleSort: value(source, "roleSort"),
    status: value(source, "status"),
    updateBy: value(source, "updateBy"),
    updateTime: value(source, "updateTime")
  }, options.includeParams ?? false);
}

export function serializeDept(row: object, options: { includeParams?: boolean; children?: Row[] } = {}): Row {
  const source = camel(row);
  return withParams({
    ancestors: value(source, "ancestors"),
    children: options.children ?? [],
    createBy: value(source, "createBy"),
    createTime: value(source, "createTime"),
    delFlag: value(source, "delFlag"),
    deptId: value(source, "deptId"),
    deptName: value(source, "deptName"),
    email: value(source, "email"),
    leader: value(source, "leader"),
    orderNum: value(source, "orderNum"),
    parentId: value(source, "parentId"),
    parentName: value(source, "parentName"),
    phone: value(source, "phone"),
    remark: value(source, "remark"),
    status: value(source, "status"),
    updateBy: value(source, "updateBy"),
    updateTime: value(source, "updateTime")
  }, options.includeParams ?? false);
}

export function serializeMenu(row: object): Row {
  const source = camel(row);
  return {
    children: [],
    component: value(source, "component"),
    ...(source.publishTarget ? { publishTarget: source.publishTarget } : {}),
    createBy: value(source, "createBy"),
    createTime: value(source, "createTime"),
    icon: value(source, "icon"),
    isCache: source.isCache === null || source.isCache === undefined ? null : String(source.isCache),
    isFrame: source.isFrame === null || source.isFrame === undefined ? null : String(source.isFrame),
    menuId: value(source, "menuId"),
    menuName: value(source, "menuName"),
    menuType: value(source, "menuType"),
    orderNum: value(source, "orderNum"),
    parentId: value(source, "parentId"),
    parentName: value(source, "parentName"),
    path: value(source, "path"),
    perms: value(source, "perms"),
    query: value(source, "query"),
    remark: value(source, "remark"),
    routeName: value(source, "routeName"),
    status: value(source, "status"),
    updateBy: value(source, "updateBy"),
    updateTime: value(source, "updateTime"),
    visible: value(source, "visible")
  };
}

export function serializePost(row: object, flag = false): Row {
  const source = camel(row);
  return {
    createBy: value(source, "createBy"),
    createTime: value(source, "createTime"),
    flag,
    postCode: value(source, "postCode"),
    postId: value(source, "postId"),
    postName: value(source, "postName"),
    postSort: value(source, "postSort"),
    remark: value(source, "remark"),
    status: value(source, "status"),
    updateBy: value(source, "updateBy"),
    updateTime: value(source, "updateTime")
  };
}

export function serializeDictData(row: object): Row {
  const source = camel(row);
  return {
    createBy: value(source, "createBy"),
    createTime: value(source, "createTime"),
    cssClass: value(source, "cssClass"),
    default: source.isDefault === "Y",
    dictCode: value(source, "dictCode"),
    dictLabel: value(source, "dictLabel"),
    dictSort: value(source, "dictSort"),
    dictType: value(source, "dictType"),
    dictValue: value(source, "dictValue"),
    isDefault: value(source, "isDefault"),
    listClass: value(source, "listClass"),
    remark: value(source, "remark"),
    status: value(source, "status"),
    updateBy: value(source, "updateBy"),
    updateTime: value(source, "updateTime")
  };
}

export function serializeDictType(row: object): Row {
  const source = camel(row);
  return {
    createBy: value(source, "createBy"),
    createTime: value(source, "createTime"),
    dictId: value(source, "dictId"),
    dictName: value(source, "dictName"),
    dictType: value(source, "dictType"),
    remark: value(source, "remark"),
    status: value(source, "status"),
    updateBy: value(source, "updateBy"),
    updateTime: value(source, "updateTime")
  };
}

export function serializeNotice(row: object): Row {
  const source = camel(row);
  return {
    createBy: value(source, "createBy"),
    createTime: value(source, "createTime"),
    isRead: bool(source.isRead),
    noticeContent: Buffer.isBuffer((row as Row).notice_content) ? ((row as Row).notice_content as Buffer).toString("utf8") : value(source, "noticeContent"),
    noticeId: value(source, "noticeId"),
    noticeTitle: value(source, "noticeTitle"),
    noticeType: value(source, "noticeType"),
    remark: value(source, "remark"),
    status: value(source, "status"),
    updateBy: value(source, "updateBy"),
    updateTime: value(source, "updateTime")
  };
}

export function serializeOperLog(row: object): Row {
  const source = camel(row);
  return {
    operId: value(source, "operId"), title: value(source, "title"), businessType: value(source, "businessType"),
    businessTypes: value(source, "businessTypes"), method: value(source, "method"), requestMethod: value(source, "requestMethod"),
    operatorType: value(source, "operatorType"), operName: value(source, "operName"), deptName: value(source, "deptName"),
    operUrl: value(source, "operUrl"), operIp: value(source, "operIp"), operLocation: value(source, "operLocation"),
    operParam: value(source, "operParam"), jsonResult: value(source, "jsonResult"), status: value(source, "status"),
    errorMsg: value(source, "errorMsg"), operTime: value(source, "operTime"), costTime: value(source, "costTime"),
    createBy: value(source, "createBy"), createTime: value(source, "createTime"), updateBy: value(source, "updateBy"),
    updateTime: value(source, "updateTime"), remark: value(source, "remark")
  };
}

export function serializeLoginInfo(row: object): Row {
  const source = camel(row);
  return {
    infoId: value(source, "infoId"), userName: value(source, "userName"), status: value(source, "status"),
    ipaddr: value(source, "ipaddr"), loginLocation: value(source, "loginLocation"), browser: value(source, "browser"),
    os: value(source, "os"), msg: value(source, "msg"), loginTime: value(source, "loginTime"),
    createBy: value(source, "createBy"), createTime: value(source, "createTime"), updateBy: value(source, "updateBy"),
    updateTime: value(source, "updateTime"), remark: value(source, "remark")
  };
}

export function serializeJobLog(row: object): Row {
  const source = camel(row);
  return {
    jobLogId: value(source, "jobLogId"), jobName: value(source, "jobName"), jobGroup: value(source, "jobGroup"),
    invokeTarget: value(source, "invokeTarget"), jobMessage: value(source, "jobMessage"), status: value(source, "status"),
    exceptionInfo: value(source, "exceptionInfo"), startTime: value(source, "startTime"), endTime: value(source, "endTime"),
    createBy: value(source, "createBy"), createTime: value(source, "createTime"), updateBy: value(source, "updateBy"),
    updateTime: value(source, "updateTime"), remark: value(source, "remark")
  };
}

export function serializeUser(
  row: object,
  options: { dept?: object | null; roles?: object[]; includeParams?: boolean } = {}
): Row {
  const source = camel(row);
  const deptId = value(source, "deptId");
  const dept = options.dept === null || deptId === null
    ? null
    : serializeDept(options.dept ?? {}, { includeParams: options.includeParams ?? false });
  const roles = (options.roles ?? []).map((role) => serializeRole(role, { includeParams: options.includeParams ?? false }));
  return withParams({
    userId: value(source, "userId"),
    admin: Number(source.userId) === UserConstants.ADMIN_ID,
    avatar: options.includeParams && source.avatar === "" ? null : value(source, "avatar"),
    createBy: value(source, "createBy"),
    createTime: value(source, "createTime"),
    delFlag: value(source, "delFlag"),
    dept,
    deptId,
    email: value(source, "email"),
    loginDate: value(source, "loginDate"),
    loginIp: value(source, "loginIp"),
    nickName: value(source, "nickName"),
    phonenumber: value(source, "phonenumber"),
    postIds: value(source, "postIds"),
    pwdUpdateDate: value(source, "pwdUpdateDate"),
    remark: value(source, "remark"),
    roleId: value(source, "roleId"),
    roleIds: value(source, "roleIds"),
    roles,
    sex: value(source, "sex"),
    status: value(source, "status"),
    updateBy: value(source, "updateBy"),
    updateTime: value(source, "updateTime"),
    userName: value(source, "userName")
  }, options.includeParams ?? false);
}

export async function serializeSessionUser(db: Knex, row: object): Promise<Row> {
  const source = camel(row);
  const deptId = source.deptId;
  const [dept, roles] = await Promise.all([
    deptId === null || deptId === undefined
      ? Promise.resolve(null)
      : db("sys_dept").select("dept_id", "parent_id", "ancestors", "dept_name", "order_num", "leader", "status")
        .where({ dept_id: deptId }).first(),
    db("sys_role as r").join("sys_user_role as ur", "ur.role_id", "r.role_id")
      .select("r.role_id", "r.role_name", "r.role_key", "r.role_sort", "r.data_scope", "r.status")
      .where("ur.user_id", Number(source.userId)).orderBy("r.role_sort")
  ]);
  return serializeUser(row, { dept: dept ?? null, roles, includeParams: true });
}
