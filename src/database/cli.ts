import { createDatabase } from "./database.js";
import { migrateDatabase, rollbackDatabase, resetDatabase } from "./migrate.js";
import { seedDatabase } from "./seed.js";
import { loadConfig } from "../config/env.js";

const command = process.argv[2];
const config = loadConfig();
const db = createDatabase(config);

try {
  if (command === "migrate") await migrateDatabase(db);
  else if (command === "rollback") await rollbackDatabase(db);
  else if (command === "reset") {
    if (config.NODE_ENV === "production" || !process.argv.includes("--confirm-drop-all")) {
      throw new Error("整库重置仅限开发或测试环境，需显式指定 --confirm-drop-all");
    }
    await resetDatabase(db);
  } else if (command === "seed") {
    const emptyProject = config.NODE_ENV === "production" || process.argv.includes("--clean");
    if (process.argv.includes("--preview")) {
      const existing = await db("sys_user").first("user_id");
      const examples = existing ? await db("sys_menu").whereIn("menu_name", ["若依官网", "业务示例"]).pluck("menu_name") : [];
      console.log(JSON.stringify({
        mode: existing ? "保留已有项目" : emptyProject ? "空白项目" : "开发演示",
        action: existing ? "跳过初始化。示例菜单请核对使用情况后在管理界面手动停用。" :
          emptyProject ? "创建管理员、总部、系统角色、菜单、字典和参数" : "加载开发账号、示例组织及客户",
        examples
      }, null, 2));
    } else {
      await seedDatabase(db, emptyProject ? { adminPassword: process.env.INITIAL_ADMIN_PASSWORD ?? "" } : undefined);
    }
  } else throw new Error("Usage: db:migrate | db:rollback | db:seed | db:reset");
} finally {
  await db.destroy();
}
