import type { Knex } from "knex";
import type Router from "@koa/router";
import type { AppDependencies, LoginUser } from "../../types.js";
import type { AuthService } from "../auth/auth.service.js";

export interface BusinessModule {
  id: string;
  title: string;
  version: string;
  endpoint: string;
  component: string;
  path: string;
  prefix: string;
  table: string;
  description: string;
  ownership: string;
  actions: Record<string, string>;
  dependencies: string[];
  search?: (db: Knex, actor: LoginUser, query: string, ids?: number[]) => Promise<{ id: number; name: string }[]>;
  workflow?: import("../work/model.js").Workflow;
  create: (deps: AppDependencies, auth: AuthService) => Router;
  inspect?: (db: Knex) => Promise<string[]>;
  install?: (db: Knex) => Promise<void>;
  inFlight?: (db: Knex) => Promise<number>;
}

export const crudActions = {
  list: "列表", query: "详情", add: "新增", edit: "编辑", remove: "删除", export: "导出"
};
