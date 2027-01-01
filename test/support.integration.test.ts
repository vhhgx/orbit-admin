import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import type { AppDependencies } from "../src/types.js";
import { version } from "../src/shared/release.js";
import { checksum } from "../src/modules/delivery/files.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("on-site support and optional offline service", () => {
  const key = generateKeyPairSync("ed25519");
  const optional = resolve("packages/support-pro");
  let component: string;
  const base = "/atelier/support";
  let root: string;
  let deps: AppDependencies;
  let api: ReturnType<typeof request>;
  let admin: { Authorization: string };
  let id: string;
  let release: string;
  const login = async (username: string) => ({ Authorization: "Bearer " + (await api.post("/login").send({ username, password: "admin123" })).body.token });
  const get = (path = "") => api.get(base + path).set(admin);
  const post = (path: string, data: object = {}) => api.post(base + path).set(admin).send(data);
  function signed(doc: object) {
    const data = Buffer.from(JSON.stringify(doc));
    return { payload: data.toString("base64url"), signature: sign(null, data, key.privateKey).toString("base64url") };
  }
  function terms(more = {}) {
    return { format: "orbit-admin-support/1", holder: "测试机构", contract: "本地试用", deployment: id,
      component: "support-analysis", issuedAt: Date.now() - 86400000, supportUntil: Date.now() + 86400000,
      updatesUntil: Date.now() + 86400000, responseHours: { P1: 2, P2: 8, P3: 24 }, supportedReleases: [release], ...more };
  }
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "rh-service-"));
    const pub = join(root, "public.pem");
    await writeFile(pub, key.publicKey.export({ type: "spki", format: "pem" }));
    component = optional;
    // The independent developer bundle has no commercial add-on. Use a contract fixture there.
    if (!existsSync(join(component, "support-analysis.mjs"))) {
      component = join(root, "sample");
      await mkdir(component);
      await writeFile(join(component, "support-analysis.mjs"), `
        export const manifest = { component: "support-analysis", version: "0.1.0",
          releasedAt: 1, core: ["0.6"], changes: "extension compatibility fixture" };
        export const analyse = ({ tickets }) => ({ groups: ["P1", "P2", "P3"].map(priority => {
          const rows = tickets.filter(t => t.priority === priority);
          const covered = rows.filter(t => t.due !== null);
          const onTime = covered.filter(t => t.replied && t.replied <= t.due).length;
          return { priority, total: rows.length, covered: covered.length, onTime,
            onTimePercent: onTime * 100 / covered.length, open: rows.filter(t => t.status !== "closed").length };
        }) });
      `);
    }
    release = await checksum(join(component, "support-analysis.mjs"));
    deps = await createTestDependencies({
      PROFILE_PATH: join(root, "uploads"), RELEASE_ROOT: join(root, "backups"),
      CAPTCHA_ENABLED: "false", SUPPORT_COMPONENT_PATH: component, SUPPORT_PUBLIC_KEY_FILE: pub
    });
    api = request(createApp(deps).callback());
    admin = await login("admin");
    id = (await post("/enroll")).body.data;
  });
  afterEach(async () => {
    await closeTestDependencies(deps);
    await rm(root, { recursive: true, force: true });
  });

  it("keeps caller identities, file names, URLs, raw errors and business details out of diagnostics", async () => {
    const member = await login("ry");
    const sensitive = "CONFIDENTIAL-13788880000";
    const failure = await api.post(base + "/tickets?query=" + sensitive).set(member).set("x-request-id", sensitive).send({ summary: sensitive });
    const id = failure.headers["x-request-id"];
    expect(id).toMatch(/^[a-f0-9-]{36}$/);
    expect(failure.body.code).toBe(403);
    expect((await api.get(base + "/diagnostics").set(member)).body.code).toBe(403);
    const data = (await get("/diagnostics?id=" + id)).body.data;
    expect(data.failure).toMatchObject({ id, area: "atelier/support", code: 403, version, method: "POST" });
    const text = JSON.stringify(data);
    for (const blocked of [sensitive, admin.Authorization, root, "password", "token", "\"admin\"", "工单", "企业主管理员"]) expect(text).not.toContain(blocked);
    expect((await deps.db("rh_failure").where({ id }).first()).id).toBe(id);
    expect((await get("/diagnostics?id=" + randomUUID())).body.code).toBe(404);
    expect((await get("/analysis")).body.code).toBe(403);
    expect((await post("/acceptance", { project: "演练", owner: "验收人", login: true, workflow: true, permissions: true, backup: true })).body.msg).toContain("演练");
  });

  it("prevents a new acceptance report from relying on a prior version or missing archive", async () => {
    const data = { project: "现场安装", owner: "验收人", login: true, workflow: true, permissions: true, backup: true };
    const item = (await api.post("/atelier/release/backup").set(admin)).body.data;
    const drill = await api.post("/atelier/release/" + item.id + "/rehearse").set(admin);
    expect(drill.body.data.verified).toBe(true);
    expect((await post("/acceptance", data)).body.data.rehearsal.archive).toBe(item.id);
    await deps.db("rh_change").where("ref", item.id).update({ summary: "0.5.0" });
    expect((await post("/acceptance", data)).body.msg).toContain("当前版本");
    await deps.db("rh_change").where("ref", item.id).update({ summary: version });
    await rm(join(deps.config.RELEASE_ROOT, item.id, "manifest.json"));
    expect((await post("/acceptance", data)).body.msg).toContain("已失效");
    expect(await deps.db("rh_acceptance")).toHaveLength(1);
  });

  it("accepts a signed product only for its deployment and preserves the purchased build after maintenance expires", async () => {
    expect((await post("/enroll")).body.data).toBe(id);
    const stale = terms({ supportUntil: Date.now() - 5000, updatesUntil: Date.now() - 5000 });
    const wrong = signed({ ...stale, deployment: randomUUID() });
    expect((await post("/license", { file: wrong, revision: 0 })).body.msg).toContain("当前部署");
    expect((await post("/license", { file: { ...wrong, payload: signed(stale).payload }, revision: 0 })).body.msg).toContain("签名");
    const valid = (await post("/license", { file: signed(stale), revision: 0 })).body;
    expect(valid.data, valid.msg).toMatchObject({ active: true, support: false, updates: false, terms: { holder: "测试机构" } });
    const ticket = await post("/tickets", { summary: "文档问题", priority: "P2", message: "本机问题" });
    expect(ticket.body.code).toBe(200);
    expect((await get()).body.data.tickets[0].due).toBeNull();
    expect((await get("/analysis")).body.data.groups[1]).toMatchObject({ priority: "P2", total: 1, covered: 0 });
    expect((await post("/license", { file: signed(terms({ supportedReleases: ["a".repeat(64)] })), revision: 1 })).body.msg).toContain("已购");
    deps.config.SUPPORT_COMPONENT_PATH = root;
    await writeFile(join(root, "support-analysis.mjs"), "throw new Error('unapproved')");
    const plan = (await get()).body.data.plan;
    expect(plan.active).toBe(false);
    expect(plan.message).toContain("未列入授权");
    expect((await get()).body.data.total).toBe(1);
  });

  it("validates offline progress receipts, rejects replays, records deadlines and closes after acceptance", async () => {
    const activated = (await post("/license", { file: signed(terms()), revision: 0 })).body;
    expect(activated.data, activated.msg).toMatchObject({ active: true, support: true, updates: true });
    const ticket = (await post("/tickets", { summary: "导入失败", priority: "P1", message: "核对字段" })).body.data.id;
    const prefix = "/tickets/" + ticket;
    const item = (await get()).body.data.tickets[0];
    expect(item.due - item.createdAt).toBe(7200000);
    const receipt = { format: "orbit-admin-receipt/1", deployment: id, ticket, revision: 1, status: "responded", message: "已收到", issuedAt: Date.now() };
    expect((await post(prefix + "/progress", { revision: 1, status: "closed", message: "跳过" })).body.code).not.toBe(200);
    expect((await post(prefix + "/receipt", signed({ ...receipt, ticket: randomUUID() }))).body.code).not.toBe(200);
    expect((await post(prefix + "/receipt", signed(receipt))).body.code).toBe(200);
    expect((await post(prefix + "/receipt", signed(receipt))).body.code).toBe(409);
    expect((await post(prefix + "/progress", { revision: 2, status: "resolved", message: "已解决" })).body.code).toBe(200);
    expect((await post(prefix + "/progress", { revision: 3, status: "closed", message: "已验收" })).body.code).toBe(200);
    const details = (await get("?status=closed")).body.data.tickets[0];
    expect(details.events).toHaveLength(4);
    expect(details.events[1].source).toBe("signed");
    expect((await get("/analysis")).body.data.groups[0]).toMatchObject({ covered: 1, onTime: 1, onTimePercent: 100, open: 0 });
  });
});
