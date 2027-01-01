import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { CacheKeys } from "../src/shared/constants.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("post, dictionary, and configuration management", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let token: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    http = request(createApp(deps).callback());
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
  });
  afterEach(async () => closeTestDependencies(deps));

  it("manages posts and prevents deleting assigned posts", async () => {
    const created = await http.post("/system/post").set(auth()).send({
      postCode: "architect", postName: "架构师", postSort: 5, status: "0", remark: "technical"
    });
    expect(created.body.code).toBe(200);
    const postId = Number((await deps.db("sys_post").where({ post_code: "architect" }).first()).post_id);
    const list = await http.get("/system/post/list?postName=架构").set(auth());
    expect(list.body).toMatchObject({ code: 200, total: 1 });
    const duplicate = await http.post("/system/post").set(auth()).send({ postCode: "architect2", postName: "架构师", postSort: 6, status: "0" });
    expect(duplicate.body.msg).toBe("新增岗位'架构师'失败，岗位名称已存在");
    const assigned = await http.delete("/system/post/1").set(auth());
    expect(assigned.body.msg).toContain("已分配,不能删除");
    expect((await http.delete(`/system/post/${postId}`).set(auth())).body.code).toBe(200);
  });

  it("sorts list queries only by whitelisted columns", async () => {
    const ascending = await http.get("/system/post/list").query({ pageSize: 20, orderByColumn: "postName", isAsc: "asc" }).set(auth());
    const descending = await http.get("/system/post/list").query({ pageSize: 20, orderByColumn: "postName", isAsc: "descending" }).set(auth());
    expect(ascending.body.rows.map((item: { postName: string }) => item.postName)).toEqual(["人力资源", "普通员工", "董事长", "项目经理"]);
    expect(descending.body.rows.map((item: { postName: string }) => item.postName)).toEqual(["项目经理", "董事长", "普通员工", "人力资源"]);

    const malicious = await http.get("/system/post/list").query({ pageSize: 20, orderByColumn: "post_sort desc; drop table sys_post", isAsc: "desc" }).set(auth());
    expect(malicious.body).toEqual({ code: 500, msg: "参数不符合规范，不能进行查询" });
    expect(Number((await deps.db("sys_post").count<{ total: number | string }>("post_id as total").first())?.total)).toBe(4);
  });

  it("matches PageHelper reasonable pagination without an invented page-size cap", async () => {
    const lastPage = await http.get("/system/post/list").query({ pageNum: 99, pageSize: 2 }).set(auth());
    expect(lastPage.body.total).toBe(4);
    expect(lastPage.body.rows).toHaveLength(2);

    const unreasonable = await http.get("/system/post/list").query({ pageNum: 99, pageSize: 2, reasonable: false }).set(auth());
    expect(unreasonable.body.rows).toEqual([]);

    const unbounded = await http.get("/system/post/list").query({ pageNum: 1, pageSize: 9999 }).set(auth());
    expect(unbounded.body.rows).toHaveLength(4);
  });

  it("keeps dictionary records and Redis cache synchronized across type renames", async () => {
    const initial = await http.get("/system/dict/data/type/sys_user_sex").set(auth());
    expect(initial.body.data.map((item: { dictLabel: string }) => item.dictLabel)).toEqual(["男", "女", "未知"]);
    expect(await deps.cache.get(CacheKeys.dict("sys_user_sex"))).not.toBeNull();

    await http.post("/system/dict/type").set(auth()).send({ dictName: "优先级", dictType: "sys_priority", status: "0" });
    const dictId = Number((await deps.db("sys_dict_type").where({ dict_type: "sys_priority" }).first()).dict_id);
    await http.post("/system/dict/data").set(auth()).send({
      dictSort: 1, dictLabel: "高", dictValue: "H", dictType: "sys_priority", cssClass: "", listClass: "danger", isDefault: "N", status: "0"
    });
    expect((await http.get("/system/dict/data/type/sys_priority").set(auth())).body.data[0].dictValue).toBe("H");

    await http.put("/system/dict/type").set(auth()).send({ dictId, dictName: "任务优先级", dictType: "sys_task_priority", status: "0" });
    expect(await deps.db("sys_dict_data").where({ dict_type: "sys_task_priority" }).first()).toBeTruthy();
    expect(await deps.cache.get(CacheKeys.dict("sys_priority"))).not.toBeNull();

    const blocked = await http.delete(`/system/dict/type/${dictId}`).set(auth());
    expect(blocked.body.msg).toContain("已分配,不能删除");
    const code = Number((await deps.db("sys_dict_data").where({ dict_type: "sys_task_priority" }).first()).dict_code);
    await http.delete(`/system/dict/data/${code}`).set(auth());
    expect((await http.delete(`/system/dict/type/${dictId}`).set(auth())).body.code).toBe(200);
  });

  it("serves public configuration values and protects built-in parameters", async () => {
    const unauthorized = await http.get("/system/config/configKey/sys.account.captchaEnabled");
    expect(unauthorized.body).toMatchObject({ code: 401 });
    const publicValue = await http.get("/system/config/configKey/sys.account.captchaEnabled").set(auth());
    expect(publicValue.body).toEqual({ code: 200, msg: "false" });
    expect(await deps.cache.get(CacheKeys.config("sys.account.captchaEnabled"))).toBe("false");

    await http.post("/system/config").set(auth()).send({
      configName: "测试开关", configKey: "feature.test.enabled", configValue: "false", configType: "N"
    });
    const row = await deps.db("sys_config").where({ config_key: "feature.test.enabled" }).first();
    await http.put("/system/config").set(auth()).send({
      configId: Number(row.config_id), configName: "测试开关", configKey: "feature.test.enabled", configValue: "true", configType: "N"
    });
    expect((await http.get("/system/config/configKey/feature.test.enabled").set(auth())).body).toEqual({ code: 200, msg: "true" });

    const builtIn = await http.delete("/system/config/1").set(auth());
    expect(builtIn.body.msg).toContain("内置参数");
    expect((await http.delete(`/system/config/${row.config_id}`).set(auth())).body.code).toBe(200);
  });

  it("includes disabled options and accepts dictionary data without a type row", async () => {
    await deps.db("sys_post").where({ post_id: 4 }).update({ status: "1" });
    await deps.db("sys_dict_type").where({ dict_id: 1 }).update({ status: "1" });
    expect((await http.get("/system/post/optionselect").set(auth())).body.data).toHaveLength(4);
    const typeCount = Number((await deps.db("sys_dict_type").count<{ total: number | string }>("dict_id as total").first())?.total);
    expect((await http.get("/system/dict/type/optionselect").set(auth())).body.data).toHaveLength(typeCount);

    const orphan = await http.post("/system/dict/data").set(auth()).send({
      dictSort: 1, dictLabel: "孤立值", dictValue: "orphan", dictType: "missing_type",
      cssClass: "", listClass: "default", isDefault: "N", status: "0"
    });
    expect(orphan.body.code).toBe(200);
    expect(await deps.db("sys_dict_data").where({ dict_type: "missing_type" }).first()).toBeTruthy();
  });

  it("preserves official sequential partial-success behavior for protected batch deletes", async () => {
    const configResponse = await http.post("/system/config").set(auth()).send({
      configName: "先删参数", configKey: "feature.delete.first", configValue: "1", configType: "N"
    });
    expect(configResponse.body.code).toBe(200);
    const configId = Number((await deps.db("sys_config").where({ config_key: "feature.delete.first" }).first()).config_id);
    const protectedConfig = await deps.db("sys_config").where({ config_id: 1 }).first();
    const configDelete = await http.delete(`/system/config/${configId},1`).set(auth());
    expect(configDelete.body.msg).toBe(`内置参数【${protectedConfig.config_key}】不能删除 `);
    expect(await deps.db("sys_config").where({ config_id: configId }).first()).toBeUndefined();
    expect(await deps.cache.get(CacheKeys.config("feature.delete.first"))).toBeNull();

    await http.post("/system/dict/type").set(auth()).send({ dictName: "先删字典", dictType: "delete_first", status: "0" });
    const dictId = Number((await deps.db("sys_dict_type").where({ dict_type: "delete_first" }).first()).dict_id);
    const dictDelete = await http.delete(`/system/dict/type/${dictId},1`).set(auth());
    expect(dictDelete.body.msg).toContain("已分配,不能删除");
    expect(await deps.db("sys_dict_type").where({ dict_id: dictId }).first()).toBeUndefined();
  });
});
