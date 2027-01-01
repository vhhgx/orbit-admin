import { customerActions, installCustomerActions, customerVersion } from "../modules/business/customer.actions.js";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Knex } from "knex";

const officialPasswordHash = "$2a$10$7JB720yubVSZvUI0rEqK/.VqGOZTH.ulu33dHOiBE8ByOhJIrdAu2";
const officialNoticeContent = `<p><span style="color: rgb(230, 0, 0);">项目介绍</span></p><p><font color="#333333">RuoYi开源项目是为企业用户定制的后台脚手架框架，为企业打造的一站式解决方案，降低企业开发成本，提升开发效率。主要包括用户管理、角色管理、部门管理、菜单管理、参数管理、字典管理、</font><span style="color: rgb(51, 51, 51);">岗位管理</span><span style="color: rgb(51, 51, 51);">、定时任务</span><span style="color: rgb(51, 51, 51);">、</span><span style="color: rgb(51, 51, 51);">服务监控、登录日志、操作日志、代码生成等功能。其中，还支持多数据源、数据权限、国际化、Redis缓存、Docker部署、滑动验证码、第三方认证登录、分布式事务、</span><font color="#333333">分布式文件存储</font><span style="color: rgb(51, 51, 51);">、分库分表处理等技术特点。</span></p><p><img src="https://foruda.gitee.com/images/1773931848342439032/a4d22313_1815095.png" style="width: 64px;"><br></p><p><span style="color: rgb(230, 0, 0);">官网及演示</span></p><p><span style="color: rgb(51, 51, 51);">若依官网地址：&nbsp;</span><a href="http://ruoyi.vip" target="_blank">http://ruoyi.vip</a><a href="http://ruoyi.vip" target="_blank"></a></p><p><span style="color: rgb(51, 51, 51);">若依文档地址：&nbsp;</span><a href="http://doc.ruoyi.vip" target="_blank">http://doc.ruoyi.vip</a><br></p><p><span style="color: rgb(51, 51, 51);">演示地址【不分离版】：&nbsp;</span><a href="http://demo.ruoyi.vip" target="_blank">http://demo.ruoyi.vip</a></p><p><span style="color: rgb(51, 51, 51);">演示地址【分离版本】：&nbsp;</span><a href="http://vue.ruoyi.vip" target="_blank">http://vue.ruoyi.vip</a></p><p><span style="color: rgb(51, 51, 51);">演示地址【微服务版】：&nbsp;</span><a href="http://cloud.ruoyi.vip" target="_blank">http://cloud.ruoyi.vip</a></p><p><span style="color: rgb(51, 51, 51);">演示地址【移动端版】：&nbsp;</span><a href="http://h5.ruoyi.vip" target="_blank">http://h5.ruoyi.vip</a></p><p><br style="color: rgb(48, 49, 51); font-family: &quot;Helvetica Neue&quot;, Helvetica, Arial, sans-serif; font-size: 12px;"></p>`;

// Initialization is atomic. An existing installation owns its role and menu assignments.
export async function seedDatabase(db: Knex, options?: { adminPassword: string }): Promise<void> {
  await db.transaction(async (trx) => {
    if (await trx("sys_user").first("user_id")) return;
    if (options && (options.adminPassword.trim().length < 12 || options.adminPassword.length > 20)) {
      throw new Error("首次生产初始化需设置 INITIAL_ADMIN_PASSWORD（12 至 20 个字符）");
    }
    const adminHash = options ? await bcrypt.hash(options.adminPassword, 10) : officialPasswordHash;
    await seedEmptyDatabase(trx, adminHash, !options);
  });
}

