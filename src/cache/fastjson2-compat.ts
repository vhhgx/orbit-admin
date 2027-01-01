import { AppError } from "../shared/errors.js";

const LOGIN_USER_TYPE = "com.ruoyi.common.core.domain.model.LoginUser";
const SYS_USER_TYPE = "com.ruoyi.common.core.domain.entity.SysUser";
const SYS_ROLE_TYPE = "com.ruoyi.common.core.domain.entity.SysRole";
const DICT_DATA_TYPE = "com.ruoyi.system.domain.SysDictData";

const allowedTypes = new Set([
  LOGIN_USER_TYPE,
  SYS_USER_TYPE,
  SYS_ROLE_TYPE,
  "com.ruoyi.common.core.domain.entity.SysDept",
  DICT_DATA_TYPE,
  "java.util.HashMap",
  "java.util.LinkedHashMap",
  "java.util.ArrayList",
  "java.util.HashSet",
  "java.util.Date"
]);

interface FastSet { readonly kind: "set"; readonly values: FastValue[]; }
interface FastLong { readonly kind: "long"; readonly value: number | string; }
type FastValue = null | boolean | number | string | FastSet | FastLong | FastValue[] | { [key: string]: FastValue };

export class FastJson2RedisCodec {
  constructor(private readonly writeFastJson2: boolean) {}

  encode(key: string, value: string): string {
    if (!this.writeFastJson2) return value;
    if (key.startsWith("login_tokens:")) return stringifyFast(toJavaSession(parseNodeObject(value)));
    if (key.startsWith("sys_dict:")) return stringifyFast(toJavaDictionary(JSON.parse(value) as unknown));
    if (key.startsWith("pwd_err_cnt:") || key.startsWith("rate_limit:")) return /^-?\d+$/.test(value) ? value : JSON.stringify(value);
    return JSON.stringify(value);
  }

  decode(key: string, value: string): string {
    let parsed: unknown;
    try {
      parsed = new FastJsonSubsetParser(value).parse();
    } catch (error) {
      if (looksLikeFastJson(value)) throw error;
      return value;
    }
    const safe = sanitize(parsed);
    if (key.startsWith("login_tokens:") && isRecord(safe)) return JSON.stringify(toNodeSession(safe));
    if (typeof safe === "string") return safe;
    if (typeof safe === "number" || typeof safe === "boolean") return String(safe);
    if (safe === null) return "";
    return JSON.stringify(safe);
  }
}

class FastJsonSubsetParser {
  private position = 0;
  private depth = 0;

  constructor(private readonly source: string) {
    if (Buffer.byteLength(source, "utf8") > 5 * 1024 * 1024) throw new AppError("FastJSON2缓存值超过安全限制");
  }

  parse(): unknown {
    const value = this.readValue();
    this.whitespace();
    if (this.position !== this.source.length) this.fail("存在未解析内容");
    return value;
  }

  private readValue(): unknown {
    this.whitespace();
    this.depth += 1;
    if (this.depth > 64) this.fail("嵌套层级超过安全限制");
    try {
      const character = this.source[this.position];
      if (character === '"') return this.readString();
      if (character === "{") return this.readObject();
      if (character === "[") return this.readArray("]");
      if (this.source.startsWith("Set[", this.position)) {
        this.position += 3;
        return this.readArray("]");
      }
      if (this.source.startsWith("true", this.position)) { this.position += 4; return true; }
      if (this.source.startsWith("false", this.position)) { this.position += 5; return false; }
      if (this.source.startsWith("null", this.position)) { this.position += 4; return null; }
      return this.readNumber();
    } finally {
      this.depth -= 1;
    }
  }

  private readObject(): Record<string, unknown> {
    this.position += 1;
    const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    this.whitespace();
    if (this.take("}")) return result;
    while (true) {
      this.whitespace();
      if (this.source[this.position] !== '"') this.fail("对象键必须使用双引号");
      const key = this.readString();
      if (["__proto__", "prototype", "constructor"].includes(key)) this.fail("对象键不在安全范围内");
      this.whitespace();
      if (!this.take(":")) this.fail("对象键后缺少冒号");
      result[key] = this.readValue();
      this.whitespace();
      if (this.take("}")) return result;
      if (!this.take(",")) this.fail("对象成员之间缺少逗号");
    }
  }

