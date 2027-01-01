import { describe, expect, it } from "vitest";
import { FastJson2RedisCodec } from "../src/cache/fastjson2-compat.js";

const javaSessionFixture = `{
  "@type":"com.ruoyi.common.core.domain.model.LoginUser",
  "userId":2L,
  "deptId":105L,
  "token":"fixture-token",
  "loginTime":1787380000000L,
  "expireTime":1787381800000L,
  "ipaddr":"127.0.0.1",
  "loginLocation":"内网IP",
  "browser":"Chrome",
  "os":"Linux",
  "permissions":Set["system:user:list","system:user:export"],
  "user":{
    "@type":"com.ruoyi.common.core.domain.entity.SysUser",
    "userId":2L,
    "deptId":105L,
    "userName":"ry",
    "nickName":"若依",
    "userType":"00",
    "email":"ry@qq.com",
    "phonenumber":"15666666666",
    "sex":"1",
    "avatar":"",
    "password":"hash",
    "status":"0",
    "delFlag":"0",
    "roles":[{"@type":"com.ruoyi.common.core.domain.entity.SysRole","roleId":2L,"roleKey":"common"}]
  }
}`;

describe("safe FastJSON2 Redis compatibility", () => {
  const reader = new FastJson2RedisCodec(false);
  const writer = new FastJson2RedisCodec(true);

  it("decodes quoted scalars, Long suffixes, Set syntax and whitelisted type metadata", () => {
    expect(reader.decode("sys_config:probe", '"false"')).toBe("false");
    expect(reader.decode("pwd_err_cnt:probe", "5")).toBe("5");
    const session = JSON.parse(reader.decode("login_tokens:fixture", javaSessionFixture));
    expect(session).toMatchObject({
      userId: 2, deptId: 105, token: "fixture-token", loginTime: 1787380000000,
      permissions: ["system:user:list", "system:user:export"], roles: ["common"], roleIds: [2],
      user: { user_id: 2, dept_id: 105, user_name: "ry", nick_name: "若依", del_flag: "0" }
    });
  });

  it("writes Java-readable target structures and round trips them to the Node session shape", () => {
    const session = {
      userId: 2, deptId: 105, token: "node-token", loginTime: 1787380000000, expireTime: 1787381800000,
      ipaddr: "127.0.0.1", loginLocation: "内网IP", browser: "Chrome", os: "Linux",
      permissions: ["system:user:list"], roles: ["common"], roleIds: [2],
      user: {
        user_id: 2, dept_id: 105, user_name: "ry", nick_name: "若依", user_type: "00", email: "ry@qq.com",
        phonenumber: "15666666666", sex: "1", avatar: "", password: "hash", status: "0", del_flag: "0",
        login_ip: "127.0.0.1", login_date: null, pwd_update_date: null, create_by: "admin", create_time: null,
        update_by: "", update_time: null, remark: "测试员"
      }
    };
    const encoded = writer.encode("login_tokens:node-token", JSON.stringify(session));
    expect(encoded).toContain('"@type":"com.ruoyi.common.core.domain.model.LoginUser"');
    expect(encoded).toContain('"userId":2L');
    expect(encoded).toContain('"permissions":Set["system:user:list"]');
    expect(JSON.parse(reader.decode("login_tokens:node-token", encoded))).toMatchObject(session);

    expect(writer.encode("sys_config:probe", "false")).toBe('"false"');
    expect(writer.encode("pwd_err_cnt:probe", "5")).toBe("5");
    const dictionary = writer.encode("sys_dict:probe", JSON.stringify([{ dictCode: 1, dictSort: 2, dictLabel: "正常", dictValue: "0", params: { "@type": "java.util.HashMap" } }]));
    expect(dictionary).toContain('"@type":"com.ruoyi.system.domain.SysDictData"');
    expect(dictionary).toContain('"dictCode":1L');
    expect(JSON.parse(reader.decode("sys_dict:probe", dictionary))[0]).toMatchObject({ dictCode: 1, dictLabel: "正常" });
  });

  it("rejects arbitrary types, prototype pollution, executable syntax and excessive nesting", () => {
    expect(() => reader.decode("login_tokens:x", '{"@type":"java.lang.Runtime","value":"calc"}')).toThrow("类型不在白名单");
    expect(() => reader.decode("login_tokens:x", '{"__proto__":{"polluted":true}}')).toThrow("对象键不在安全范围");
    expect(() => reader.decode("login_tokens:x", '{"@type":"com.ruoyi.common.core.domain.model.LoginUser","value":new Date(1)}')).toThrow("格式错误");
    const nested = `${"[".repeat(70)}0${"]".repeat(70)}`;
    expect(() => reader.decode("sys_dict:x", nested)).toThrow("嵌套层级超过安全限制");
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it("keeps standard JSON writes unchanged in read-only compatibility mode", () => {
    const value = JSON.stringify({ one: 1, values: ["a", "b"] });
    expect(reader.encode("custom:key", value)).toBe(value);
    expect(reader.decode("custom:key", value)).toBe(value);
    expect(reader.decode("custom:key", "legacy-plain-value")).toBe("legacy-plain-value");
  });
});
