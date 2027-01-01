import { migrateProduct, productTables } from "./product.js";
import type { Knex } from "knex";

async function createCoreSchema(db: Knex): Promise<void> {
  await db.schema.createTable("sys_dept", (table) => {
    table.bigIncrements("dept_id").primary();
    table.bigInteger("parent_id").defaultTo(0);
    table.string("ancestors", 50).defaultTo("");
    table.string("dept_name", 30).defaultTo("");
    table.integer("order_num").defaultTo(0);
    table.string("leader", 20).nullable();
    table.string("phone", 11).nullable();
    table.string("email", 50).nullable();
    table.specificType("status", "char(1)").defaultTo("0");
    table.specificType("del_flag", "char(1)").defaultTo("0");
    auditColumns(table);
  });

  await db.schema.createTable("sys_user", (table) => {
    table.bigIncrements("user_id").primary();
    table.bigInteger("dept_id").nullable();
    table.string("user_name", 30).notNullable();
    table.string("nick_name", 30).notNullable();
    table.string("user_type", 2).defaultTo("00");
    table.string("email", 50).defaultTo("");
    table.string("phonenumber", 11).defaultTo("");
    table.specificType("sex", "char(1)").defaultTo("0");
    table.string("avatar", 100).defaultTo("");
    table.string("password", 100).defaultTo("");
    table.specificType("status", "char(1)").defaultTo("0");
    table.specificType("del_flag", "char(1)").defaultTo("0");
    table.string("login_ip", 128).defaultTo("");
    table.dateTime("login_date").nullable();
    table.dateTime("pwd_update_date").nullable();
    auditColumns(table, true);
    table.string("remark", 500).nullable();
  });

  await db.schema.createTable("sys_post", (table) => {
    table.bigIncrements("post_id").primary();
    table.string("post_code", 64).notNullable();
    table.string("post_name", 50).notNullable();
    table.integer("post_sort").notNullable();
    table.specificType("status", "char(1)").notNullable();
    auditColumns(table, true);
    table.string("remark", 500).nullable();
  });

  await db.schema.createTable("sys_role", (table) => {
    table.bigIncrements("role_id").primary();
    table.string("role_name", 30).notNullable();
    table.string("role_key", 100).notNullable();
    table.integer("role_sort").notNullable();
    table.specificType("data_scope", "char(1)").defaultTo("1");
    table.boolean("menu_check_strictly").defaultTo(true);
    table.boolean("dept_check_strictly").defaultTo(true);
    table.specificType("status", "char(1)").notNullable();
    table.specificType("del_flag", "char(1)").defaultTo("0");
    auditColumns(table, true);
    table.string("remark", 500).nullable();
  });

  await db.schema.createTable("sys_menu", (table) => {
    table.bigIncrements("menu_id").primary();
    table.string("menu_name", 50).notNullable();
    table.bigInteger("parent_id").defaultTo(0);
    table.integer("order_num").defaultTo(0);
    table.string("path", 200).defaultTo("");
    table.string("component", 255).nullable();
    table.string("query", 255).nullable();
    table.string("route_name", 50).defaultTo("");
    table.integer("is_frame").defaultTo(1);
    table.integer("is_cache").defaultTo(0);
    table.specificType("menu_type", "char(1)").defaultTo("");
    table.specificType("visible", "char(1)").defaultTo("0");
    table.specificType("status", "char(1)").defaultTo("0");
    table.string("perms", 100).nullable();
    table.string("icon", 100).defaultTo("#");
    auditColumns(table, true);
    table.string("remark", 500).defaultTo("");
  });

  await db.schema.createTable("sys_user_role", (table) => {
    table.bigInteger("user_id").notNullable();
    table.bigInteger("role_id").notNullable();
    table.primary(["user_id", "role_id"]);
  });

  await db.schema.createTable("sys_role_menu", (table) => {
    table.bigInteger("role_id").notNullable();
    table.bigInteger("menu_id").notNullable();
    table.primary(["role_id", "menu_id"]);
  });

  await db.schema.createTable("sys_role_dept", (table) => {
    table.bigInteger("role_id").notNullable();
    table.bigInteger("dept_id").notNullable();
    table.primary(["role_id", "dept_id"]);
  });

  await db.schema.createTable("sys_user_post", (table) => {
    table.bigInteger("user_id").notNullable();
    table.bigInteger("post_id").notNullable();
    table.primary(["user_id", "post_id"]);
  });

  await db.schema.createTable("sys_logininfor", (table) => {
    table.bigIncrements("info_id").primary();
    table.string("user_name", 50).defaultTo("");
    table.string("ipaddr", 128).defaultTo("");
    table.string("login_location", 255).defaultTo("");
    table.string("browser", 50).defaultTo("");
    table.string("os", 50).defaultTo("");
    table.specificType("status", "char(1)").defaultTo("0");
    table.string("msg", 255).defaultTo("");
    table.dateTime("login_time").nullable().index();
    table.index(["status"], "idx_sys_logininfor_s");
  });
}