  private readArray(end: string): unknown[] {
    if (this.source[this.position - 1] !== "[") this.position += 1;
    const result: unknown[] = [];
    this.whitespace();
    if (this.take(end)) return result;
    while (true) {
      result.push(this.readValue());
      this.whitespace();
      if (this.take(end)) return result;
      if (!this.take(",")) this.fail("数组成员之间缺少逗号");
    }
  }

  private readString(): string {
    const start = this.position;
    this.position += 1;
    let escaped = false;
    while (this.position < this.source.length) {
      const character = this.source[this.position++]!;
      if (!escaped && character === '"') {
        try { return JSON.parse(this.source.slice(start, this.position)) as string; } catch { this.fail("字符串转义不合法"); }
      }
      if (!escaped && character.charCodeAt(0) < 0x20) this.fail("字符串包含控制字符");
      escaped = !escaped && character === "\\";
      if (character !== "\\") escaped = false;
    }
    this.fail("字符串没有结束引号");
  }

  private readNumber(): number | string {
    const match = this.source.slice(this.position).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?[LD]?/);
    if (!match?.[0]) this.fail("值不在支持的FastJSON2子集内");
    this.position += match[0].length;
    const normalized = match[0].replace(/[LD]$/i, "");
    const number = Number(normalized);
    if (!Number.isFinite(number)) this.fail("数字不合法");
    if (/L$/i.test(match[0]) && !Number.isSafeInteger(number)) return normalized;
    return number;
  }

  private whitespace(): void { while (/\s/.test(this.source[this.position] ?? "")) this.position += 1; }
  private take(value: string): boolean {
    if (!this.source.startsWith(value, this.position)) return false;
    this.position += value.length;
    return true;
  }
  private fail(message: string): never { throw new AppError(`FastJSON2缓存值不安全或格式错误：${message}`); }
}

function sanitize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitize);
  if (!isRecord(value)) return value;
  const type = value["@type"];
  if (type !== undefined && (typeof type !== "string" || !allowedTypes.has(type))) throw new AppError(`FastJSON2类型不在白名单中：${String(type)}`);
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) if (key !== "@type") result[key] = sanitize(item);
  return result;
}

function toJavaSession(value: Record<string, unknown>): FastValue {
  const user = isRecord(value.user) ? value.user : {};
  const roleKeys = array(value.roles).map(String);
  const roleIds = array(value.roleIds).map((item) => Number(item));
  const roles = roleKeys.map((roleKey, index) => ({
    "@type": SYS_ROLE_TYPE,
    roleId: long(roleIds[index] ?? 0),
    roleKey
  })) as unknown as FastValue[];
  return {
    "@type": LOGIN_USER_TYPE,
    userId: long(value.userId),
    deptId: value.deptId === null ? null : long(value.deptId),
    token: stringValue(value.token),
    loginTime: long(value.loginTime),
    expireTime: long(value.expireTime),
    ipaddr: stringValue(value.ipaddr),
    loginLocation: stringValue(value.loginLocation),
    browser: stringValue(value.browser),
    os: stringValue(value.os),
    permissions: set(array(value.permissions).map((item) => String(item))),
    user: {
      "@type": SYS_USER_TYPE,
      userId: long(user.user_id ?? user.userId),
      deptId: user.dept_id === null ? null : long(user.dept_id ?? user.deptId),
      userName: stringValue(user.user_name ?? user.userName),
      nickName: stringValue(user.nick_name ?? user.nickName),
      userType: stringValue(user.user_type ?? user.userType ?? "00"),
      email: stringValue(user.email),
      phonenumber: stringValue(user.phonenumber),
      sex: stringValue(user.sex),
      avatar: stringValue(user.avatar),
      password: stringValue(user.password),
      status: stringValue(user.status),
      delFlag: stringValue(user.del_flag ?? user.delFlag),
      loginIp: stringValue(user.login_ip ?? user.loginIp),
      loginDate: dateValue(user.login_date ?? user.loginDate),
      pwdUpdateDate: dateValue(user.pwd_update_date ?? user.pwdUpdateDate),
      createBy: stringValue(user.create_by ?? user.createBy),
      createTime: dateValue(user.create_time ?? user.createTime),
      updateBy: stringValue(user.update_by ?? user.updateBy),
      updateTime: dateValue(user.update_time ?? user.updateTime),
      remark: nullableString(user.remark),
      roles
    }
  };
}

