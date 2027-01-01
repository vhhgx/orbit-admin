import request from "supertest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { readExcel } from "../src/shared/excel.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";

describe("customer governance", () => {
  let deps: AppDependencies;
  let api: ReturnType<typeof request>;
  let admin: { Authorization: string };
  let staff: typeof admin;
  let root: string;
  const base = "/business/customer";
  const grant = async (action: string) => {
    const menu = await deps.db("sys_menu").where("perms", "business:customer:" + action).first();
    await deps.db("sys_role_menu").insert({ role_id: 2, menu_id: menu.menu_id });
  };
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "rh-governance-"));
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false", PROFILE_PATH: root });
    api = request(createApp(deps).callback());
    const auth = async (username: string) => ({ Authorization: "Bearer " + (await api.post("/login").send({ username, password: "admin123" })).body.token });
    admin = await auth("admin");
    staff = await auth("ry");
  });
  afterEach(async () => {
    await closeTestDependencies(deps);
    await rm(root, { recursive: true, force: true });
  });
  it("applies independent field rights to detail, history, filters, edits, exports and log parameters", async () => {
    const edit = (auth: typeof admin, revision = 1) => api.put(base).set(auth).send({ customerId: 2, revision, phone: "13511112222" });
    const overview = async () => (await api.get(base + "/2/overview").set(staff)).body.data;
    expect((await edit(admin)).body.code).toBe(200);
    expect((await edit(admin)).body.code).toBe(409);
    expect((await overview()).customer).not.toHaveProperty("phone");
    expect(JSON.stringify(await overview())).not.toContain("13511112222");
    expect((await api.get(base + "/list?phone=135").set(staff)).body.code).toBe(403);
    await grant("phoneMask");
    await grant("export");
    await grant("edit");
    const masked = await overview();
    expect(masked.customer.phone).toBe("135****2222");
    expect(masked.timeline[0].changes[0]).toMatchObject({ key: "phone", after: "135****2222" });
    expect((await edit(staff, 2)).body.code).toBe(403);
    await grant("phoneRead");
    const details = await overview();
    expect(details.customer.phone).toBe("13511112222");
    expect(details.customer.phoneEditable).toBe(false);
    const exported = async () => {
      const response = await api.post(base + "/export").set(staff).send({ ids: [2] }).buffer().parse((res, next) => {
        const parts: Buffer[] = [];
        res.on("data", c => parts.push(c));
        res.on("end", () => next(null, Buffer.concat(parts)));
      });
      return (await readExcel(response.body))[0];
    };
    expect(await exported()).toMatchObject({ 联系电话: "135****2222" });
    await grant("phoneExport");
    await grant("phoneEdit");
    expect(await exported()).toMatchObject({ 联系电话: "13511112222" });
    expect((await edit(staff, 2)).body.code).toBe(200);
    await deps.taskQueue.drain();
    expect(JSON.stringify(await deps.db("sys_oper_log"))).not.toContain("13511112222");
  });
  it("protects attachments and follows at the customer boundary", async () => {
    expect((await api.post(base + "/2/follow").set(staff).send({ note: "已回访" })).body.code).toBe(403);
    expect((await api.post(base + "/2/follow").set(admin).send({ note: "已联系 13511112222" })).body.code).toBe(200);
    expect((await api.get(base + "/2/overview").set(staff)).text).not.toContain("13511112222");
    const file = (await api.post(base + "/1/files").set(admin).attach("file", Buffer.from("report"), "memo.txt")).body.data;
    const url = base + "/1/files/" + file.id;
    expect((await api.get(url).set(admin)).body.toString()).toBe("report");
    expect((await api.get(url).set(staff)).body.code).not.toBe(200);
    const key = (await deps.db("rh_attachment").first()).storage_key;
    expect((await api.get("/profile/" + key)).body.code).toBe(403);
    expect((await api.get("/common/download/resource").set(staff).query({ resource: "/profile/" + key })).text || "").not.toContain("report");
  });
  it("skips a stale batch, reports partial results, idempotently commits and preserves same-name records on restore", async () => {
    const preview = async (data: object) => (await api.post(base + "/batch/preview").set(admin).send(data)).body.data;
    const run = async (id: string, rename = {}) => (await api.post(base + "/batch/commit").set(admin).send({ id, rename })).body.data;
    const plan = await preview({ action: "remove", mode: "matching" });
    expect(plan.eligible).toBe(2);
    await api.put(base).set(admin).send({ customerId: 1, revision: 1, remark: "已复核" });
    const result = await run(plan.id);
    expect(result).toMatchObject({ success: 1, skipped: 1, failed: 0 });
    expect(await run(plan.id)).toEqual(result);
    expect((await api.post(base + "/batch/commit").set(staff).send({ id: plan.id })).body.code).not.toBe(200);
    const deleted = (await api.get(base + "/recycle").set(admin)).body.rows[0];
    expect(deleted.customerId).toBe(2);
    expect((await api.post(base).set(admin).send({ customerName: deleted.customerName })).body.code).toBe(200);
    const restore = async (rename = {}) => run((await preview({ action: "restore", mode: "selected", ids: [2] })).id, rename);
    expect((await restore()).rows[0].reason).toContain("同名");
    expect((await restore({ 2: "恢复的客户" })).success).toBe(1);
    expect((await api.get(base + "/list").set(admin)).body.total).toBe(3);
  });
  it("requires a fresh revision on native generator edits", async () => {
    await deps.db.schema.createTable("demo_asset", t => { t.increments("id"); t.string("asset_name"); });
    await api.post("/tool/gen/importTable?tables=demo_asset&tplWebType=web").set(admin);
    const id = (await deps.db("gen_table").where("table_name", "demo_asset").first()).table_id;
    const { info, rows } = (await api.get("/tool/gen/" + id + "?client=atelier").set(admin)).body.data;
    const save = () => api.put("/tool/gen").set(admin).send({ ...info, functionName: "设备档案", columns: rows });
    expect((await save()).body.code).toBe(200);
    expect((await save()).body.code).toBe(409);
    expect((await api.get("/tool/gen/" + id + "?client=atelier").set(admin)).body.data.info.revision).toBe(2);
  });
});