async function createExtendedSchema(db: Knex): Promise<void> {
  await db.schema.createTable("sys_oper_log", (table) => {
    table.bigIncrements("oper_id").primary();
    table.string("title", 50).defaultTo("");
    table.integer("business_type").defaultTo(0).index();
    table.string("method", 200).defaultTo("");
    table.string("request_method", 10).defaultTo("");
    table.integer("operator_type").defaultTo(0);
    table.string("oper_name", 50).defaultTo("");
    table.string("dept_name", 50).defaultTo("");
    table.string("oper_url", 255).defaultTo("");
    table.string("oper_ip", 128).defaultTo("");
    table.string("oper_location", 255).defaultTo("");
    table.string("oper_param", 2000).defaultTo("");
    table.string("json_result", 2000).defaultTo("");
    table.integer("status").defaultTo(0).index();
    table.string("error_msg", 2000).defaultTo("");
    table.dateTime("oper_time").nullable().index();
    table.bigInteger("cost_time").defaultTo(0);
  });

  await db.schema.createTable("sys_dict_type", (table) => {
    table.bigIncrements("dict_id").primary();
    table.string("dict_name", 100).defaultTo("");
    table.string("dict_type", 100).defaultTo("").unique();
    table.specificType("status", "char(1)").defaultTo("0");
    auditColumns(table, true);
    table.string("remark", 500).nullable();
  });

  await db.schema.createTable("sys_dict_data", (table) => {
    table.bigIncrements("dict_code").primary();
    table.integer("dict_sort").defaultTo(0);
    table.string("dict_label", 100).defaultTo("");
    table.string("dict_value", 100).defaultTo("");
    table.string("dict_type", 100).defaultTo("");
    table.string("css_class", 100).nullable();
    table.string("list_class", 100).nullable();
    table.specificType("is_default", "char(1)").defaultTo("N");
    table.specificType("status", "char(1)").defaultTo("0");
    auditColumns(table, true);
    table.string("remark", 500).nullable();
  });

  await db.schema.createTable("sys_config", (table) => {
    table.increments("config_id").primary();
    table.string("config_name", 100).defaultTo("");
    table.string("config_key", 100).defaultTo("");
    table.string("config_value", 500).defaultTo("");
    table.specificType("config_type", "char(1)").defaultTo("N");
    auditColumns(table, true);
    table.string("remark", 500).nullable();
  });

  await db.schema.createTable("sys_job", (table) => {
    table.bigIncrements("job_id").primary();
    table.string("job_name", 64).notNullable().defaultTo("");
    table.string("job_group", 64).notNullable().defaultTo("DEFAULT");
    table.string("invoke_target", 500).notNullable();
    table.string("cron_expression", 255).defaultTo("");
    table.string("misfire_policy", 20).defaultTo("3");
    table.specificType("concurrent", "char(1)").defaultTo("1");
    table.specificType("status", "char(1)").defaultTo("0");
    auditColumns(table, true);
    table.string("remark", 500).defaultTo("");
  });

  await db.schema.createTable("sys_job_log", (table) => {
    table.bigIncrements("job_log_id").primary();
    table.string("job_name", 64).notNullable();
    table.string("job_group", 64).notNullable();
    table.string("invoke_target", 500).notNullable();
    table.string("job_message", 500).nullable();
    table.specificType("status", "char(1)").defaultTo("0");
    table.string("exception_info", 2000).defaultTo("");
    table.dateTime("start_time").nullable();
    table.dateTime("end_time").nullable();
    table.dateTime("create_time").nullable();
  });

  await db.schema.createTable("sys_notice", (table) => {
    table.increments("notice_id").primary();
    table.string("notice_title", 50).notNullable();
    table.specificType("notice_type", "char(1)").notNullable();
    table.specificType("notice_content", "longblob").nullable();
    table.specificType("status", "char(1)").defaultTo("0");
    auditColumns(table, true);
    table.string("remark", 255).nullable();
  });

  await db.schema.createTable("sys_notice_read", (table) => {
    table.bigIncrements("read_id").primary();
    table.integer("notice_id").notNullable();
    table.bigInteger("user_id").notNullable();
    table.dateTime("read_time").notNullable();
    table.unique(["user_id", "notice_id"]);
  });

  await db.schema.createTable("gen_table", (table) => {
    table.bigIncrements("table_id").primary();
    table.string("table_name", 200).defaultTo("");
    table.string("table_comment", 500).defaultTo("");
    table.string("sub_table_name", 64).nullable();
    table.string("sub_table_fk_name", 64).nullable();
    table.string("class_name", 100).defaultTo("");
    table.string("tpl_category", 200).defaultTo("crud");
    table.string("tpl_web_type", 30).defaultTo("");
    table.string("package_name", 100).nullable();
    table.string("module_name", 30).nullable();
    table.string("business_name", 30).nullable();
    table.string("function_name", 50).nullable();
    table.string("function_author", 50).nullable();
    table.integer("form_col_num").defaultTo(1);
    table.specificType("gen_type", "char(1)").defaultTo("0");
    table.string("gen_path", 200).defaultTo("/");
    table.string("options", 1000).nullable();
    auditColumns(table, true);
    table.string("remark", 500).nullable();
  });

  await db.schema.createTable("gen_table_column", (table) => {
    table.bigIncrements("column_id").primary();
    table.bigInteger("table_id").nullable();
    table.string("column_name", 200).nullable();
    table.string("column_comment", 500).nullable();
    table.string("column_type", 100).nullable();
    table.string("java_type", 500).nullable();
    table.string("java_field", 200).nullable();
    table.specificType("is_pk", "char(1)").nullable();
    table.specificType("is_increment", "char(1)").nullable();
    table.specificType("is_required", "char(1)").nullable();
    table.specificType("is_insert", "char(1)").nullable();
    table.specificType("is_edit", "char(1)").nullable();
    table.specificType("is_list", "char(1)").nullable();
    table.specificType("is_query", "char(1)").nullable();
    table.string("query_type", 200).defaultTo("EQ");
    table.string("html_type", 200).nullable();
    table.string("dict_type", 200).defaultTo("");
    table.integer("sort").nullable();
    auditColumns(table, true);
  });
}

