import { expect, type Page } from "@playwright/test";
import { signIn, workspaceTest } from "./workspace.js";
import { currentActor } from "../../src/modules/auth/authority.js";
import { setModule } from "../../src/modules/atelier/modules.js";

await workspaceTest(async (deps, newPage) => {
  const { db } = deps;
  await setModule(deps, "equipment", true, await currentActor(db, 1));
  await db("biz_equipment").insert({ equipment_name: "研发空压机", asset_no: "A-123", status: "0", dept_id: 103, create_by_user_id: 1 });
  const prior = await db("sys_user").where("user_id", 2).first();
  await db("sys_user").insert({ ...prior, user_id: 3, user_name: "leader", nick_name: "主管", email: "", phonenumber: "" });
  await db("sys_user_role").insert({ user_id: 3, role_id: 2 });
  await db("sys_role").where("role_id", 2).update({ data_scope: "1" });
  const grants = ["customer:transfer", "customer:receive", "customer:approve",
    ...["list", "query", "dispatch", "repair", "report", "accept"].map(key => "equipment:" + key)];
  for (const key of grants) {
    const menu = await db("sys_menu").where("perms", "business:" + key).first();
    await db("sys_role_menu").insert({ role_id: 2, menu_id: menu.menu_id }).onConflict(["role_id", "menu_id"]).ignore();
  }
  const login = async (name: string) => {
    const page = await newPage(name !== "admin");
    await page.goto("/login");
    await signIn(page, "admin123", name);
    return page;
  };
  const [admin, leader, staff] = await Promise.all([login("admin"), login("leader"), login("ry")]);
  const name = (await db("biz_customer").where("customer_id", 1).first()).customer_name;
  async function start(customer: boolean) {
    await admin.goto("/index");
    await expect(admin.getByRole("heading", { name: "近期公告" })).toBeVisible();
    await admin.keyboard.press("Control+k");
    const keyword = customer ? name : "研发空压机";
    await admin.getByPlaceholder("搜索菜单、业务记录或待办").fill(keyword);
    await admin.getByRole("button", { name: new RegExp(keyword + ".*" + (customer ? "客户管理" : "设备台账")) }).first().click();
    const dialog = admin.getByRole("dialog");
    await dialog.getByRole("button", { name: customer ? "发起转交" : "设备报修" }).click();
    await dialog.getByRole("combobox", { name: customer ? "审批主管" : "受理人" }).selectOption("3");
    if (customer) await dialog.getByRole("combobox", { name: "接收人" }).selectOption("2");
    await dialog.getByLabel(customer ? "转交说明" : "故障描述").fill(customer ? "区域负责人调整" : "气压偏低");
    await dialog.getByRole("button", { name: "提交申请" }).click();
    await expect(dialog).toContainText("已提交");
    return (await db("rh_work").where("module_key", customer ? "customer" : "equipment").first()).id;
  }
  async function decide(page: Page, label: string, comment = "") {
    await page.goto("/workspace/todo");
    await page.locator("main section button").filter({ hasText: /区域负责人调整|气压偏低/ }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: label, exact: true }).click();
    if (label === "派工") await dialog.getByRole("combobox", { name: "维修人" }).selectOption("2");
    if (comment) await dialog.locator("textarea").fill(comment);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
    await dialog.getByRole("button", { name: "确认操作" }).click();
    await expect(page.getByText(label + "操作已完成", { exact: true })).toBeVisible();
  }
  await start(true);
  await decide(leader, "同意转交");
  await decide(staff, "确认接收");
  expect((await db("biz_customer").where("customer_id", 1).first()).owner_user_id).toBe(2);
  await staff.goto("/workspace/messages");
  await staff.getByRole("button", { name: /客户已转交/ }).first().click();
  await expect(staff.getByRole("dialog")).toContainText("已完成");
  await staff.goto("/workspace/messages");
  await staff.getByRole("button", { name: "订阅设置" }).click();
  const toggle = staff.getByRole("button", { name: "逾期提醒站内" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const id = await start(false);
  await decide(leader, "受理");
  await decide(leader, "派工");
  await admin.goto("/workspace/reports");
  await admin.getByRole("button", { name: /1 项 · 逾期/ }).click();
  await expect(admin.locator("main")).toContainText("共 1 项");
  await decide(staff, "提交完工", "气压已恢复");
  await decide(admin, "验收通过");
  expect((await db("rh_repair").where("work_id", id).first()).status).toBe("done");
  console.log("Three independent users completed mobile approval, transfer, repair and report drill-down.");
});