async function seedEmptyDatabase(db: Knex, adminHash: string, demo: boolean): Promise<void> {
  const now = new Date();

  await db("sys_dept").insert(demo ? [
    { dept_id: 100, parent_id: 0, ancestors: "0", dept_name: "若依科技", order_num: 0, leader: "若依", phone: "15888888888", email: "ry@qq.com", status: "0", del_flag: "0", create_by: "admin", create_time: now },
    { dept_id: 101, parent_id: 100, ancestors: "0,100", dept_name: "深圳总公司", order_num: 1, leader: "若依", phone: "15888888888", email: "ry@qq.com", status: "0", del_flag: "0", create_by: "admin", create_time: now },
    { dept_id: 103, parent_id: 101, ancestors: "0,100,101", dept_name: "研发部门", order_num: 1, leader: "若依", phone: "15888888888", email: "ry@qq.com", status: "0", del_flag: "0", create_by: "admin", create_time: now },
    { dept_id: 105, parent_id: 101, ancestors: "0,100,101", dept_name: "测试部门", order_num: 3, leader: "若依", phone: "15888888888", email: "ry@qq.com", status: "0", del_flag: "0", create_by: "admin", create_time: now }
  ] : [{ dept_id: 100, parent_id: 0, ancestors: "0", dept_name: "总部", order_num: 0, leader: "", phone: "", email: "", status: "0", del_flag: "0", create_by: "admin", create_time: now }]);

  const users = [
    { user_id: 1, dept_id: 103, user_name: "admin", nick_name: "若依", user_type: "00", email: "ry@163.com", phonenumber: "15888888888", sex: "1", avatar: "", password: adminHash, status: "0", del_flag: "0", login_ip: "127.0.0.1", login_date: now, pwd_update_date: now, create_by: "admin", create_time: now, remark: "管理员" },
    { user_id: 2, dept_id: 105, user_name: "ry", nick_name: "若依", user_type: "00", email: "ry@qq.com", phonenumber: "15666666666", sex: "1", avatar: "", password: officialPasswordHash, status: "0", del_flag: "0", login_ip: "127.0.0.1", login_date: now, pwd_update_date: now, create_by: "admin", create_time: now, remark: "测试员" }
  ];
  await db("sys_user").insert(demo ? users : [{ ...users[0], dept_id: 100, nick_name: "管理员", email: "", phonenumber: "", sex: "2", login_ip: "", login_date: null }]);

  if (demo) await db("sys_post").insert([
    { post_id: 1, post_code: "ceo", post_name: "董事长", post_sort: 1, status: "0", create_by: "admin", create_time: now, remark: "" },
    { post_id: 2, post_code: "se", post_name: "项目经理", post_sort: 2, status: "0", create_by: "admin", create_time: now, remark: "" },
    { post_id: 4, post_code: "user", post_name: "普通员工", post_sort: 4, status: "0", create_by: "admin", create_time: now, remark: "" }
  ]);

  await db("sys_role").insert([
    { role_id: 1, role_name: "超级管理员", role_key: "admin", role_sort: 1, data_scope: "1", status: "0", del_flag: "0", create_by: "admin", create_time: now, remark: "超级管理员" },
    { role_id: 2, role_name: "普通角色", role_key: "common", role_sort: 2, data_scope: "2", status: "0", del_flag: "0", create_by: "admin", create_time: now, remark: "普通角色" }
  ]);

  const menus = [
    menu(1, "系统管理", 0, 1, "system", null, "M", "", "settings"),
    menu(2, "系统监控", 0, 2, "monitor", null, "M", "", "monitor"),
    menu(3, "系统工具", 0, 3, "tool", null, "M", "", "wrench"),
    menu(100, "用户管理", 1, 1, "user", "system/user/index", "C", "system:user:list", "user"),
    menu(101, "角色管理", 1, 2, "role", "system/role/index", "C", "system:role:list", "users"),
    menu(102, "菜单管理", 1, 3, "menu", "system/menu/index", "C", "system:menu:list", "table-properties"),
    menu(103, "部门管理", 1, 4, "dept", "system/dept/index", "C", "system:dept:list", "folder-tree"),
    menu(104, "岗位管理", 1, 5, "post", "system/post/index", "C", "system:post:list", "briefcase"),
    menu(105, "字典管理", 1, 6, "dict", "system/dict/index", "C", "system:dict:list", "book-open-text"),
    menu(106, "参数设置", 1, 7, "config", "system/config/index", "C", "system:config:list", "settings-2"),
    menu(107, "通知公告", 1, 8, "notice", "system/notice/index", "C", "system:notice:list", "bell"),
    menu(1000, "用户查询", 100, 1, "", null, "F", "system:user:query", "#"),
    menu(1001, "用户新增", 100, 2, "", null, "F", "system:user:add", "#"),
    menu(1002, "用户修改", 100, 3, "", null, "F", "system:user:edit", "#"),
    menu(1003, "用户删除", 100, 4, "", null, "F", "system:user:remove", "#"),
    menu(1004, "用户导出", 100, 5, "", null, "F", "system:user:export", "#"),
    menu(1005, "用户导入", 100, 6, "", null, "F", "system:user:import", "#"),
    menu(1006, "重置密码", 100, 7, "", null, "F", "system:user:resetPwd", "#")
  ];
  await db("sys_menu").insert(menus.map((item) => ({ ...item, create_by: "admin", create_time: now })));

  await db("sys_user_role").insert({ user_id: 1, role_id: 1 });
  if (demo) await db("sys_user_post").insert({ user_id: 1, post_id: 1 });
  if (demo) await db("sys_user_post").insert({ user_id: 2, post_id: 2 });

  await completeOfficialCoreData(db, now, demo);

  if (!(await db("sys_dict_type").where({ dict_id: 1 }).first())) {
    const types = [
      [1, "用户性别", "sys_user_sex"], [2, "菜单状态", "sys_show_hide"],
      [3, "系统开关", "sys_normal_disable"], [4, "任务状态", "sys_job_status"],
      [5, "任务分组", "sys_job_group"], [6, "系统是否", "sys_yes_no"],
      [7, "通知类型", "sys_notice_type"], [8, "通知状态", "sys_notice_status"],
      [9, "操作类型", "sys_oper_type"], [10, "系统状态", "sys_common_status"]
    ];
    await db("sys_dict_type").insert(types.map(([dictId, dictName, dictType]) => ({
      dict_id: dictId, dict_name: dictName, dict_type: dictType, status: "0", create_by: "admin", create_time: now,
      remark: Number(dictId) === 10 ? "登录状态列表" : `${dictName}列表`
    })));
    const values = [
      [1, 1, "男", "0", "sys_user_sex", "", "", "Y"], [2, 2, "女", "1", "sys_user_sex", "", "", "N"],
      [3, 3, "未知", "2", "sys_user_sex", "", "", "N"], [4, 1, "显示", "0", "sys_show_hide", "", "primary", "Y"],
      [5, 2, "隐藏", "1", "sys_show_hide", "", "danger", "N"], [6, 1, "正常", "0", "sys_normal_disable", "", "primary", "Y"],
      [7, 2, "停用", "1", "sys_normal_disable", "", "danger", "N"], [8, 1, "正常", "0", "sys_job_status", "", "primary", "Y"],
      [9, 2, "暂停", "1", "sys_job_status", "", "danger", "N"], [10, 1, "默认", "DEFAULT", "sys_job_group", "", "", "Y"],
      [11, 2, "系统", "SYSTEM", "sys_job_group", "", "", "N"], [12, 1, "是", "Y", "sys_yes_no", "", "primary", "Y"],
      [13, 2, "否", "N", "sys_yes_no", "", "danger", "N"], [14, 1, "通知", "1", "sys_notice_type", "", "warning", "Y"],
      [15, 2, "公告", "2", "sys_notice_type", "", "success", "N"], [16, 1, "正常", "0", "sys_notice_status", "", "primary", "Y"],
      [17, 2, "关闭", "1", "sys_notice_status", "", "danger", "N"], [18, 99, "其他", "0", "sys_oper_type", "", "info", "N"],
      [19, 1, "新增", "1", "sys_oper_type", "", "info", "N"], [20, 2, "修改", "2", "sys_oper_type", "", "info", "N"],
      [21, 3, "删除", "3", "sys_oper_type", "", "danger", "N"], [22, 4, "授权", "4", "sys_oper_type", "", "primary", "N"],
      [23, 5, "导出", "5", "sys_oper_type", "", "warning", "N"], [24, 6, "导入", "6", "sys_oper_type", "", "warning", "N"],
      [25, 7, "强退", "7", "sys_oper_type", "", "danger", "N"], [26, 8, "生成代码", "8", "sys_oper_type", "", "warning", "N"],
      [27, 9, "清空数据", "9", "sys_oper_type", "", "danger", "N"], [28, 1, "成功", "0", "sys_common_status", "", "primary", "N"],
      [29, 2, "失败", "1", "sys_common_status", "", "danger", "N"]
    ];
    const remarks = [
      "性别男", "性别女", "性别未知", "显示菜单", "隐藏菜单", "正常状态", "停用状态", "正常状态", "停用状态",
      "默认分组", "系统分组", "系统默认是", "系统默认否", "通知", "公告", "正常状态", "关闭状态", "其他操作",
      "新增操作", "修改操作", "删除操作", "授权操作", "导出操作", "导入操作", "强退操作", "生成操作", "清空操作",
      "正常状态", "停用状态"
    ];
    await db("sys_dict_data").insert(values.map(([code, sort, label, value, type, css, list, isDefault], index) => ({
      dict_code: code, dict_sort: sort, dict_label: label, dict_value: value, dict_type: type,
      css_class: css, list_class: list, is_default: isDefault, status: "0", create_by: "admin", create_time: now, remark: remarks[index]
    })));
  }

  if (!(await db("sys_config").where({ config_id: 1 }).first())) {
    const configs = [
      [1, "主框架页-默认皮肤样式名称", "sys.index.skinName", "skin-blue", "Y", "蓝色 skin-blue、绿色 skin-green、紫色 skin-purple、红色 skin-red、黄色 skin-yellow"],
      [2, "用户管理-账号初始密码", "sys.user.initPassword", demo ? "123456" : randomBytes(12).toString("base64url"), "Y", demo ? "演示环境初始密码为 123456，生产环境会生成随机密码" : "导入用户前请先确认初始密码策略"],
      [3, "主框架页-侧边栏主题", "sys.index.sideTheme", "theme-dark", "Y", "深色主题theme-dark，浅色主题theme-light"],
      [4, "账号自助-验证码开关", "sys.account.captchaEnabled", "true", "Y", "是否开启验证码功能（true开启，false关闭）"],
      [5, "账号自助-是否开启用户注册功能", "sys.account.registerUser", "false", "Y", "是否开启注册用户功能（true开启，false关闭）"],
      [6, "用户登录-黑名单列表", "sys.login.blackIPList", "", "Y", "设置登录IP黑名单限制，多个匹配项以;分隔，支持匹配（*通配、网段）"],
      [7, "用户管理-初始密码修改策略", "sys.account.initPasswordModify", "1", "Y", "0：初始密码修改策略关闭，没有任何提示，1：提醒用户，如果未修改初始密码，则在登录时就会提醒修改密码对话框"],
      [8, "用户管理-账号密码更新周期", "sys.account.passwordValidateDays", "0", "Y", "密码更新周期（填写数字，数据初始化值为0不限制，若修改必须为大于0小于365的正整数），如果超过这个周期登录系统时，则在登录时就会提醒修改密码对话框"],
      [9, "用户管理-密码字符范围", "sys.account.chrtype", "0", "Y", "默认任意字符范围，0任意（密码可以输入任意字符），1数字（密码只能为0-9数字），2英文字母（密码只能为a-z和A-Z字母），3字母和数字（密码必须包含字母，数字）,4字母数字和特殊字符（目前支持的特殊字符包括：~!@#$%^&*()-=_+）"]
    ];
    await db("sys_config").insert(configs.map(([id, name, key, value, type, remark]) => ({
      config_id: id, config_name: name, config_key: key, config_value: value, config_type: type, create_by: "admin", create_time: now, remark
    })));
  }

  if (demo && !(await db("sys_notice").where({ notice_id: 1 }).first())) {
    await db("sys_notice").insert([
      { notice_id: 1, notice_title: "温馨提醒：2018-07-01 若依新版本发布啦", notice_type: "2", notice_content: "新版本内容", status: "0", create_by: "admin", create_time: now, remark: "管理员" },
      { notice_id: 2, notice_title: "维护通知：2018-07-01 若依系统凌晨维护", notice_type: "1", notice_content: "维护内容", status: "0", create_by: "admin", create_time: now, remark: "管理员" },
      { notice_id: 3, notice_title: "若依开源框架介绍", notice_type: "1", notice_content: officialNoticeContent, status: "0", create_by: "admin", create_time: now, remark: "管理员" }
    ]);
  }

  if (demo && !(await db("sys_job").where({ job_id: 1 }).first())) {
    await db("sys_job").insert([
      { job_id: 1, job_name: "系统默认（无参）", job_group: "DEFAULT", invoke_target: "ryTask.ryNoParams", cron_expression: "0/10 * * * * ?", misfire_policy: "3", concurrent: "1", status: "1", create_by: "admin", create_time: now },
      { job_id: 2, job_name: "系统默认（有参）", job_group: "DEFAULT", invoke_target: "ryTask.ryParams('ry')", cron_expression: "0/15 * * * * ?", misfire_policy: "3", concurrent: "1", status: "1", create_by: "admin", create_time: now },
      { job_id: 3, job_name: "系统默认（多参）", job_group: "DEFAULT", invoke_target: "ryTask.ryMultipleParams('ry', true, 2000L, 316.50D, 100)", cron_expression: "0/20 * * * * ?", misfire_policy: "3", concurrent: "1", status: "1", create_by: "admin", create_time: now }
    ]);
  }
  if (demo) {
    await seedBusinessExample(db, now);
    await installCustomerActions(db);
    await db("rh_module").insert({ module_key: "customer", version: customerVersion, enabled: true, updated_by: "admin", updated_at: now });
  }
}