async function createDataTaskSchema(db: Knex): Promise<void> {
  await db.schema.createTable("sys_data_task", (table) => {
    table.string("task_id", 36).primary();
    table.string("task_type", 32).notNullable().index();
    table.string("status", 16).notNullable().index();
    table.bigInteger("owner_user_id").notNullable().index();
    table.string("owner_name", 64).notNullable();
    table.string("idempotency_key", 100).nullable();
    table.text("request_payload").notNullable();
    table.text("actor_json").notNullable();
    table.string("input_file", 500).nullable();
    table.string("output_file", 500).nullable();
    table.string("error_file", 500).nullable();
    table.integer("progress").notNullable().defaultTo(0);
    table.integer("total_count").notNullable().defaultTo(0);
    table.integer("processed_count").notNullable().defaultTo(0);
    table.integer("success_count").notNullable().defaultTo(0);
    table.integer("failure_count").notNullable().defaultTo(0);
    table.boolean("cancel_requested").notNullable().defaultTo(false);
    table.string("worker_id", 100).nullable();
    table.text("error_message").nullable();
    table.dateTime("started_at").nullable();
    table.dateTime("finished_at").nullable();
    table.dateTime("expires_at").nullable().index();
    table.dateTime("files_cleaned_at").nullable();
    table.dateTime("create_time").notNullable();
    table.dateTime("update_time").notNullable();
    table.unique(["owner_user_id", "task_type", "idempotency_key"], "uk_data_task_idempotency");
  });
  await db.schema.createTable("sys_data_task_item", (table) => {
    table.bigIncrements("item_id").primary();
    table.string("task_id", 36).notNullable().index();
    table.integer("row_number").notNullable();
    table.string("source_key", 255).defaultTo("");
    table.string("status", 16).notNullable();
    table.string("message", 2000).defaultTo("");
    table.dateTime("create_time").notNullable();
    table.unique(["task_id", "row_number"], "uk_data_task_row");
  });
}

async function createBusinessExampleSchema(db: Knex): Promise<void> {
  await db.schema.createTable("biz_customer", (table) => {
    table.bigIncrements("customer_id").primary();
    table.bigInteger("dept_id").notNullable().index();
    table.bigInteger("create_by_user_id").notNullable().index();
    table.string("customer_name", 100).notNullable();
    table.string("contact_name", 50).nullable();
    table.string("phone", 20).nullable();
    table.string("email", 100).nullable();
    table.specificType("status", "char(1)").notNullable().defaultTo("0");
    table.specificType("del_flag", "char(1)").notNullable().defaultTo("0");
    auditColumns(table, true);
    table.string("remark", 500).nullable();
    table.index(["customer_name"], "idx_biz_customer_name");
  });
}

