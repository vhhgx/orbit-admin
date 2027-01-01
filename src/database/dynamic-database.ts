import type { Knex } from "knex";
import type { AppDependencies } from "../types.js";

export type DataSourceType = "MASTER" | "SLAVE";

export function selectDatabase(deps: Pick<AppDependencies, "db" | "slaveDb">, type: DataSourceType = "MASTER"): Knex {
  return type === "SLAVE" && deps.slaveDb ? deps.slaveDb : deps.db;
}

export async function withDataSource<T>(
  deps: Pick<AppDependencies, "db" | "slaveDb">,
  type: DataSourceType,
  operation: (db: Knex) => Promise<T>
): Promise<T> {
  return operation(selectDatabase(deps, type));
}
