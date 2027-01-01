import { z } from "zod";
import { assertModule, modules } from "./modules.js";
import { matchesAny } from "../../middleware/permission.js";
import { ForbiddenError } from "../../shared/errors.js";
import { canCustomer } from "../business/customer.policy.js";
import type { AppDependencies, LoginUser } from "../../types.js";
import { readSetting, writeSetting } from "./shared.js";
import { ValidationError } from "../../shared/errors.js";

const safeKey = z.string().regex(/^[a-zA-Z][\w.-]{0,63}$/).refine(v => !Object.hasOwn(Object.prototype, v));
const schema = z.object({
  revision: z.number().int().nonnegative(),
  value: z.array(z.object({
    name: z.string().trim().min(1).max(30),
    filters: z.record(safeKey, z.string().max(255)),
    layout: z.object({
      hidden: z.array(safeKey).max(100),
      widths: z.record(safeKey, z.number().int().min(80).max(480)),
      pin: safeKey.or(z.literal("")),
      sort: safeKey.or(z.literal("")),
      direction: z.enum(["asc", "desc"]),
      compact: z.boolean(),
      size: z.union([z.literal(10), z.literal(20), z.literal(50), z.literal(100)])
    })
  })).max(20)
});

function key(actor: LoginUser, resource: string) {
  return "view." + actor.userId + "." + safeKey.parse(resource);
}

async function check(deps: AppDependencies, actor: LoginUser, resource: string) {
  const app = modules.find(m => m.id === resource);
  if (app) await assertModule(deps, app.id);
  const permission = app?.prefix ?? (resource === "online" ? "monitor:online" : "system:" + resource);
  if (!matchesAny(actor.permissions, permission + ":list")) throw new ForbiddenError();
}

function redact(actor: LoginUser, resource: string, views: z.infer<typeof schema>["value"]) {
  if (resource === "customer" && !canCustomer(actor, "phoneRead")) for (const view of views) delete view.filters.phone;
  return views;
}

export async function getViews(deps: AppDependencies, actor: LoginUser, resource: string) {
  await check(deps, actor, resource);
  const result = await readSetting(deps.db, key(actor, resource), [] as z.infer<typeof schema>["value"]);
  return { ...result, value: redact(actor, resource, result.value) };
}

export async function saveViews(deps: AppDependencies, actor: LoginUser, resource: string, input: unknown) {
  await check(deps, actor, resource);
  const { value, revision } = schema.parse(input);
  redact(actor, resource, value);
  if (new Set(value.map(row => row.name)).size !== value.length) throw new ValidationError("视图名称重复");
  if (JSON.stringify(value).length > 64000) throw new ValidationError("保存视图过多，请先清理旧视图");
  await writeSetting(deps.db, key(actor, resource), value, revision);
  return { value, revision: revision + 1 };
}