async function createFileUploadSchema(db: Knex): Promise<void> {
  await db.schema.createTable("sys_file_upload", (table) => {
    table.string("upload_id", 36).primary();
    table.bigInteger("owner_user_id").notNullable().index();
    table.string("original_filename", 255).notNullable();
    table.string("content_type", 255).nullable();
    table.bigInteger("file_size").notNullable();
    table.string("file_hash", 128).nullable().index();
    table.integer("chunk_size").notNullable();
    table.integer("total_chunks").notNullable();
    table.text("uploaded_chunks").notNullable().defaultTo("[]");
    table.string("status", 16).notNullable().index().defaultTo("UPLOADING");
    table.string("storage_folder", 500).notNullable().defaultTo("upload");
    table.boolean("preserve_filename").notNullable().defaultTo(false);
    table.string("storage_key", 500).nullable();
    table.dateTime("expires_at").notNullable().index();
    table.dateTime("create_time").notNullable();
    table.dateTime("update_time").notNullable();
  });
  await createUploadChunks(db);
}

async function createUploadChunks(db: Knex): Promise<void> {
  await db.schema.createTable("sys_file_upload_chunk", (table) => {
    table.string("upload_id", 36).notNullable();
    table.integer("chunk_index").notNullable();
    table.bigInteger("chunk_size").notNullable();
    table.string("storage_path", 1000).notNullable();
    table.dateTime("create_time").notNullable();
    table.primary(["upload_id", "chunk_index"]);
    table.index(["upload_id"], "idx_file_upload_chunk_upload");
  });
}

