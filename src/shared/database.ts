import type { Knex } from "knex";

export async function truncateTable(db: Knex, table: string): Promise<void> {
  const client = String(db.client.config.client);
  if (client.includes("sqlite")) {
    await db.transaction(async (trx) => {
      await trx(table).delete();
      await trx("sqlite_sequence").where({ name: table }).delete();
    });
    return;
  }
  await db.raw(`truncate table \`${table}\``);
}