async function seedBusinessExample(db: Knex, now: Date): Promise<void> {
  if (!(await db("sys_menu").where({ menu_id: 2010 }).first())) {
    await db("sys_menu").insert({
      ...menu(2010, "业务示例", 0, 5, "/business", null, "M", "", "compass"),
      create_by: "admin", create_time: now
    });
  }
  if (!(await db("sys_menu").where({ menu_id: 2011 }).first())) {
    await db("sys_menu").insert({
      ...menu(2011, "客户管理", 2010, 1, "customer", "business/customer/index", "C", "business:customer:list", "contact-round"),
      create_by: "admin", create_time: now
    });
  }
  const permissions = ["list", "query", "add", "edit", "remove", "export"] as const;
  for (const [index, operation] of permissions.entries()) {
    const menuId = 2000 + index;
    if (!(await db("sys_menu").where({ menu_id: menuId }).first())) {
      await db("sys_menu").insert({
        ...menu(menuId, "客户" + customerActions[operation], 2011, index + 1, "#", null, "F", `business:customer:${operation}`, "#"),
        create_by: "admin", create_time: now
      });
    }
  }
  for (const menuId of [2000, 2001, 2010, 2011]) {
    if (!(await db("sys_role_menu").where({ role_id: 2, menu_id: menuId }).first())) await db("sys_role_menu").insert({ role_id: 2, menu_id: menuId });
  }
  if (!(await db("biz_customer").first())) {
    await db("biz_customer").insert([
      { customer_id: 1, dept_id: 103, create_by_user_id: 1, owner_user_id: 1, customer_name: "星海科技", contact_name: "张明", phone: "13800000001", email: "contact@xinghai.example", status: "0", del_flag: "0", create_by: "admin", create_time: now, remark: "示例客户" },
      { customer_id: 2, dept_id: 105, create_by_user_id: 2, owner_user_id: 2, customer_name: "远山制造", contact_name: "李宁", phone: "13800000002", email: "contact@yuanshan.example", status: "0", del_flag: "0", create_by: "ry", create_time: now, remark: "数据范围示例" }
    ]);
  }
}