async function createQuartzSchema(db: Knex): Promise<void> {
  const existing = new Set<string>();
  for (const [name, required] of Object.entries(QUARTZ_COLUMNS)) {
    if (!(await db.schema.hasTable(name))) continue;
    existing.add(name);
    const columns = new Set(Object.keys(await db(name).columnInfo()).map((key) => key.toLowerCase()));
    const missing = required.split(" ").filter((key) => !columns.has(key));
    if (missing.length) throw new Error(name + " 缺少字段 " + missing.join(", ") + "，请先人工迁移，原表已保留");
  }

  async function createMissing(name: keyof typeof QUARTZ_COLUMNS, define: (table: Knex.CreateTableBuilder) => void) {
    if (!existing.has(name)) await db.schema.createTable(name, define);
  }

  await createMissing("QRTZ_JOB_DETAILS", (table) => {
    table.string("sched_name", 120).notNullable();
    table.string("job_name", 200).notNullable();
    table.string("job_group", 200).notNullable();
    table.string("description", 250).nullable();
    table.string("job_class_name", 250).notNullable();
    table.string("is_durable", 1).notNullable();
    table.string("is_nonconcurrent", 1).notNullable();
    table.string("is_update_data", 1).notNullable();
    table.string("requests_recovery", 1).notNullable();
    table.binary("job_data").nullable();
    table.primary(["sched_name", "job_name", "job_group"]);
  });

  await createMissing("QRTZ_TRIGGERS", (table) => {
    table.string("sched_name", 120).notNullable();
    table.string("trigger_name", 200).notNullable();
    table.string("trigger_group", 200).notNullable();
    table.string("job_name", 200).notNullable();
    table.string("job_group", 200).notNullable();
    table.string("description", 250).nullable();
    table.bigInteger("next_fire_time").nullable();
    table.bigInteger("prev_fire_time").nullable();
    table.integer("priority").nullable();
    table.string("trigger_state", 16).notNullable();
    table.string("trigger_type", 8).notNullable();
    table.bigInteger("start_time").notNullable();
    table.bigInteger("end_time").nullable();
    table.string("calendar_name", 200).nullable();
    table.specificType("misfire_instr", "smallint").nullable();
    table.binary("job_data").nullable();
    table.primary(["sched_name", "trigger_name", "trigger_group"]);
    table.foreign(["sched_name", "job_name", "job_group"], "qrtz_triggers_job_fk")
      .references(["sched_name", "job_name", "job_group"])
      .inTable("QRTZ_JOB_DETAILS");
  });

  await createMissing("QRTZ_SIMPLE_TRIGGERS", (table) => {
    quartzTriggerKey(table);
    table.bigInteger("repeat_count").notNullable();
    table.bigInteger("repeat_interval").notNullable();
    table.bigInteger("times_triggered").notNullable();
    quartzTriggerForeignKey(table, "qrtz_simple_trigger_fk");
  });

  await createMissing("QRTZ_CRON_TRIGGERS", (table) => {
    quartzTriggerKey(table);
    table.string("cron_expression", 200).notNullable();
    table.string("time_zone_id", 80).nullable();
    quartzTriggerForeignKey(table, "qrtz_cron_trigger_fk");
  });

  await createMissing("QRTZ_BLOB_TRIGGERS", (table) => {
    quartzTriggerKey(table);
    table.binary("blob_data").nullable();
    quartzTriggerForeignKey(table, "qrtz_blob_trigger_fk");
  });

  await createMissing("QRTZ_CALENDARS", (table) => {
    table.string("sched_name", 120).notNullable();
    table.string("calendar_name", 200).notNullable();
    table.binary("calendar").notNullable();
    table.primary(["sched_name", "calendar_name"]);
  });

  await createMissing("QRTZ_PAUSED_TRIGGER_GRPS", (table) => {
    table.string("sched_name", 120).notNullable();
    table.string("trigger_group", 200).notNullable();
    table.primary(["sched_name", "trigger_group"]);
  });

  await createMissing("QRTZ_FIRED_TRIGGERS", (table) => {
    table.string("sched_name", 120).notNullable();
    table.string("entry_id", 95).notNullable();
    table.string("trigger_name", 200).notNullable();
    table.string("trigger_group", 200).notNullable();
    table.string("instance_name", 200).notNullable();
    table.bigInteger("fired_time").notNullable();
    table.bigInteger("sched_time").notNullable();
    table.integer("priority").notNullable();
    table.string("state", 16).notNullable();
    table.string("job_name", 200).nullable();
    table.string("job_group", 200).nullable();
    table.string("is_nonconcurrent", 1).nullable();
    table.string("requests_recovery", 1).nullable();
    table.primary(["sched_name", "entry_id"]);
  });

  await createMissing("QRTZ_SCHEDULER_STATE", (table) => {
    table.string("sched_name", 120).notNullable();
    table.string("instance_name", 200).notNullable();
    table.bigInteger("last_checkin_time").notNullable();
    table.bigInteger("checkin_interval").notNullable();
    table.primary(["sched_name", "instance_name"]);
  });

  await createMissing("QRTZ_LOCKS", (table) => {
    table.string("sched_name", 120).notNullable();
    table.string("lock_name", 40).notNullable();
    table.primary(["sched_name", "lock_name"]);
  });

  await createMissing("QRTZ_SIMPROP_TRIGGERS", (table) => {
    quartzTriggerKey(table);
    table.string("str_prop_1", 512).nullable();
    table.string("str_prop_2", 512).nullable();
    table.string("str_prop_3", 512).nullable();
    table.integer("int_prop_1").nullable();
    table.integer("int_prop_2").nullable();
    table.bigInteger("long_prop_1").nullable();
    table.bigInteger("long_prop_2").nullable();
    table.decimal("dec_prop_1", 13, 4).nullable();
    table.decimal("dec_prop_2", 13, 4).nullable();
    table.string("bool_prop_1", 1).nullable();
    table.string("bool_prop_2", 1).nullable();
    quartzTriggerForeignKey(table, "qrtz_simprop_trigger_fk");
  });
}

function quartzTriggerKey(table: Knex.CreateTableBuilder): void {
  table.string("sched_name", 120).notNullable();
  table.string("trigger_name", 200).notNullable();
  table.string("trigger_group", 200).notNullable();
  table.primary(["sched_name", "trigger_name", "trigger_group"]);
}

function quartzTriggerForeignKey(table: Knex.CreateTableBuilder, constraintName: string): void {
  table.foreign(["sched_name", "trigger_name", "trigger_group"], constraintName)
    .references(["sched_name", "trigger_name", "trigger_group"])
    .inTable("QRTZ_TRIGGERS");
}

