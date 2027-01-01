import type { Context } from "koa";
import pino from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryCache } from "../src/cache/memory-cache.js";
import { matchesAny } from "../src/middleware/permission.js";
import { cleanXss } from "../src/middleware/xss.js";
import { serializeDates } from "../src/middleware/date-serialization.js";
import { computeDataScope } from "../src/modules/auth/data-scope.js";
import { buildRouters, type MenuRow } from "../src/modules/auth/router-builder.js";
import { CacheKeys } from "../src/shared/constants.js";
import { getPage } from "../src/shared/pagination.js";
import { loadConfig } from "../src/config/env.js";
import { isInternalIp, resolveIpLocation } from "../src/shared/ip-location.js";
import { selectDatabase, withDataSource } from "../src/database/dynamic-database.js";
import type { Knex } from "knex";

describe("core authorization and security utilities", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("matches exact, segment-wildcard, and administrator permissions", () => {
    expect(matchesAny(["system:user:list"], "system:user:list")).toBe(true);
    expect(matchesAny(["system:user:*"], "system:user:remove")).toBe(true);
    expect(matchesAny(["*:*:*"], "monitor:cache:list")).toBe(true);
    expect(matchesAny(["system:role:list"], "system:user:list")).toBe(false);
  });

  it("computes all five data scopes and unions multiple roles", () => {
    const actor = { userId: 2, deptId: 105 };
    const departments = [{ deptId: 105, ancestors: "0,100,101" }, { deptId: 106, ancestors: "0,100,101,105" }];
    expect(computeDataScope([{ roleId: 1, dataScope: "1", customDeptIds: [] }], departments, actor).all).toBe(true);
    expect(computeDataScope([{ roleId: 2, dataScope: "2", customDeptIds: [103] }], departments, actor).departmentIds).toEqual([103]);
    expect(computeDataScope([{ roleId: 3, dataScope: "3", customDeptIds: [] }], departments, actor).departmentIds).toEqual([105]);
    expect(computeDataScope([{ roleId: 4, dataScope: "4", customDeptIds: [] }], departments, actor).departmentIds).toEqual([105, 106]);
    expect(computeDataScope([{ roleId: 5, dataScope: "5", customDeptIds: [] }], departments, actor)).toMatchObject({ departmentIds: [], self: true });
    expect(computeDataScope([{ roleId: 2, dataScope: "2", customDeptIds: [103] }, { roleId: 5, dataScope: "5", customDeptIds: [] }], departments, actor)).toMatchObject({ departmentIds: [103], self: true });
  });

  it("builds nested dynamic routes with visibility, cache, query, and external-link metadata", () => {
    const menus: MenuRow[] = [
      menu({ menu_id: 1, menu_name: "System", parent_id: 0, path: "system", menu_type: "M" }),
      menu({ menu_id: 2, menu_name: "Users", parent_id: 1, path: "user", component: "system/user/index", menu_type: "C", visible: "1", is_cache: 1, query: "mode=all" }),
      menu({ menu_id: 3, menu_name: "Docs", parent_id: 0, path: "https://example.com", menu_type: "M", is_frame: 0 })
    ];
    const routes = buildRouters(menus);
    expect(routes[0]).toMatchObject({ name: "System", path: "/system", component: "Layout", alwaysShow: true, redirect: "noRedirect" });
    expect(routes[0]?.children?.[0]).toMatchObject({ name: "User", hidden: true, component: "system/user/index", query: "mode=all", meta: { noCache: true } });
    expect(routes[1]?.meta.link).toBe("https://example.com");
  });

  it("preserves cache TTLs, expires entries, and exposes compatible key names", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const cache = new MemoryCache();
    await cache.set(CacheKeys.config("feature.enabled"), "true", 10);
    expect(await cache.ttl("sys_config:feature.enabled")).toBe(10);
    expect(await cache.increment("counter")).toBe(1);
    expect(await cache.keys("sys_config:*")).toEqual(["sys_config:feature.enabled"]);
    vi.setSystemTime(new Date("2026-01-01T00:00:11Z"));
    expect(await cache.get("sys_config:feature.enabled")).toBeNull();
    expect(CacheKeys.loginToken("abc")).toBe("login_tokens:abc");
  });

  it("normalizes pagination input and recursively strips executable markup", () => {
    const page = getPage({ query: { pageNum: "0", pageSize: "9999", orderByColumn: "userName", isAsc: "descending" } } as unknown as Context);
    expect(page).toEqual({ pageNum: 1, pageSize: 9999, orderByColumn: "userName", isAsc: "desc", reasonable: true });
    expect(cleanXss({ title: "safe", nested: ["<script>alert(1)</script>value", "<b>bold</b>"] })).toEqual({ title: "safe", nested: ["alert(1)value", "<b>bold</b>"] });
  });

  it("serializes Date values with the official GMT+8 Jackson format", () => {
    expect(serializeDates({ at: new Date("2026-01-02T03:04:05.900Z"), nested: [new Date("2026-01-02T16:00:00Z")] })).toEqual({
      at: "2026-01-02 11:04:05",
      nested: ["2026-01-03 00:00:00"]
    });
  });

  it("resolves IP locations with the official disabled and private-network semantics", async () => {
    const logger = pino({ level: "silent" });
    expect(isInternalIp("::ffff:172.31.2.9")).toBe(true);
    expect(isInternalIp("8.8.8.8")).toBe(false);
    expect(await resolveIpLocation(loadConfig({ NODE_ENV: "test", ADDRESS_ENABLED: "false" }), "8.8.8.8", logger)).toBe("XX XX");
    expect(await resolveIpLocation(loadConfig({ NODE_ENV: "test", ADDRESS_ENABLED: "true" }), "192.168.1.2", logger)).toBe("内网IP");
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"pro":"A","city":"B"}')));
    expect(await resolveIpLocation(loadConfig({ NODE_ENV: "test", ADDRESS_ENABLED: "true" }), "8.8.8.8", logger)).toBe("A B");
  });

  it("routes explicit slave work and falls back to the master datasource", async () => {
    const master = { name: "master" } as unknown as Knex;
    const slave = { name: "slave" } as unknown as Knex;
    expect(selectDatabase({ db: master }, "SLAVE")).toBe(master);
    expect(selectDatabase({ db: master, slaveDb: slave }, "SLAVE")).toBe(slave);
    expect(await withDataSource({ db: master, slaveDb: slave }, "SLAVE", async (db) => db === slave ? "slave" : "master")).toBe("slave");
  });
});

function menu(overrides: Partial<MenuRow> & Pick<MenuRow, "menu_id" | "menu_name" | "parent_id" | "path" | "menu_type">): MenuRow {
  return { order_num: 1, component: null, query: null, route_name: "", is_frame: 1, is_cache: 0, visible: "0", status: "0", perms: null, icon: "#", ...overrides };
}