function toNodeSession(value: Record<string, unknown>): Record<string, unknown> {
  const user = isRecord(value.user) ? value.user : {};
  const roles = array(value.roles).length ? array(value.roles).map(String) : array(user.roles).filter(isRecord).map((role) => String(role.roleKey ?? "")).filter(Boolean);
  const roleIds = array(value.roleIds).length ? array(value.roleIds).map(Number) : array(user.roles).filter(isRecord).map((role) => Number(role.roleId)).filter(Number.isFinite);
  return {
    userId: Number(value.userId),
    deptId: value.deptId === null || value.deptId === undefined ? null : Number(value.deptId),
    token: stringValue(value.token),
    loginTime: Number(value.loginTime),
    expireTime: Number(value.expireTime),
    ipaddr: stringValue(value.ipaddr),
    loginLocation: stringValue(value.loginLocation),
    browser: stringValue(value.browser),
    os: stringValue(value.os),
    permissions: array(value.permissions).map(String),
    roles,
    roleIds,
    user: javaUserToNode(user)
  };
}

function javaUserToNode(user: Record<string, unknown>): Record<string, unknown> {
  return {
    user_id: Number(user.userId ?? user.user_id), dept_id: user.deptId === null || user.dept_id === null ? null : Number(user.deptId ?? user.dept_id),
    user_name: stringValue(user.userName ?? user.user_name), nick_name: stringValue(user.nickName ?? user.nick_name),
    user_type: stringValue(user.userType ?? user.user_type ?? "00"), email: stringValue(user.email), phonenumber: stringValue(user.phonenumber),
    sex: stringValue(user.sex), avatar: stringValue(user.avatar), password: stringValue(user.password), status: stringValue(user.status),
    del_flag: stringValue(user.delFlag ?? user.del_flag), login_ip: stringValue(user.loginIp ?? user.login_ip),
    login_date: user.loginDate ?? user.login_date ?? null, pwd_update_date: user.pwdUpdateDate ?? user.pwd_update_date ?? null,
    create_by: stringValue(user.createBy ?? user.create_by), create_time: user.createTime ?? user.create_time ?? null,
    update_by: stringValue(user.updateBy ?? user.update_by), update_time: user.updateTime ?? user.update_time ?? null,
    remark: user.remark ?? null,
    dept_name: isRecord(user.dept) ? stringValue(user.dept.deptName) : stringValue(user.dept_name)
  };
}

function toJavaDictionary(value: unknown): FastValue {
  if (!Array.isArray(value)) return value as FastValue;
  return value.map((item) => {
    if (!isRecord(item)) return item as FastValue;
    const result: Record<string, FastValue> = { "@type": DICT_DATA_TYPE };
    for (const [key, field] of Object.entries(item)) {
      if (key === "dictCode" || key === "dictSort") result[key] = long(field);
      else result[key] = toFastValue(field);
    }
    return result;
  });
}

function stringifyFast(value: FastValue): string {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `[${value.map(stringifyFast).join(",")}]`;
  if (isFastSet(value)) return `Set[${value.values.map(stringifyFast).join(",")}]`;
  if (isFastLong(value)) return `${String(value.value)}L`;
  return `{${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}:${stringifyFast(item)}`).join(",")}}`;
}

function toFastValue(value: unknown): FastValue {
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number") return value;
  if (Array.isArray(value)) return value.map(toFastValue);
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toFastValue(item)]));
  return String(value);
}

function parseNodeObject(value: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(value);
  if (!isRecord(parsed)) throw new AppError("Redis结构化缓存不是对象或数组");
  return parsed;
}

function set(values: unknown[]): FastSet { return { kind: "set", values: values.map(toFastValue) }; }
function long(value: unknown): FastLong { return { kind: "long", value: typeof value === "string" && /^-?\d+$/.test(value) ? value : Number(value ?? 0) }; }
function array(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function stringValue(value: unknown): string { return value === null || value === undefined ? "" : String(value); }
function nullableString(value: unknown): string | null { return value === null || value === undefined ? null : String(value); }
function dateValue(value: unknown): FastValue { return value === null || value === undefined || value === "" ? null : value instanceof Date ? value.toISOString() : String(value); }
function isRecord(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value); }
function isFastSet(value: FastSet | FastLong | { [key: string]: FastValue }): value is FastSet { return value.kind === "set" && Array.isArray((value as FastSet).values); }
function isFastLong(value: FastSet | FastLong | { [key: string]: FastValue }): value is FastLong { return value.kind === "long" && "value" in value; }
function looksLikeFastJson(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.startsWith("{") || trimmed.startsWith("[") || trimmed.startsWith('"')
    || value.includes('"@type"') || /(?:^|[\s,:]|\[)Set\[/.test(value) || /\dL(?:\s*[,}\]])/.test(value);
}
