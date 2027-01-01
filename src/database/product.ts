import { installCustomerActions } from "../modules/business/customer.actions.js";
import type { Knex } from "knex";

// Product extensions are forward-only. On MySQL every DDL step is restartable.
// Use a verified backup when reverting an installed product version.
export const productTables: string[] = ["rh_failure", "rh_support", "rh_support_event", "rh_acceptance", "rh_meter", "rh_invoice", "rh_billing_event", "rh_identity", "rh_login_state", "rh_sync_issue", "rh_work", "rh_work_log", "rh_event", "rh_dispatch", "rh_subscription", "rh_repair", "rh_customer_event", "rh_attachment", "rh_batch", "rh_tenant", "rh_invitation", "rh_change", "rh_module", "rh_setting"];

const upgrades: Array<[string, (db: Knex) => Promise<void>]> = [
  ["011_menu_publish_target", async (db) => {
    if (!(await db.schema.hasColumn("sys_menu", "publish_target"))) {
      await db.schema.alterTable("sys_menu", (t) => t.string("publish_target", 16).nullable());
    }
  }],
  ["012_atelier_catalog", async (db) => {
    if (!await db.schema.hasTable("rh_setting")) await db.schema.createTable("rh_setting", (t) => {
      t.string("setting_key", 100).primary();
      t.text("content", "longtext").notNullable();
      t.integer("revision").notNullable().defaultTo(1);
      t.dateTime("updated_at").notNullable();
    });
    if (!await db.schema.hasTable("rh_module")) await db.schema.createTable("rh_module", (t) => {
      t.string("module_key", 64).primary();
      t.string("version", 24).notNullable();
      t.boolean("enabled").notNullable().defaultTo(true);
      t.string("updated_by", 64).notNullable();
      t.dateTime("updated_at").notNullable();
    });
    if (!await db.schema.hasTable("rh_change")) await db.schema.createTable("rh_change", (t) => {
      t.bigIncrements("id").primary();
      t.string("domain", 64).notNullable();
      t.string("ref", 100).notNullable();
      t.string("action", 80).notNullable();
      t.bigInteger("user_id").notNullable();
      t.string("actor", 64).notNullable();
      t.text("summary").notNullable();
      t.dateTime("created_at").notNullable();
      t.index(["domain", "ref", "id"]);
    });
  }],
  ["013_recognize_customer", async (db) => {
    const existing = await db("sys_user").first("user_id");
    if (existing) await db("rh_module").insert({
      module_key: "customer", version: "0.1.0", enabled: true, updated_by: "migration", updated_at: new Date()
    }).onConflict("module_key").ignore();
  }],
  ["014_enterprises", async (db) => {
    if (!await db.schema.hasTable("rh_tenant")) await db.schema.createTable("rh_tenant", t => {
      t.string("slug", 40).primary();
      t.string("name", 80).notNullable();
      t.string("folder", 48).unique().notNullable();
      t.string("status", 16).notNullable();
      t.string("plan", 24).notNullable();
      t.text("modules").notNullable();
      t.integer("seats").notNullable();
      t.integer("storage_mb").notNullable();
      t.bigInteger("expires_at").notNullable();
      t.string("activation_hash", 64).nullable();
      t.bigInteger("activation_until").nullable();
      t.integer("revision").notNullable().defaultTo(1);
      t.bigInteger("created_at").notNullable();
      t.bigInteger("updated_at").notNullable();
    });
    if (!await db.schema.hasTable("rh_invitation")) await db.schema.createTable("rh_invitation", t => {
      t.string("token_hash", 64).primary();
      t.string("user_name", 32).notNullable();
      t.string("nick_name", 32).notNullable();
      t.bigInteger("dept_id").notNullable();
      t.bigInteger("role_id").notNullable();
      t.bigInteger("expires_at").notNullable();
      t.bigInteger("used_at").nullable();
    });
  }],
  ["015_customer_history", async (db) => {
    if (!await db.schema.hasColumn("biz_customer", "owner_user_id")) {
      await db.schema.alterTable("biz_customer", t => t.bigInteger("owner_user_id").nullable().index());
    }
    await db("biz_customer").whereNull("owner_user_id").update({ owner_user_id: db.ref("create_by_user_id") });
    if (!await db.schema.hasColumn("biz_customer", "revision")) {
      await db.schema.alterTable("biz_customer", t => t.integer("revision").notNullable().defaultTo(1));
    }
    if (!await db.schema.hasColumn("gen_table", "revision")) {
      await db.schema.alterTable("gen_table", t => t.integer("revision").notNullable().defaultTo(1));
    }
    if (!await db.schema.hasTable("rh_customer_event")) await db.schema.createTable("rh_customer_event", t => {
      t.bigIncrements("id").primary();
      t.bigInteger("customer_id").notNullable();
      t.bigInteger("user_id").notNullable();
      t.string("actor", 64).notNullable();
      t.string("action", 80).notNullable();
      t.text("body").notNullable();
      t.dateTime("created_at").notNullable();
      t.index(["customer_id", "id"]);
    });
    if (!await db.schema.hasTable("rh_attachment")) await db.schema.createTable("rh_attachment", t => {
      t.string("id", 36).primary();
      t.string("domain", 60).notNullable();
      t.bigInteger("ref_id").notNullable();
      t.bigInteger("user_id").notNullable();
      t.string("storage_key", 500).notNullable();
      t.string("file_name", 120).notNullable();
      t.bigInteger("size").notNullable();
      t.dateTime("created_at").notNullable();
      t.index(["domain", "ref_id"]);
    });
    if (!await db.schema.hasTable("rh_batch")) await db.schema.createTable("rh_batch", t => {
      t.string("id", 36).primary();
      t.string("domain", 60).notNullable();
      t.bigInteger("user_id").notNullable();
      t.text("payload", "longtext").notNullable();
      t.text("result", "longtext").nullable();
      t.bigInteger("expires_at").notNullable().index();
      t.bigInteger("used_at").nullable();
    });
    await installCustomerActions(db);
  }],
  ["016_task_access", async (db) => {
    if (!await db.schema.hasColumn("sys_data_task", "download_guard")) {
      await db.schema.alterTable("sys_data_task", t => t.string("download_guard", 64).nullable());
    }
    if (!await db.schema.hasColumn("sys_data_task", "skipped_count")) {
      await db.schema.alterTable("sys_data_task", t => t.integer("skipped_count").notNullable().defaultTo(0));
    }
  }],
  ["017_business_work", async (db) => {
    if (!await db.schema.hasTable("rh_work")) await db.schema.createTable("rh_work", t => {
      t.string("id", 36).primary();
      t.string("module_key", 48).notNullable();
      t.bigInteger("ref_id").notNullable();
      t.integer("ref_revision").notNullable();
      t.string("active_key", 90).unique().nullable();
      t.string("request_key", 90).unique().notNullable();
      t.bigInteger("requester_id").notNullable().index();
      t.bigInteger("reviewer_id").notNullable();
      t.bigInteger("recipient_id").nullable();
      t.bigInteger("assignee_id").nullable().index();
      t.string("stage", 30).notNullable();
      t.integer("revision").notNullable();
      t.string("description", 1000).notNullable();
      t.bigInteger("due_at").notNullable();
      t.bigInteger("created_at").notNullable();
      t.bigInteger("updated_at").notNullable();
      t.bigInteger("closed_at").nullable();
      t.index(["module_key", "ref_id"]);
    });
    if (!await db.schema.hasTable("rh_work_log")) await db.schema.createTable("rh_work_log", t => {
      t.bigIncrements("id").primary();
      t.string("work_id", 36).notNullable();
      t.integer("revision").notNullable();
      t.bigInteger("user_id").notNullable().index();
      t.string("actor", 64).notNullable();
      t.string("action", 60).notNullable();
      t.string("stage", 30).notNullable();
      t.string("comment", 1000).nullable();
      t.bigInteger("created_at").notNullable();
      t.unique(["work_id", "revision"]);
    });
    if (!await db.schema.hasTable("rh_repair")) await db.schema.createTable("rh_repair", t => {
      t.string("work_id", 36).primary();
      t.bigInteger("equipment_id").index().notNullable();
      t.string("status", 30).notNullable();
      t.bigInteger("technician_id").nullable();
      t.string("resolution", 1000).nullable();
      t.bigInteger("accepted_at").nullable();
    });
    if (!await db.schema.hasTable("rh_event")) await db.schema.createTable("rh_event", t => {
      t.string("id", 100).primary();
      t.string("topic", 60).notNullable();
      t.string("work_id", 36).notNullable().index();
      t.integer("revision").notNullable();
      t.bigInteger("created_at").notNullable();
    });
    if (!await db.schema.hasTable("rh_subscription")) await db.schema.createTable("rh_subscription", t => {
      t.bigInteger("user_id").notNullable();
      t.string("topic", 60).notNullable();
      t.string("channel", 16).notNullable();
      t.boolean("enabled").notNullable();
      t.primary(["user_id", "topic", "channel"]);
    });
    if (!await db.schema.hasTable("rh_dispatch")) await db.schema.createTable("rh_dispatch", t => {
      t.string("id", 36).primary();
      t.string("event_id", 100).notNullable();
      t.bigInteger("user_id").notNullable().index();
      t.string("channel", 16).notNullable();
      t.string("status", 20).notNullable().index();
      t.integer("attempts").notNullable().defaultTo(0);
      t.string("error", 250).nullable();
      t.bigInteger("created_at").notNullable();
      t.bigInteger("updated_at").notNullable();
      t.bigInteger("read_at").nullable();
      t.unique(["event_id", "user_id", "channel"]);
    });
  }],
  ["018_directory", async (db) => {
    if (!await db.schema.hasTable("rh_identity")) await db.schema.createTable("rh_identity", t => {
      t.bigInteger("user_id").primary();
      t.string("issuer", 512).nullable();
      t.string("subject", 255).nullable();
      t.string("subject_key", 64).unique().nullable();
      t.integer("epoch").notNullable().defaultTo(1);
      t.boolean("disabled").notNullable().defaultTo(false);
      t.bigInteger("updated_at").notNullable();
    });
    if (!await db.schema.hasTable("rh_login_state")) await db.schema.createTable("rh_login_state", t => {
      t.string("state_id", 64).primary();
      t.string("nonce", 100).notNullable();
      t.string("verifier", 150).notNullable();
      t.bigInteger("expires_at").notNullable().index();
    });
    if (!await db.schema.hasTable("rh_sync_issue")) await db.schema.createTable("rh_sync_issue", t => {
      t.string("id", 36).primary();
      t.bigInteger("created_at").notNullable();
      t.string("account", 64).notNullable();
      t.string("reason", 512).notNullable();
      t.bigInteger("resolved_at").nullable();
    });
  }],
  ["019_subscription_billing", async (db) => {
    if (!await db.schema.hasTable("rh_meter")) await db.schema.createTable("rh_meter", t => {
      t.string("id", 36).primary();
      t.string("slug", 40).notNullable();
      t.bigInteger("sampled_at").notNullable();
      t.integer("seats").notNullable();
      t.bigInteger("bytes").notNullable();
      t.text("snapshot").notNullable();
      t.index(["slug", "sampled_at"]);
    });
    if (!await db.schema.hasTable("rh_invoice")) await db.schema.createTable("rh_invoice", t => {
      t.string("id", 36).primary();
      t.string("slug", 40).notNullable();
      t.string("period", 7).notNullable();
      t.string("cycle_key", 60).unique().nullable();
      t.string("meter_id", 36).notNullable();
      t.integer("unit_cents").notNullable();
      t.string("status", 16).notNullable();
      t.bigInteger("created_at").notNullable();
      t.bigInteger("settled_at").nullable();
      t.bigInteger("renewed_until").nullable();
      t.index(["slug", "period"]);
    });
    if (!await db.schema.hasTable("rh_billing_event")) await db.schema.createTable("rh_billing_event", t => {
      t.string("id", 36).primary();
      t.string("invoice_id", 36).notNullable().index();
      t.string("event_key", 150).unique().notNullable();
      t.string("kind", 32).notNullable();
      t.bigInteger("cents").notNullable();
      t.string("actor", 64).notNullable();
      t.string("memo", 300).notNullable();
      t.bigInteger("at").notNullable();
    });
  }],
  ["020_local_support", async (db) => {
    if (!await db.schema.hasTable("rh_failure")) await db.schema.createTable("rh_failure", t => {
      t.string("id", 36).primary();
      t.string("version", 24).notNullable();
      t.string("area", 32).notNullable();
      t.string("method", 8).notNullable();
      t.integer("code").notNullable();
      t.integer("duration").notNullable();
      t.bigInteger("at").notNullable().index();
    });
    if (!await db.schema.hasTable("rh_support")) await db.schema.createTable("rh_support", t => {
      t.string("id", 36).primary();
      t.string("summary", 150).notNullable();
      t.string("priority", 8).notNullable();
      t.string("version", 24).notNullable();
      t.string("request_id", 36).nullable();
      t.string("status", 16).notNullable();
      t.integer("revision").notNullable();
      t.bigInteger("created_at").notNullable().index();
      t.bigInteger("due_at").nullable();
      t.bigInteger("responded_at").nullable();
      t.bigInteger("closed_at").nullable();
    });
    if (!await db.schema.hasTable("rh_support_event")) await db.schema.createTable("rh_support_event", t => {
      t.string("id", 36).primary();
      t.string("ticket", 36).notNullable().index();
      t.string("source", 16).notNullable();
      t.string("actor", 64).notNullable();
      t.string("status", 16).notNullable();
      t.integer("revision").notNullable();
      t.string("message", 600).notNullable();
      t.bigInteger("at").notNullable();
      t.unique(["ticket", "revision"]);
    });
    if (!await db.schema.hasTable("rh_acceptance")) await db.schema.createTable("rh_acceptance", t => {
      t.string("id", 36).primary();
      t.string("actor", 64).notNullable();
      t.text("content").notNullable();
      t.bigInteger("at").notNullable().index();
    });
  }]
];

export const productMigrationIds = upgrades.map(([id]) => id);

export async function migrateProduct(db: Knex, through?: string): Promise<void> {
  if (through && !productMigrationIds.includes(through)) throw new Error("Unknown release boundary");
  const completed = new Set(await db("app_migrations").pluck("id"));
  for (const [id, up] of upgrades) {
    if (through && id > through) break;
    if (completed.has(id)) continue;
    await up(db);
    await db("app_migrations").insert({ id });
  }
}