async function alignOfficialMySqlSchema(db: Knex): Promise<void> {
  const bigIds: Array<[string, string]> = [
    ["sys_dept", "dept_id"], ["sys_user", "user_id"], ["sys_post", "post_id"],
    ["sys_role", "role_id"], ["sys_menu", "menu_id"], ["sys_logininfor", "info_id"],
    ["sys_oper_log", "oper_id"], ["sys_dict_type", "dict_id"], ["sys_dict_data", "dict_code"],
    ["sys_job_log", "job_log_id"], ["sys_notice_read", "read_id"],
    ["gen_table", "table_id"], ["gen_table_column", "column_id"]
  ];
  for (const [table, column] of bigIds) {
    await db.raw(`ALTER TABLE \`${table}\` MODIFY \`${column}\` BIGINT NOT NULL AUTO_INCREMENT`);
  }
  await db.raw("ALTER TABLE `sys_config` MODIFY `config_id` INT NOT NULL AUTO_INCREMENT");
  await db.raw("ALTER TABLE `sys_notice` MODIFY `notice_id` INT NOT NULL AUTO_INCREMENT");

  const obsoleteIndexes: Array<[string, string]> = [
    ["sys_user", "sys_user_dept_id_index"], ["sys_user", "sys_user_user_name_unique"],
    ["sys_post", "sys_post_post_code_unique"], ["sys_role", "sys_role_role_key_unique"],
    ["sys_menu", "sys_menu_parent_id_index"], ["sys_logininfor", "sys_logininfor_user_name_index"],
    ["sys_dict_data", "sys_dict_data_dict_type_index"], ["sys_config", "sys_config_config_key_unique"],
    ["sys_job", "sys_job_job_name_job_group_unique"], ["gen_table_column", "gen_table_column_table_id_index"]
  ];
  for (const [table, index] of obsoleteIndexes) await dropIndexIfExists(db, table, index);

  await db.raw(`ALTER TABLE sys_job
    DROP PRIMARY KEY,
    MODIFY job_id BIGINT NOT NULL AUTO_INCREMENT,
    MODIFY job_name VARCHAR(64) NOT NULL DEFAULT '',
    MODIFY job_group VARCHAR(64) NOT NULL DEFAULT 'DEFAULT',
    ADD PRIMARY KEY (job_id, job_name, job_group)`);

  const alterations = [
    "ALTER TABLE sys_dept MODIFY status CHAR(1) NULL DEFAULT '0', MODIFY del_flag CHAR(1) NULL DEFAULT '0'",
    "ALTER TABLE sys_user MODIFY sex CHAR(1) NULL DEFAULT '0', MODIFY status CHAR(1) NULL DEFAULT '0', MODIFY del_flag CHAR(1) NULL DEFAULT '0'",
    "ALTER TABLE sys_post MODIFY status CHAR(1) NOT NULL",
    "ALTER TABLE sys_role MODIFY data_scope CHAR(1) NULL DEFAULT '1', MODIFY status CHAR(1) NOT NULL, MODIFY del_flag CHAR(1) NULL DEFAULT '0'",
    "ALTER TABLE sys_menu MODIFY menu_type CHAR(1) NULL DEFAULT '', MODIFY visible CHAR(1) NULL DEFAULT '0', MODIFY status CHAR(1) NULL DEFAULT '0'",
    "ALTER TABLE sys_logininfor MODIFY status CHAR(1) NULL DEFAULT '0', MODIFY login_time DATETIME NULL DEFAULT NULL",
    "ALTER TABLE sys_dict_type MODIFY status CHAR(1) NULL DEFAULT '0'",
    "ALTER TABLE sys_dict_data MODIFY is_default CHAR(1) NULL DEFAULT 'N', MODIFY status CHAR(1) NULL DEFAULT '0'",
    "ALTER TABLE sys_config MODIFY config_type CHAR(1) NULL DEFAULT 'N'",
    "ALTER TABLE sys_job MODIFY concurrent CHAR(1) NULL DEFAULT '1', MODIFY status CHAR(1) NULL DEFAULT '0'",
    "ALTER TABLE sys_job_log MODIFY status CHAR(1) NULL DEFAULT '0'",
    "ALTER TABLE sys_notice MODIFY notice_type CHAR(1) NOT NULL, MODIFY notice_content LONGBLOB NULL, MODIFY status CHAR(1) NULL DEFAULT '0'",
    "ALTER TABLE gen_table MODIFY gen_type CHAR(1) NULL DEFAULT '0'",
    "ALTER TABLE gen_table_column MODIFY is_pk CHAR(1) NULL, MODIFY is_increment CHAR(1) NULL, MODIFY is_required CHAR(1) NULL, MODIFY is_insert CHAR(1) NULL, MODIFY is_edit CHAR(1) NULL, MODIFY is_list CHAR(1) NULL, MODIFY is_query CHAR(1) NULL",
    "ALTER TABLE QRTZ_TRIGGERS MODIFY misfire_instr SMALLINT NULL"
  ];
  for (const sql of alterations) await db.raw(sql);

  const statusIndex = await db("information_schema.statistics")
    .where({ table_schema: db.client.config.connection.database, table_name: "sys_logininfor", index_name: "idx_sys_logininfor_s" })
    .first();
  if (!statusIndex) await db.raw("ALTER TABLE sys_logininfor ADD INDEX idx_sys_logininfor_s (status)");
}

