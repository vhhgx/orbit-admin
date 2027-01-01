import { z } from "zod";
import type { AppDependencies, LoginUser } from "../../types.js";
import { matchesAny } from "../../middleware/permission.js";
import { workList } from "../work/service.js";
import { activeModules } from "./modules.js";

interface Result {
  label: string;
  hint: string;
  path: string;
}

export async function search(deps: AppDependencies, actor: LoginUser, input: unknown) {
  const q = z.string().trim().max(64).default("").parse(input);
  const modules = (await activeModules(deps)).filter(app =>
    ["list", "query"].every(key => matchesAny(actor.permissions, app.prefix + ":" + key))
  );
  const results: Result[] = [];
  const activity: (Result & { time: number })[] = [];
  for (const app of modules) {
    if (!app.search) continue;
    const path = (id: number) => app.path + "?record=" + id;
    if (q) {
      const records = await app.search(deps.db, actor, q);
      for (const row of records) {
        if (row.name && row.name.toLowerCase().includes(q.toLowerCase())) results.push({ label: row.name, hint: app.title, path: path(row.id) });
      }
    } else {
      const log = app.id === "customer"
        ? await deps.db("rh_customer_event").where("user_id", actor.userId).orderBy("id", "desc").limit(20)
          .select("customer_id as ref", "created_at", "action")
        : await deps.db("rh_change").where({ domain: app.id, user_id: actor.userId }).orderBy("id", "desc").limit(20)
          .select("ref", "created_at", "action");
      if (!log.length) continue;
      const rows = await app.search(deps.db, actor, "", log.map(row => Number(row.ref)));
      const seen = new Set<number>();
      for (const entry of log) {
        const id = Number(entry.ref);
        const row = rows.find(r => Number(r.id) === id);
        if (!row?.name || seen.has(id)) continue;
        seen.add(id);
        activity.push({ label: row.name, hint: app.title + " · " + entry.action, path: path(id), time: new Date(entry.created_at).getTime() });
      }
    }
  }
  const pending = await workList(deps, actor, { mode: "pending", pageSize: 6, q });
  const tasks = pending.rows.map(row => ({ label: row.name, hint: row.title + " · " + row.state, path: "/workspace/todo?work=" + row.id }));
  return { records: results.slice(0, 12), recent: activity.sort((a, b) => b.time - a.time).slice(0, 5), tasks };
}
