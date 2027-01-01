import { transferFlow } from "./transfer.js";
import { countOpen } from "../work/model.js";
import { customerActions, customerVersion } from "./customer.actions.js";
import { type BusinessModule } from "../atelier/module-types.js";
import type { Router } from "@koa/router";
import type { AppDependencies } from "../../types.js";
import type { AuthService } from "../auth/auth.service.js";
import { customerScope } from "./customer.policy.js";
import { applyScope, CustomerRepository } from "./customer.repository.js";
import { createCustomerRouter } from "./customer.routes.js";
import { CustomerService } from "./customer.service.js";

/** Creates the complete customer-management example module. */
export function createCustomerModule(deps: AppDependencies, authService: AuthService): Router {
  const repository = new CustomerRepository(deps.db);
  return createCustomerRouter(authService, new CustomerService(deps, repository));
}
export const customerModule: BusinessModule = {
  id: "customer", title: "客户管理", version: customerVersion, endpoint: "/business/customer",
  path: "/business/customer", component: "business/customer/index", prefix: "business:customer", table: "biz_customer",
  description: "维护客户档案、联系人与业务状态，支持按部门授权和数据导出。",
  ownership: "所属部门与负责人", dependencies: [], actions: customerActions,
  workflow: transferFlow, inFlight: db => countOpen(db, "customer"),
  async search(db, actor, query, ids) {
    const rows = db("biz_customer").where("del_flag", "0");
    for (const key of ["list", "query"]) applyScope(rows, await customerScope(db, actor, key), actor.userId);
    if (ids) rows.whereIn("customer_id", ids);
    if (query) rows.where("customer_name", "like", "%" + query + "%");
    return rows.orderBy("customer_id", "desc").limit(ids?.length ?? 6).select("customer_id as id", "customer_name as name");
  },
  create: createCustomerModule
};