async function dropIndexIfExists(db: Knex, table: string, index: string): Promise<void> {
  const exists = await db("information_schema.statistics")
    .where({ table_schema: db.client.config.connection.database, table_name: table, index_name: index })
    .first();
  if (exists) await db.raw(`ALTER TABLE \`${table}\` DROP INDEX \`${index}\``);
}

function auditColumns(table: Knex.CreateTableBuilder, nullableTime = false): void {
  table.string("create_by", 64).defaultTo("");
  const created = table.dateTime("create_time");
  if (nullableTime) created.nullable();
  table.string("update_by", 64).defaultTo("");
  table.dateTime("update_time").nullable();
}

const customerMigration = "010_active_customer_name";
const customerIndex = "uk_biz_customer_active_name";

async function createCustomerNameIndex(db: Knex): Promise<void> {
  const duplicate = await db("biz_customer").where({ del_flag: "0" }).groupBy("customer_name")
    .havingRaw("COUNT(*) > 1").first("customer_name");
  if (duplicate) throw new Error("存在同名有效客户，请先核对 biz_customer 中的重复记录，再重试迁移。数据未被自动合并");
  if (db.client.config.client === "mysql2") {
    // MySQL DDL may have committed before the migration marker was written.
    const existing = await db("information_schema.statistics")
      .where({ table_schema: db.client.config.connection.database, table_name: "biz_customer", index_name: customerIndex, non_unique: 0 }).first();
    if (!existing) await db.raw("CREATE UNIQUE INDEX ?? ON biz_customer ((CASE WHEN del_flag = '0' THEN customer_name ELSE NULL END))", [customerIndex]);
  } else {
    await db.raw("CREATE UNIQUE INDEX IF NOT EXISTS ?? ON biz_customer (customer_name) WHERE del_flag = '0'", [customerIndex]);
  }
}

export async function migrateDatabase(db: Knex, options?: { through?: string }): Promise<void> {
  const hasMigrations = await db.schema.hasTable("app_migrations");
  if (!hasMigrations) {
    await db.schema.createTable("app_migrations", (table) => {
      table.string("id", 100).primary();
      table.dateTime("applied_at").notNullable().defaultTo(db.fn.now());
    });
  }

  const migrationId = "001_core_identity";
  const applied = await db("app_migrations").where({ id: migrationId }).first();
  if (!applied) {
    await createCoreSchema(db);
    await db("app_migrations").insert({ id: migrationId });
  }

  const extendedId = "002_extended_modules";
  if (!(await db("app_migrations").where({ id: extendedId }).first())) {
    await createExtendedSchema(db);
    await db("app_migrations").insert({ id: extendedId });
  }

  const quartzId = "003_quartz_schema";
  if (!(await db("app_migrations").where({ id: quartzId }).first())) {
    await createQuartzSchema(db);
    await db("app_migrations").insert({ id: quartzId });
  }

  const schemaAlignmentId = "004_official_schema_alignment";
  if (!(await db("app_migrations").where({ id: schemaAlignmentId }).first())) {
    if (db.client.config.client === "mysql2") await alignOfficialMySqlSchema(db);
    await db("app_migrations").insert({ id: schemaAlignmentId });
  }

  const dataTaskId = "005_async_data_tasks";
  if (!(await db("app_migrations").where({ id: dataTaskId }).first())) {
    await createDataTaskSchema(db);
    await db("app_migrations").insert({ id: dataTaskId });
  }

  const businessExampleId = "006_business_customer_example";
  if (!(await db("app_migrations").where({ id: businessExampleId }).first())) {
    await createBusinessExampleSchema(db);
    await db("app_migrations").insert({ id: businessExampleId });
  }

  const fileUploadId = "007_file_upload_sessions";
  if (!(await db("app_migrations").where({ id: fileUploadId }).first())) {
    await createFileUploadSchema(db);
    await db("app_migrations").insert({ id: fileUploadId });
  }

  const fileUploadOptionsId = "008_file_upload_options";
  if (!(await db("app_migrations").where({ id: fileUploadOptionsId }).first())) {
    if (!(await db.schema.hasColumn("sys_file_upload", "storage_folder"))) {
      await db.schema.alterTable("sys_file_upload", (table) => table.string("storage_folder", 500).notNullable().defaultTo("upload"));
    }
    if (!(await db.schema.hasColumn("sys_file_upload", "preserve_filename"))) {
      await db.schema.alterTable("sys_file_upload", (table) => table.boolean("preserve_filename").notNullable().defaultTo(false));
    }
    await db("app_migrations").insert({ id: fileUploadOptionsId });
  }
  // Early installations recorded 007 before the per-chunk table was introduced.
  const uploadChunksId = "009_file_upload_chunks";
  if (!(await db("app_migrations").where({ id: uploadChunksId }).first())) {
    if (!(await db.schema.hasTable("sys_file_upload_chunk"))) await createUploadChunks(db);
    await db("app_migrations").insert({ id: uploadChunksId });
  }
  if (!(await db("app_migrations").where({ id: customerMigration }).first())) {
    await createCustomerNameIndex(db);
    await db("app_migrations").insert({ id: customerMigration });
  }
  if (options?.through !== customerMigration) await migrateProduct(db, options?.through);
}

