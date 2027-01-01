import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import ExcelJS from "exceljs";
import { createHmac, randomUUID } from "node:crypto";
import { readExcel } from "../src/shared/excel.js";
import { unpackArchive, restoreCopy } from "../src/modules/delivery/archive.js";
import { openPortable } from "../src/modules/delivery/portable-db.js";
import { nextMonth } from "../src/modules/hosting/billing.js";
import { sweepEvents } from "../src/modules/work/events.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRuntime } from "../src/modules/hosting/hub.js";
import type { AppDependencies } from "../src/types.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("hosted pilot isolation and lifecycle", () => {
  let directory: string;
  let deps: AppDependencies;
  let api: ReturnType<typeof request>;
  let admin: { Authorization: string };
  const password = "testing-owner123";
  const plan = { plan: "trial", modules: ["customer", "equipment"], seats: 2, storageMb: 1, expiresAt: Date.now() + 86400000 };
  async function login(path: string, username = "admin") {
    const login = await api.post(path + "/login").send({ username, password: path ? password : "admin123" });
    expect(login.body.code, login.body.msg).toBe(200);
    return { Authorization: "Bearer " + login.body.token };
  }
  async function open(id: string, modules = plan.modules) {
    const created = await api.post("/platform/tenants").set(admin).send({ ...plan, id, modules, name: "企业" + id });
    expect(created.body.code, created.body.msg).toBe(200);
    const data = { ...created.body.data, password };
    const activated = await api.post("/platform/activate").send(data);
    expect(activated.body.code, activated.body.msg).toBe(200);
    expect((await api.post("/platform/activate").send(data)).body.code).toBe(403);
    return login("/t/" + id);
  }
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "rh-hosting-"));
    deps = await createTestDependencies({ HOSTED_ENABLED: "true", HOSTED_ROOT: join(directory, "tenants"), PROFILE_PATH: join(directory, "root"), CAPTCHA_ENABLED: "false" });
    api = request(await createRuntime(deps));
    admin = await login("");
  });
  afterEach(async () => {
    await deps.platform?.close();
    await closeTestDependencies(deps);
    await rm(directory, { recursive: true, force: true });
  });

  it("activates an invitation once under concurrent submissions and leaves only the selected workspace", async () => {
    const id = "rainier";
    const created = await api.post("/platform/tenants").set(admin).send({ ...plan, id, name: "山雨技术" });
    expect(created.body.code).toBe(200);
    const input = { ...created.body.data, password };
    const results = await Promise.all(Array.from({ length: 3 }, () => api.post("/platform/activate").send(input)));
    expect(results.filter(res => res.body.code === 200)).toHaveLength(1);
    expect(results.every(res => [200, 403, 409].includes(res.body.code))).toBe(true);
    const row = await deps.db("rh_tenant").where({ slug: id }).first();
    expect(row.status).toBe("active");
    expect(await readdir(deps.config.HOSTED_ROOT)).toEqual([row.folder]);
    await login("/t/" + id);
  });

  it("isolates identical identities, company data, files, settings and caches across restart", async () => {
    const alpha = await open("alpha");
    const beta = await open("beta", ["customer"]);
    const a = "/t/alpha", b = "/t/beta";
    for (const token of [admin, beta]) expect((await api.get(a + "/getInfo").set(token)).body.code).toBe(401);
    expect((await api.get("/getInfo").set(alpha)).body.code).toBe(401);
    expect((await api.get(b + "/business/equipment/list").set(beta)).body.code).toBe(403);
    expect((await api.get(a + "/business/equipment/list").set(alpha)).body.code).toBe(200);
    expect((await api.get(a + "/monitor/server").set(alpha)).body.code).toBe(403);
    expect((await api.get(a + "/tool/gen/list").set(alpha)).body.code).toBe(403);
    const customers = "/business/customer";
    const name = "星海科技";
    const add = (id: string, auth: typeof alpha) => api.post(id + customers).set(auth).send({ customerName: name, contactName: id.slice(-1) });
    expect((await add(a, alpha)).body.code).toBe(200);
    expect((await add(a, alpha)).body.code).not.toBe(200);
    expect((await add(b, beta)).body.code).toBe(200);
    const contact = async (id: string, auth: typeof alpha) => (await api.get(id + customers + "/list").set(auth)).body.rows[0].contactName;
    await api.put(a + customers).set(alpha).send({ customerId: 1, contactName: "甲成员" });
    expect(await contact(a, alpha)).toBe("甲成员");
    expect(await contact(b, beta)).toBe("a");
    const uploaded = (await api.post(a + "/common/upload").set(alpha).attach("file", Buffer.from("alpha"), "test.txt")).body;
    expect(uploaded.url).toContain("/t/alpha/profile/");
    expect((await api.get(a + uploaded.fileName)).body.code).toBe(401);
    expect((await api.get(b + uploaded.fileName).set(beta)).body.code).not.toBe(200);
    expect((await api.get(a + uploaded.fileName).set(alpha)).text).toBe("alpha");
    expect((await api.post(a + "/common/upload").set(alpha).attach("file", Buffer.alloc(1048576), "limit.txt")).body.code).toBe(409);
    const aDeps = deps.platform!.instance("alpha").deps;
    const bDeps = deps.platform!.instance("beta").deps;
    await aDeps.cache.set("probe", "alpha", 30);
    expect(await bDeps.cache.get("probe")).toBeFalsy();
    expect(await bDeps.db("rh_change").where({ domain: "module" })).toHaveLength(1);
    expect((await api.get(b + "/atelier/brand")).body.data.value.name).toBe("企业beta");
    await deps.platform!.close();
    await deps.platform!.initialize();
    expect((await api.get(a + "/getInfo").set(alpha)).body.code).toBe(401);
    expect(await contact(a, await login(a))).toBe("甲成员");
    expect(await contact(b, await login(b))).toBe("a");
  }, 30000);

  it("isolates imports, task artifacts, attachments, search, audit, event queues and scoped reports", async () => {
    const customer = "/business/customer";
    const work = "/atelier/work";
    const tasks = "/system/dataTask/";
    const environments = await Promise.all(["east", "west"].map(async slug => {
      const token = await open(slug);
      const prefix = "/t/" + slug;
      const tenant = deps.platform!.instance(slug).deps;
      const get = (path: string) => api.get(prefix + path).set(token);
      const post = (path: string) => api.post(prefix + path).set(token);
      const book = new ExcelJS.Workbook();
      const sheet = book.addWorksheet("企业客户");
      sheet.addRows([["客户名称", "联系人"], ["同名企业", slug], ["仅限" + slug, slug]]);
      const trial = await post(customer + "/import/preview").field({ version: "customer-v1" })
        .attach("file", Buffer.from(await book.xlsx.writeBuffer()), "试算.xlsx");
      expect(trial.body.data.counts.add).toBe(2);
      const preview = trial.body.data.id;
      return { prefix, get, post, tenant, slug, preview };
    }));
    for (const env of environments) {
      const peer = environments.find(e => e !== env)!;
      expect((await peer.post(customer + "/import/confirm").send({ id: env.preview })).body.code).not.toBe(200);
    }
    const pairs = await Promise.all(environments.map(async env => {
      const { post, get, tenant, slug } = env;
      const run = await post(customer + "/import/confirm").send({ id: env.preview });
      expect(run.body.code).toBe(200);
      await tenant.taskQueue.drain();
      expect((await get(tasks + run.body.data.taskId)).body.data.successCount).toBe(2);
      const file = (await post(customer + "/1/files").attach("file", Buffer.from("body-" + slug), "同名.txt")).body.data;
      const job = (await post(customer + "/export/task").send({ ids: [1, 2] })).body.data;
      await tenant.taskQueue.drain();
      const eq = await post("/business/equipment").send({ equipmentName: "同名设备", assetNo: slug, status: "0" });
      expect(eq.body.code).toBe(200);
      const task = (await post(work).send({
        requestId: randomUUID(), module: "equipment", ref: 1, revision: 1, description: "派单-" + slug, reviewerId: 1
      })).body.data;
      await tenant.db("rh_work").where("id", task.id).update({ due_at: Date.now() - 1 });
      const expires = tenant.enterprise!.expiresAt;
      tenant.enterprise!.expiresAt = Date.now() - 1000;
      await sweepEvents(tenant);
      expect(await tenant.db("rh_event").where("topic", "work.overdue")).toHaveLength(0);
      tenant.enterprise!.expiresAt = expires;
      await sweepEvents(tenant);
      await tenant.taskQueue.drain();
      return { ...env, workId: task.id, file: file.id, job: job.taskId };
    }));
    for (const env of pairs) {
      const peer = pairs.find(e => e !== env)!;
      const { get, tenant, slug } = env;
      const path = tasks + env.job + "/download?kind=output";
      const file = customer + "/1/files/" + env.file;
      const rows = await readExcel((await get(path)).body);
      expect(rows).toHaveLength(2);
      expect(JSON.stringify(rows)).toContain(slug);
      expect(JSON.stringify(rows)).not.toContain(peer.slug);
      expect((await peer.get(path)).body.code).not.toBe(200);
      expect((await peer.get(tasks + env.job)).body.code).not.toBe(200);
      expect((await peer.get(file)).body.code).not.toBe(200);
      expect((await get(file)).body).toEqual(Buffer.from("body-" + slug));
      expect((await get("/atelier/search").query({ q: "仅限" })).body.data.records).toMatchObject([{ label: "仅限" + slug }]);
      expect((await get(work + "/list?mode=report")).body.data).toMatchObject({ total: 1, overdue: 1, rows: [{ description: "派单-" + slug }] });
      expect((await get(work + "/messages")).text).not.toContain(peer.workId);
      expect((await get(work + "/item/" + peer.workId)).body.code).not.toBe(200);
      expect((await peer.post(work + "/item/" + env.workId).send({ action: "intake", revision: 1 })).body.code).not.toBe(200);
      expect((await get("/monitor/job/list")).body.code).toBe(403);
      expect((await get("/platform/tenants")).body.code).toBe(403);
      expect((await tenant.db("rh_event").where("topic", "work.overdue")).map(e => e.work_id)).toEqual([env.workId]);
      expect(JSON.stringify(await tenant.db("rh_customer_event"))).not.toContain(peer.slug);
      expect(await tenant.db("rh_work_log")).toHaveLength(1);
    }
    expect(await deps.db("rh_event")).toHaveLength(0);
    expect(await deps.db("sys_data_task")).toHaveLength(0);
  }, 30000);

  it("prices active seats in two isolated ledgers, reconciles signed duplicates and manually renews exactly once", async () => {
    deps.config.BILLING_WEBHOOK_SECRET = randomUUID();
    expect(new Date(nextMonth(Date.UTC(2028, 0, 31))).toISOString()).toEqual("2028-02-29T00:00:00.000Z");
    for (const slug of ["north", "south"]) {
      const company = await open(slug);
      const url = "/platform/tenants/" + slug;
      const quote = (await api.post(url + "/quote").set(admin).send({ unitCents: 1688 })).body.data;
      expect(quote.due).toBe(1688);
      const issue = () => api.post(url + "/bills").set(admin).send({ unitCents: 1688, fingerprint: quote.fingerprint });
      const id = (await issue()).body.data.id;
      expect((await issue()).body.code).toBe(409);
      const invoice = async () => (await api.get(url + "/bills").set(admin)).body.data[0];
      const event = (data: object) => api.post("/platform/billing/" + id + "/events").set(admin).send(data);
      const payment = { reference: "bank-" + slug, invoiceId: id, cents: 1600, time: Date.now() };
      const signature = createHmac("sha256", deps.config.BILLING_WEBHOOK_SECRET)
        .update(JSON.stringify([payment.time, id, payment.reference, payment.cents])).digest("hex");
      const callback = () => api.post("/platform/billing/callback").set("x-rh-signature", signature).send(payment);
      expect((await api.post("/platform/billing/callback").send(payment)).body.code).toBe(403);
      const input = await Promise.all([callback(), callback()]);
      expect(input.map(res => res.body.data.replay).sort()).toEqual([false, true]);
      const openBill = await invoice();
      expect(openBill).toMatchObject({ paid: 1600, difference: 88, status: "open", measurement: { seats: 1 }, plan: { revision: 2 } });
      expect((await event({ kind: "settle", renew: true, fingerprint: openBill.fingerprint })).body.code).toBe(409);
      expect((await event({ kind: "adjust", cents: -88, reference: "adj-" + slug, memo: "合同尾差" })).body.code).toBe(200);
      const clean = await invoice();
      expect(clean.difference).toBe(0);
      const close = () => event({ kind: "settle", renew: true, fingerprint: clean.fingerprint });
      expect((await close()).body.code).toBe(200);
      expect((await close()).body.data.replay).toBe(true);
      expect((await callback()).body.data.replay).toBe(true);
      expect(deps.platform!.instance(slug).deps.enterprise).toMatchObject({ revision: 3, expiresAt: nextMonth(plan.expiresAt) });
      const list = (await api.get("/t/" + slug + "/company/bills").set(company)).body.data;
      expect(list).toMatchObject([{ id, slug, status: "settled", due: 1600, paid: 1600 }]);
      expect(JSON.stringify(list)).not.toContain("bank-");
      expect(JSON.stringify(list)).not.toContain("合同尾差");
      expect((await api.get(url + "/bills").set(company)).body.code).toBe(401);
    }
  }, 30000);

  it("exports one enterprise during read-only handover and restores it independently of its peer", async () => {
    const first = await open("groupa");
    const other = await open("groupb");
    for (const [url, token, customerName] of [["/t/groupa", first, "集团甲独立客户"], ["/t/groupb", other, "集团乙独立客户"]] as const) {
      expect((await api.post(url + "/business/customer").set(token).send({ customerName })).body.code).toBe(200);
      await api.post(url + "/business/customer/1/files").set(token).attach("file", Buffer.from(customerName), "note.txt");
    }
    await api.put("/platform/tenants/groupa").set(admin).send({ ...plan, status: "handover", revision: 2 });
    const root = "/t/groupa/atelier/release";
    const inventory = (await api.get(root).set(first)).body.data;
    expect(inventory.checks).toContainEqual(expect.objectContaining({ name: "企业文件与归档空间", detail: expect.stringContaining("/ 1 MiB") }));
    expect(JSON.stringify(inventory.checks)).not.toContain("GiB");
    const res = await api.post(root + "/backup").set(first);
    expect(res.body.code, res.body.msg).toBe(200);
    const { id } = res.body.data;
    expect(res.body.data).toMatchObject({ scope: "groupa", attachments: 1, records: { customer: 1 }, custom: 0 });
    expect((await api.get(root + "/" + id + "/download").set(admin)).body.code).toBe(401);
    expect((await api.get("/t/groupb/atelier/release/" + id + "/download").set(other)).body.code).not.toBe(200);
    const drill = await api.post(root + "/" + id + "/rehearse").set(first);
    expect(drill.body.data).toMatchObject({ verified: true, scope: "groupa" });
    const download = await api.get(root + "/" + id + "/download").set(first).buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on("data", (value) => chunks.push(Buffer.from(value)));
        response.on("end", () => callback(null, Buffer.concat(chunks)));
      });
    expect(download.headers["content-type"]).toContain("application/gzip");
    const tar = join(directory, "handover.tar.gz");
    await writeFile(tar, download.body);
    const folder = join(directory, "before");
    await unpackArchive(tar, folder);
    const restored = join(directory, "after");
    await restoreCopy(deps.config, folder, restored, { scope: "groupa" });
    const db = openPortable(deps.config, join(restored, "workspace.sqlite"));
    try {
      expect((await db("biz_customer")).map(x => x.customer_name)).toEqual(["集团甲独立客户"]);
      expect(await db("rh_tenant")).toHaveLength(0);
      expect(await db("rh_invitation")).toHaveLength(0);
      expect(await db("rh_attachment")).toHaveLength(1);
    } finally { await db.destroy(); }
  }, 30000);

  it("redeems one-time invitations and enforces seats, downgrade, expiry, renewal and time-boxed support", async () => {
    const owner = await open("gamma");
    const t = "/t/gamma", target = "/platform/tenants/gamma";
    const invite = async (userName: string) => (await api.post(t + "/company/invites").set(owner).send({ userName, nickName: userName, deptId: 100, roleId: 2 })).body.data;
    const accept = (token: string) => api.post(t + "/company/accept").send({ token, password });
    const { token } = await invite("member1");
    expect((await accept(token)).body.code).toBe(200);
    expect((await accept(token)).body.code).toBe(403);
    const staff = await login(t, "member1");
    expect((await api.get(t + "/company").set(staff)).body.code).toBe(403);
    const next = await invite("member2");
    expect((await accept(next.token)).body.code).toBe(409);
    const change = async (revision: number, delta: object) => (await api.put(target).set(admin).send({ ...plan, revision, status: "active", ...delta })).body;
    expect((await change(2, { expiresAt: Date.now() - 1, seats: 1 })).code).toBe(200);
    expect((await api.get(t + "/company").set(owner)).body.data.usage.overSeats).toBe(true);
    expect((await api.post(t + "/business/customer").set(owner).send({ customerName: "客户" })).body.code).toBe(403);
    expect((await api.get(t + "/business/customer/list").set(owner)).body.code).toBe(200);
    expect((await change(3, { seats: 3, modules: ["equipment"] })).code).toBe(200);
    expect((await api.get(t + "/business/customer/list").set(owner)).body.code).toBe(403);
    expect((await accept(next.token)).body.code).toBe(200);
    const inspect = () => api.get(target + "/diagnostics").set(admin);
    expect((await inspect()).body.code).toBe(403);
    await api.put(t + "/company/support").set(owner).send({ minutes: 5, revision: 0 });
    expect((await inspect()).body.data.usage.seats).toBe(3);
    await api.put(t + "/company/support").set(owner).send({ minutes: 0, revision: 1 });
    expect((await inspect()).body.code).toBe(403);
    expect((await change(4, { status: "closed" })).code).not.toBe(200);
    expect((await change(4, { status: "handover" })).code).toBe(200);
    expect((await change(5, { status: "closed" })).code).toBe(200);
    expect((await api.get(t + "/getInfo").set(owner)).body.code).toBe(404);
  }, 30000);
});
