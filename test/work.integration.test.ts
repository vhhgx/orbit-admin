import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { beforeEach, afterEach, it, describe, expect } from "vitest";
import { createApp } from "../src/app.js";
import type { AppDependencies } from "../src/types.js";
import { sweepEvents } from "../src/modules/work/events.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("business workflow, messages and scoped statistics", () => {
  let deps: AppDependencies;
  let api: ReturnType<typeof request>;
  type Auth = { Authorization: string };
  let admin: Auth, staff: Auth, reviewer: Auth;
  let mock: Server | undefined;
  const base = "/atelier/work";
  const person = async (username: string) => ({ Authorization: "Bearer " + (await api.post("/login").send({ username, password: "admin123" })).body.token });
  const submit = (module: string, data: object = {}, auth = admin) => api.post(base).set(auth).send({
    requestId: randomUUID(), module, ref: 1, revision: 1, reviewerId: 3, description: "跨团队协作", ...data
  });
  const move = (id: string, actor: Auth, revision: number, action: string, fields: object = {}) =>
    api.post(base + "/item/" + id).set(actor).send({ revision, action, ...fields });
  async function grant(module: string, keys: string[]) {
    for (const action of keys) {
      const menu = await deps.db("sys_menu").where("perms", "business:" + module + ":" + action).first();
      await deps.db("sys_role_menu").insert({ role_id: 2, menu_id: menu.menu_id }).onConflict(["role_id", "menu_id"]).ignore();
    }
  }
  beforeEach(async () => {
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    api = request(createApp(deps).callback());
    const prior = await deps.db("sys_user").where("user_id", 2).first();
    await deps.db("sys_user").insert({ ...prior, user_id: 3, user_name: "leader", nick_name: "主管", email: "", phonenumber: "" });
    await deps.db("sys_user_role").insert({ user_id: 3, role_id: 2 });
    await deps.db("sys_role").where("role_id", 2).update({ data_scope: "1" });
    await grant("customer", ["transfer", "receive", "approve"]);
    admin = await person("admin");
    staff = await person("ry");
    reviewer = await person("leader");
  });
  afterEach(async () => {
    await closeTestDependencies(deps);
    mock?.close();
    mock = undefined;
  });

  it("pages and totals 231 work items with identical timestamps without per-row lookups", async () => {
    await grant("customer", ["statistics"]);
    const lead = await person("leader");
    const at = Date.now() - 86400000;
    const tasks = Array.from({ length: 231 }, (_, i) => ({
      id: randomUUID(), module_key: "customer", ref_id: 1, ref_revision: 1, request_key: randomUUID(),
      requester_id: 1, reviewer_id: 3, recipient_id: 2, assignee_id: i < 11 ? 3 : null,
      stage: i < 11 ? "review" : "done", revision: 1, description: "派单" + i,
      due_at: at + (i < 4 ? 100 : 172800000), created_at: at, updated_at: at + 3600000, closed_at: i < 11 ? null : at + 3600000
    }));
    await deps.db.batchInsert("rh_work", tasks, 24);
    await deps.db.batchInsert("rh_work_log", tasks.map(row => ({
      work_id: row.id, revision: 1, user_id: 3, actor: "leader", action: "approve", stage: row.stage, comment: row.description, created_at: row.updated_at
    })), 24);
    await deps.db.batchInsert("rh_event", tasks.map(row => ({
      id: row.id, topic: "work.updated", work_id: row.id, revision: 1, created_at: at
    })), 24);
    await deps.db.batchInsert("rh_dispatch", tasks.map(row => ({
      id: randomUUID(), event_id: row.id, user_id: 3, channel: "inbox", status: "SENT", created_at: at, updated_at: at
    })), 24);
    await deps.taskQueue.drain();
    let queries = 0;
    const count = () => { queries++; };
    deps.db.on("query", count);
    try {
      const ids = new Set<string>();
      for (const pageNum of [1, 2, 3]) {
        queries = 0;
        const response = await api.get(base + "/list").query({ pageNum, pageSize: 100, mode: "report" }).set(lead);
        const data = response.body.data;
        expect(data).toMatchObject({ total: 231, completed: 220, open: 11, overdue: 4, avgMinutes: 60,
          workload: [{ id: 3, total: 11, overdue: 4 }] });
        for (const row of data.rows) {
          ids.add(row.id);
          expect(row.comment).toBe(row.description);
        }
        expect(queries).toBeLessThan(30);
      }
      expect(ids.size).toBe(231);
      queries = 0;
      const feed = (await api.get(base + "/messages?pageSize=20").set(lead)).body.data;
      expect(feed).toMatchObject({ total: 231, unread: 231 });
      expect(feed.rows).toHaveLength(20);
      expect(queries).toBeLessThan(30);
      const menu = await deps.db("sys_menu").where("perms", "business:customer:query").first();
      await deps.db("sys_role_menu").where({ role_id: 2, menu_id: menu.menu_id }).del();
      expect((await api.get(base + "/messages").set(lead)).body.data.total).toBe(0);
      expect((await api.get(base + "/list?mode=report").set(lead)).body.data.total).toBe(0);
    } finally { deps.db.removeListener("query", count); }
  });

  it("transfers responsibility only on acknowledged, scoped and versioned receipt, with idempotence", async () => {
    const requestId = randomUUID();
    const first = (await submit("customer", { requestId, recipientId: 2 })).body;
    expect(first.code, first.msg).toBe(200);
    const id = first.data.id;
    expect((await submit("customer", { requestId, recipientId: 2 })).body.data.id).toBe(id);
    expect((await submit("customer", { recipientId: 2 })).body.code).toBe(409);
    const record = () => deps.db("biz_customer").where("customer_id", 1).first();
    expect((await api.delete("/business/customer/1").set(admin)).body.code).toBe(409);
    expect((await api.put("/atelier/modules/customer").set(admin).send({ enabled: false })).body.code).not.toBe(200);
    expect((await move(id, staff, 1, "approve")).body.code).toBe(403);
    const actions = await Promise.all([move(id, reviewer, 1, "approve"), move(id, reviewer, 1, "approve")]);
    expect(actions.map(r => r.body.code).sort()).toEqual([200, 409]);
    expect((await record()).owner_user_id).toBe(1);
    expect((await api.get(base + "/list").set(staff)).body.data.total).toBe(1);
    expect((await move(id, staff, 2, "confirm")).body.code).toBe(200);
    expect(await record()).toMatchObject({ owner_user_id: 2, create_by_user_id: 1, dept_id: 105, revision: 2 });
    expect((await move(id, staff, 2, "confirm")).body.code).toBe(409);
    expect(await deps.db("rh_event").where("topic", "customer.transferred")).toHaveLength(1);
    expect((await api.get(base + "/list?mode=report").set(admin)).body.data).toMatchObject({ total: 1, completed: 1 });
    expect((await api.get(base + "/list?mode=report").set(staff)).body.code).toBe(403);
    expect((await api.get(base + "/list?mode=handled").set(reviewer)).body.data.total).toBe(1);
    const detail = (await api.get(base + "/item/" + id).set(staff)).body.data;
    expect(detail.history).toHaveLength(3);
    expect((await api.get(base + "/messages").set(staff)).body.data.unread).toBeGreaterThan(0);
  });

  it("rejects stale approvals and disabled recipients, supports return, resubmit and withdrawal", async () => {
    const { id } = (await submit("customer", { recipientId: 2 })).body.data;
    await deps.db("sys_user").where("user_id", 2).update({ status: "1" });
    expect((await move(id, reviewer, 1, "approve")).body.msg).toContain("停用");
    await deps.db("sys_user").where("user_id", 2).update({ status: "0" });
    await api.put("/business/customer").set(admin).send({ customerId: 1, remark: "变更" });
    expect((await move(id, reviewer, 1, "approve")).body.code).toBe(409);
    expect((await move(id, reviewer, 1, "return")).body.code).not.toBe(200);
    expect((await move(id, reviewer, 1, "return", { comment: "请更新" })).body.code).toBe(200);
    expect((await move(id, admin, 2, "resubmit")).body.code).toBe(200);
    expect((await move(id, reviewer, 3, "approve")).body.code).toBe(200);
    expect((await move(id, admin, 4, "withdraw")).body.code).toBe(200);
    expect((await deps.db("biz_customer").where("customer_id", 1).first()).owner_user_id).toBe(1);
  });
  it("searches records and actions within active permissions and rechecks deep links on revocation", async () => {
    const { id } = (await submit("customer", { recipientId: 2 })).body.data;
    const { customer_name } = await deps.db("biz_customer").where("customer_id", 1).first();
    const search = (actor: Auth, q = customer_name) => api.get("/atelier/search").set(actor).query({ q });
    const found = (await search(reviewer)).body.data;
    expect(found.tasks[0].path).toContain(id);
    expect(found.records[0]).toEqual({ label: customer_name, hint: "客户管理", path: "/business/customer?record=1" });
    expect((await search(admin, "")).body.data.recent[0].label).toBe(customer_name);
    await deps.db("sys_role_menu").where({ role_id: 2 }).whereIn("menu_id",
      deps.db("sys_menu").where("perms", "business:customer:query").select("menu_id")).delete();
    expect((await search(reviewer)).body.data).toEqual({ tasks: [], records: [], recent: [] });
    expect((await api.get(base + "/item/" + id).set(reviewer)).body.code).toBe(403);
    expect((await api.get("/business/customer/1").set(reviewer)).body.code).toBe(403);
    expect((await api.get(base + "/messages").set(reviewer)).body.data.total).toBe(0);
  });

  it("accepts, dispatches, reworks and closes a repair with one shared work history", async () => {
    await api.put("/atelier/modules/equipment").set(admin).send({ enabled: true });
    await grant("equipment", ["list", "query", "dispatch", "repair", "report", "accept"]);
    await api.post("/business/equipment").set(admin).send({ equipmentName: "空压机", assetNo: "A-123", status: "0" });
    const { id } = (await submit("equipment")).body.data;
    expect((await move(id, reviewer, 1, "intake")).body.code).toBe(200);
    expect((await move(id, reviewer, 2, "assign", { recipientId: 2 })).body.code).toBe(200);
    expect((await move(id, staff, 3, "complete", { comment: "已更换配件" })).body.code).toBe(200);
    expect((await move(id, admin, 4, "return", { comment: "还需检查漏气" })).body.code).toBe(200);
    expect((await move(id, staff, 5, "complete", { comment: "检查通过" })).body.code).toBe(200);
    expect((await move(id, admin, 6, "accept")).body.code).toBe(200);
    expect(await deps.db("rh_repair").where("work_id", id).first()).toMatchObject({ status: "done", technician_id: 2, resolution: "检查通过" });
    expect(await deps.db("rh_event").where("topic", "equipment.completed")).toHaveLength(1);
    expect((await api.put("/atelier/modules/equipment").set(admin).send({ enabled: false })).body.code).toBe(200);
    expect((await api.get(base + "/item/" + id).set(admin)).body.code).toBe(403);
  });

  it("deduplicates overdue alerts, retries callbacks using the same delivery id and stops after unsubscribe", async () => {
    const keys: string[] = [];
    mock = createServer((req, res) => {
      keys.push(String(req.headers["idempotency-key"]));
      res.writeHead(keys.length === 1 ? 503 : 204).end();
    }).listen(0, "127.0.0.1");
    await once(mock, "listening");
    const address = mock.address();
    if (!address || typeof address === "string") throw new Error("mock failed");
    deps.config.WORK_WEBHOOK_URL = "http://127.0.0.1:" + address.port;
    deps.config.WORK_WEBHOOK_SECRET = randomUUID();
    const subscribe = (enabled: boolean) => api.put(base + "/subscriptions").set(reviewer)
      .send({ topic: "work.updated", channel: "webhook", enabled });
    await subscribe(true);
    const { id } = (await submit("customer", { recipientId: 2 })).body.data;
    await deps.taskQueue.drain();
    const feed = async () => (await api.get(base + "/messages?channel=webhook").set(reviewer)).body.data.rows;
    const sent = (await feed())[0];
    expect(sent.status).toBe("FAILED");
    await api.post(base + "/messages/" + sent.id + "/retry").set(reviewer);
    await deps.taskQueue.drain();
    expect(keys).toEqual([sent.id, sent.id]);
    expect((await feed())[0].status).toBe("SENT");
    await subscribe(false);
    await deps.db("rh_work").where({ id }).update({ due_at: Date.now() - 10000 });
    await sweepEvents(deps);
    await sweepEvents(deps);
    await deps.taskQueue.drain();
    expect(await deps.db("rh_event").where({ topic: "work.overdue" })).toHaveLength(1);
    expect((await api.get(base + "/list?mode=report&state=overdue").set(admin)).body.data.workload).toMatchObject([{ id: 3, total: 1, overdue: 1 }]);
    await move(id, reviewer, 1, "approve");
    await deps.taskQueue.drain();
    expect(keys).toHaveLength(2);
  });
});