export async function rollbackDatabase(db: Knex): Promise<void> {
  const latest = await db("app_migrations").orderBy("id", "desc").first("id");
  if (latest?.id !== customerMigration) throw new Error("当前迁移没有安全的单步回滚操作，未修改数据库");
  if (db.client.config.client === "mysql2") await db.raw("DROP INDEX ?? ON biz_customer", [customerIndex]);
  else await db.raw("DROP INDEX IF EXISTS ??", [customerIndex]);
  await db("app_migrations").where({ id: customerMigration }).delete();
}

export async function resetDatabase(db: Knex): Promise<void> {
  const tables = [
    ...productTables,
    "sys_file_upload_chunk", "sys_file_upload", "biz_customer", "sys_data_task_item", "sys_data_task",
    ...QUARTZ_DROP_ORDER,
    "gen_table_column", "gen_table", "sys_notice_read", "sys_notice", "sys_job_log", "sys_job",
    "sys_config", "sys_dict_data", "sys_dict_type", "sys_oper_log", "sys_logininfor",
    "sys_user_post", "sys_role_dept", "sys_role_menu", "sys_user_role",
    "sys_menu", "sys_role", "sys_post", "sys_user", "sys_dept", "app_migrations"
  ];
  for (const name of tables) await db.schema.dropTableIfExists(name);
}

const QUARTZ_COLUMNS = {
  QRTZ_JOB_DETAILS: "sched_name job_name job_group description job_class_name is_durable is_nonconcurrent is_update_data requests_recovery job_data",
  QRTZ_TRIGGERS: "sched_name trigger_name trigger_group job_name job_group description next_fire_time prev_fire_time priority trigger_state trigger_type start_time end_time calendar_name misfire_instr job_data",
  QRTZ_SIMPLE_TRIGGERS: "sched_name trigger_name trigger_group repeat_count repeat_interval times_triggered",
  QRTZ_CRON_TRIGGERS: "sched_name trigger_name trigger_group cron_expression time_zone_id",
  QRTZ_BLOB_TRIGGERS: "sched_name trigger_name trigger_group blob_data",
  QRTZ_CALENDARS: "sched_name calendar_name calendar",
  QRTZ_PAUSED_TRIGGER_GRPS: "sched_name trigger_group",
  QRTZ_FIRED_TRIGGERS: "sched_name entry_id trigger_name trigger_group instance_name fired_time sched_time priority state job_name job_group is_nonconcurrent requests_recovery",
  QRTZ_SCHEDULER_STATE: "sched_name instance_name last_checkin_time checkin_interval",
  QRTZ_LOCKS: "sched_name lock_name",
  QRTZ_SIMPROP_TRIGGERS: "sched_name trigger_name trigger_group str_prop_1 str_prop_2 str_prop_3 int_prop_1 int_prop_2 long_prop_1 long_prop_2 dec_prop_1 dec_prop_2 bool_prop_1 bool_prop_2",
} as const;

const QUARTZ_DROP_ORDER = [
  "QRTZ_FIRED_TRIGGERS", "QRTZ_PAUSED_TRIGGER_GRPS", "QRTZ_SCHEDULER_STATE", "QRTZ_LOCKS",
  "QRTZ_SIMPLE_TRIGGERS", "QRTZ_SIMPROP_TRIGGERS", "QRTZ_CRON_TRIGGERS", "QRTZ_BLOB_TRIGGERS",
  "QRTZ_TRIGGERS", "QRTZ_JOB_DETAILS", "QRTZ_CALENDARS"
] as const;
