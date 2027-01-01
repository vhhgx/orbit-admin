import type { Knex } from "knex";
import { crudActions } from "../atelier/module-types.js";

export const customerActions = {
  ...crudActions, follow: "添加跟进", attach: "上传附件", restore: "回收站及恢复", import: "导入",
  statistics: "工作量报表", transfer: "发起转交", approve: "审批转交", receive: "接收转交",
  phoneMask: "电话脱敏", phoneRead: "电话原文", phoneEdit: "电话修改", phoneExport: "电话原文导出"
};
export const customerVersion = "1.2.0";

export async function installCustomerActions(db: Knex) {
  const page = await db("sys_menu").where({ component: "business/customer/index", menu_type: "C" }).first();
  if (!page) return;
  for (const [index, [key, label]] of Object.entries(customerActions).entries()) {
    const perms = "business:customer:" + key;
    if (await db("sys_menu").where({ perms }).first()) continue;
    await db("sys_menu").insert({
      parent_id: page.menu_id, menu_name: "客户" + label, path: "#", perms, menu_type: "F", icon: "#", order_num: index + 1,
      status: "0", visible: "0", publish_target: "atelier", create_time: new Date(), create_by: "migration"
    });
  }
}
