import { randomUUID } from "node:crypto";
import request from "supertest";
import { beforeEach, afterEach, it, describe, expect } from "vitest";
import { createApp } from "../src/app.js";
import { currentActor } from "../src/modules/auth/authority.js";
import { setModule } from "../src/modules/atelier/modules.js";
import type { AppDependencies } from "../src/types.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";
import { providerFixture } from "./identity-provider.js";

describe("OpenID Connect identity, directory and handover", () => {
  let provider: Awaited<ReturnType<typeof providerFixture>>;
  let deps: AppDependencies;
  let api: ReturnType<typeof request>;
  let owner: { Authorization: string }, staff: typeof owner;
  const login = async (username: string) => ({ Authorization: "Bearer " + (await api.post("/login").send({ username, password: "admin123" })).body.token });
  const directory = "/atelier/identity";
  const sync = async (source: unknown) => {
    const plan = (await api.post(directory + "/preview").set(owner).send(source as object)).body;
    expect(plan.code, plan.msg).toBe(200);
    const result = (await api.post(directory + "/sync").set(owner).send({ source, fingerprint: plan.data.fingerprint })).body;
    expect(result.code, result.msg).toBe(200);
    return result.data;
  };
  const begin = async () => {
    const start = (await api.post("/auth/sso/start")).body;
    expect(start.code, start.msg).toBe(200);
    const { url, proof, state } = start.data;
    const response = await fetch(url, { redirect: "manual" });
    const code = new URL(response.headers.get("location")!).searchParams.get("code");
    return { state, proof, code };
  };
  const complete = (data: object) => api.post("/auth/sso/complete").send(data);
  beforeEach(async () => {
    provider = await providerFixture();
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false", ...provider.options });
    api = request(createApp(deps).callback());
    owner = await login("admin");
    staff = await login("ry");
  });
  afterEach(async () => {
    await closeTestDependencies(deps);
    provider.server.close();
  });

  it("requires explicit binding and proof, dispatches disjoint role rights, rejects replays and queues corrections", async () => {
    const { db } = deps;
    expect((await api.get(directory).set(staff)).body.code).toBe(403);
    expect((await complete(await begin())).body.msg).toContain("未绑定");
    await setModule(deps, "equipment", true, await currentActor(db, 1));
    await db("sys_role").insert({ role_id: 3, role_name: "设备观察员", role_key: "inspect", role_sort: 3, data_scope: "1", status: "0" });
    const menus = await db("sys_menu").whereIn("perms", ["business:equipment:query", "business:equipment:list"]);
    for (const menu of menus) await db("sys_role_menu").insert({ role_id: 3, menu_id: menu.menu_id });
    const first = { account: "ry", name: "企业职员", department: ["若依科技", "研发中心"], roles: ["common", "inspect"], subject: provider.subject.value };
    const source = { format: "orbit-admin-directory/1", issuer: provider.issuer, members: [first] as object[] };
    expect(await sync(source)).toEqual({ changed: 0, issues: 1 });
    const other = { ...first, account: "member2", subject: "member-78", roles: ["unknown"] };
    source.members = [{ ...first, bind: true }, other];
    expect(await sync(source)).toEqual({ changed: 1, issues: 1 });
    expect((await api.get(directory).set(owner)).body.data.issues).toMatchObject([{ account: "member2" }]);
    expect((await api.get("/getInfo").set(staff)).body.code).toBe(401);
    expect((await api.post("/login").send({ username: "ry", password: "admin123" })).body.code).not.toBe(200);
    other.roles = ["inspect"];
    expect(await sync(source)).toEqual({ changed: 1, issues: 0 });
    expect(await sync(source)).toEqual({ changed: 0, issues: 0 });
    expect((await api.get(directory).set(owner)).body.data.issues).toHaveLength(0);
    const data = await begin();
    expect((await complete({ ...data, proof: randomUUID() })).body.code).toBe(403);
    const session = (await complete(data)).body;
    expect(session.code, session.msg).toBe(200);
    const auth = { Authorization: "Bearer " + session.token };
    expect((await complete(data)).body.code).toBe(403);
    const context = (await api.get("/atelier/context").set(auth)).body.data;
    expect(context.modules).toMatchObject([{ id: "customer", roles: ["普通角色"] }, { id: "equipment", roles: ["设备观察员"] }]);
    expect((await api.get("/business/equipment/list").set(auth)).body.code).toBe(200);
    expect((await api.post("/business/equipment").set(auth).send({})).body.code).toBe(403);
    await db("sys_role_menu").where("role_id", 3).del();
    expect((await api.get("/business/equipment/list").set(auth)).body.code).toBe(403);
    expect((await api.get("/business/customer/list").set(auth)).body.code).toBe(200);
  });

  it("hands off open repairs and customers before deactivation, invalidating the previous session", async () => {
    const { db } = deps;
    await setModule(deps, "equipment", true, await currentActor(db, 1));
    const menus = await db("sys_menu").whereIn("perms", ["business:equipment:query", "business:equipment:list", "business:equipment:dispatch"]);
    for (const menu of menus) await db("sys_role_menu").insert({ role_id: 2, menu_id: menu.menu_id });
    await db("sys_role").where({ role_id: 2 }).update({ data_scope: "1" });
    const newEquipment = (await api.post("/business/equipment").set(owner).send({ equipmentName: "压缩机", assetNo: "B-123", status: "0" })).body;
    expect(newEquipment.code).toBe(200);
    const work = (await api.post("/atelier/work").set(owner).send({
      requestId: randomUUID(), ref: 1, revision: 1, module: "equipment", description: "待受理", reviewerId: 2
    })).body;
    expect(work.code, work.msg).toBe(200);
    const input = { account: "ry", successor: "admin" };
    const check = async () => (await api.post(directory + "/exit/preview").set(owner).send(input)).body.data;
    const finish = (fingerprint: string) => api.post(directory + "/exit").set(owner).send({ ...input, fingerprint });
    const plan = await check();
    expect(plan).toMatchObject({ customers: 1, pending: 1, issues: [] });
    await api.put("/business/customer").set(owner).send({ customerId: 2, remark: "更新" });
    expect((await finish(plan.fingerprint)).body.code).toBe(409);
    expect((await api.get("/getInfo").set(staff)).body.code).toBe(200);
    expect((await finish((await check()).fingerprint)).body.code).toBe(200);
    expect((await api.get("/getInfo").set(staff)).body.code).toBe(401);
    expect((await db("biz_customer").where({ customer_id: 2 }).first()).owner_user_id).toBe(1);
    expect((await db("rh_work").where({ id: work.data.id }).first()).assignee_id).toBe(1);
    expect((await api.get("/atelier/work/item/" + work.data.id).set(owner)).body.data.history[0].label).toBe("离职交接");
    await db("sys_user").where("user_id", 2).update({ status: "0" });
    expect((await api.post("/login").send({ username: "ry", password: "admin123" })).body.code).not.toBe(200);
  });
});
