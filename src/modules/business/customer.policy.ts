import type { Knex } from "knex";
import type { LoginUser } from "../../types.js";
import { matchesAny } from "../../middleware/permission.js";
import { ForbiddenError } from "../../shared/errors.js";
import { resolveDataScope, resolveDataScopes, type DataScopeResult } from "../auth/data-scope.js";
import type { Customer } from "./customer.types.js";

export const customerPermission = (action: string) => "business:customer:" + action;
export const canCustomer = (actor: LoginUser, action: string) => matchesAny(actor.permissions, customerPermission(action));

export async function customerScope(db: Knex, actor: LoginUser, action: string) {
  if (!canCustomer(actor, action)) throw new ForbiddenError("当前角色未获授权");
  return resolveDataScope(db, actor, customerPermission(action));
}

export function inScope(scope: DataScopeResult, actor: LoginUser, row: Pick<Customer, "deptId" | "ownerUserId" | "createByUserId">) {
  return scope.all || scope.departmentIds.includes(Number(row.deptId)) ||
    scope.self && Number(row.ownerUserId ?? row.createByUserId) === actor.userId;
}

export const maskPhone = (v?: string | null) => !v ? null : v.length > 7 ? v.slice(0, 3) + "****" + v.slice(-4) : "****";

export async function phonePolicy(db: Knex, actor: LoginUser) {
  const actions = ["phoneMask", "phoneRead", "phoneEdit", "phoneExport"];
  const scopes = await resolveDataScopes(db, actor, actions.map(customerPermission));
  const [mask, read, edit, send] = scopes.map((scope, i) => canCustomer(actor, actions[i]!) ? scope : null);
  function forRow(row: Pick<Customer, "deptId" | "ownerUserId" | "createByUserId">) {
    const permitted = (rule?: DataScopeResult | null) => !!rule && inScope(rule, actor, row);
    const raw = permitted(read);
    return { raw, visible: raw || permitted(mask), editable: raw && permitted(edit), exportable: raw && permitted(send) };
  }
  function project(row: Customer, exporting = false) {
    const result = { ...row };
    const rights = forRow(row);
    if (!rights.visible) delete result.phone;
    else if (!(exporting ? rights.exportable : rights.raw)) result.phone = maskPhone(result.phone);
    result.phoneEditable = rights.editable;
    return result;
  }
  return { forRow, read, send, project, visible: !!(mask || read) };
}