async function completeOfficialCoreData(db: Knex, now: Date, demo: boolean): Promise<void> {
  const extraDepartments = [
    { dept_id: 102, parent_id: 100, ancestors: "0,100", dept_name: "长沙分公司", order_num: 2 },
    { dept_id: 104, parent_id: 101, ancestors: "0,100,101", dept_name: "市场部门", order_num: 2 },
    { dept_id: 106, parent_id: 101, ancestors: "0,100,101", dept_name: "财务部门", order_num: 4 },
    { dept_id: 107, parent_id: 101, ancestors: "0,100,101", dept_name: "运维部门", order_num: 5 },
    { dept_id: 108, parent_id: 102, ancestors: "0,100,102", dept_name: "市场部门", order_num: 1 },
    { dept_id: 109, parent_id: 102, ancestors: "0,100,102", dept_name: "财务部门", order_num: 2 }
  ];
  for (const dept of demo ? extraDepartments : []) {
    if (!(await db("sys_dept").where({ dept_id: dept.dept_id }).first())) {
      await db("sys_dept").insert({ ...dept, leader: "若依", phone: "15888888888", email: "ry@qq.com", status: "0", del_flag: "0", create_by: "admin", create_time: now });
    }
  }
  if (demo && !(await db("sys_post").where({ post_id: 3 }).first())) {
    await db("sys_post").insert({ post_id: 3, post_code: "hr", post_name: "人力资源", post_sort: 3, status: "0", create_by: "admin", create_time: now, remark: "" });
  }

  const extraMenus = [
    menu(4, "若依官网", 0, 4, "http://ruoyi.vip", null, "M", "", "compass", 0),
    menu(108, "日志管理", 1, 9, "log", null, "M", "", "clipboard-list"),
    menu(109, "在线用户", 2, 1, "online", "monitor/online/index", "C", "monitor:online:list", "activity"),
    menu(110, "定时任务", 2, 2, "job", "monitor/job/index", "C", "monitor:job:list", "calendar-clock"),
    menu(111, "数据监控", 2, 3, "druid", "monitor/druid/index", "C", "monitor:druid:list", "database"),
    menu(112, "服务监控", 2, 4, "server", "monitor/server/index", "C", "monitor:server:list", "server"),
    menu(113, "缓存监控", 2, 5, "cache", "monitor/cache/index", "C", "monitor:cache:list", "boxes"),
    menu(114, "缓存列表", 2, 6, "cacheList", "monitor/cache/list", "C", "monitor:cache:list", "network"),
    menu(115, "表单构建", 3, 1, "build", "tool/build/index", "C", "tool:build:list", "hammer"),
    menu(116, "代码生成", 3, 2, "gen", "tool/gen/index", "C", "tool:gen:list", "code"),
    menu(117, "系统接口", 3, 3, "swagger", "tool/swagger/index", "C", "tool:swagger:list", "braces"),
    menu(500, "操作日志", 108, 1, "operlog", "monitor/operlog/index", "C", "monitor:operlog:list", "form-input"),
    menu(501, "登录日志", 108, 2, "logininfor", "monitor/logininfor/index", "C", "monitor:logininfor:list", "file-clock")
  ];
  const buttonGroups: Array<[number, number, string[], string[]]> = [
    [1007, 101, ["角色查询", "角色新增", "角色修改", "角色删除", "角色导出"], ["query", "add", "edit", "remove", "export"]],
    [1012, 102, ["菜单查询", "菜单新增", "菜单修改", "菜单删除"], ["query", "add", "edit", "remove"]],
    [1016, 103, ["部门查询", "部门新增", "部门修改", "部门删除"], ["query", "add", "edit", "remove"]],
    [1020, 104, ["岗位查询", "岗位新增", "岗位修改", "岗位删除", "岗位导出"], ["query", "add", "edit", "remove", "export"]],
    [1025, 105, ["字典查询", "字典新增", "字典修改", "字典删除", "字典导出"], ["query", "add", "edit", "remove", "export"]],
    [1030, 106, ["参数查询", "参数新增", "参数修改", "参数删除", "参数导出"], ["query", "add", "edit", "remove", "export"]],
    [1035, 107, ["公告查询", "公告新增", "公告修改", "公告删除"], ["query", "add", "edit", "remove"]],
    [1039, 500, ["操作查询", "操作删除", "日志导出"], ["query", "remove", "export"]],
    [1042, 501, ["登录查询", "登录删除", "日志导出", "账户解锁"], ["query", "remove", "export", "unlock"]],
    [1046, 109, ["在线查询", "批量强退", "单条强退"], ["query", "batchLogout", "forceLogout"]],
    [1049, 110, ["任务查询", "任务新增", "任务修改", "任务删除", "状态修改", "任务导出"], ["query", "add", "edit", "remove", "changeStatus", "export"]],
    [1055, 116, ["生成查询", "生成修改", "生成删除", "导入代码", "预览代码", "生成代码"], ["query", "edit", "remove", "import", "preview", "code"]]
  ];
  const permissionPrefix: Record<number, string> = {
    101: "system:role", 102: "system:menu", 103: "system:dept", 104: "system:post", 105: "system:dict",
    106: "system:config", 107: "system:notice", 500: "monitor:operlog", 501: "monitor:logininfor",
    109: "monitor:online", 110: "monitor:job", 116: "tool:gen"
  };
  for (const [start, parent, labels, operations] of buttonGroups) {
    labels.forEach((label, index) => {
      const menuId = start + index;
      extraMenus.push(menu(menuId, label!, parent, index + 1, menuId < 1025 ? "" : "#", null, "F", `${permissionPrefix[parent]}:${operations[index]}`, "#"));
    });
  }
  for (const value of extraMenus) {
    if (!demo && value.menu_id === 4) continue;
    if (!(await db("sys_menu").where({ menu_id: value.menu_id }).first())) await db("sys_menu").insert({ ...value, create_by: "admin", create_time: now });
  }

  if (!demo) return;
  await db("sys_user_role").insert({ user_id: 2, role_id: 2 });
  const officialRoleMenus = [1, 2, 3, 4, ...Array.from({ length: 18 }, (_, index) => 100 + index), 500, 501, ...Array.from({ length: 61 }, (_, index) => 1000 + index)];
  for (const menuId of officialRoleMenus) {
    if (!(await db("sys_role_menu").where({ role_id: 2, menu_id: menuId }).first())) await db("sys_role_menu").insert({ role_id: 2, menu_id: menuId });
  }
  for (const deptId of [100, 101, 105]) {
    if (!(await db("sys_role_dept").where({ role_id: 2, dept_id: deptId }).first())) await db("sys_role_dept").insert({ role_id: 2, dept_id: deptId });
  }
}

function menu(
  menuId: number,
  menuName: string,
  parentId: number,
  orderNum: number,
  path: string,
  component: string | null,
  menuType: string,
  perms: string,
  icon: string,
  isFrame = 1
): Record<string, unknown> {
  return {
    menu_id: menuId,
    menu_name: menuName,
    parent_id: parentId,
    order_num: orderNum,
    path,
    component: parentId === 0 ? component : component ?? "",
    query: "",
    route_name: "",
    is_frame: isFrame,
    is_cache: 0,
    menu_type: menuType,
    visible: "0",
    status: "0",
    perms,
    icon,
    remark: menuId === 4 ? "若依官网地址" : menuType === "F" ? "" : parentId === 0 ? `${menuName}目录` : `${menuName}菜单`
  };
}
