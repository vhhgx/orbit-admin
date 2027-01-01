export const OFFICIAL_TABLE_COMMENTS: Record<string, string> = {
  sys_config: "参数配置表", sys_dept: "部门表", sys_dict_data: "字典数据表", sys_dict_type: "字典类型表",
  sys_job: "定时任务调度表", sys_job_log: "定时任务调度日志表", sys_logininfor: "系统访问记录",
  sys_menu: "菜单权限表", sys_notice: "通知公告表", sys_notice_read: "公告已读记录表",
  sys_oper_log: "操作日志记录", sys_post: "岗位信息表", sys_role: "角色信息表",
  sys_role_dept: "角色和部门关联表", sys_role_menu: "角色和菜单关联表", sys_user: "用户信息表",
  sys_user_post: "用户与岗位关联表", sys_user_role: "用户和角色关联表"
};

export const OFFICIAL_COLUMN_COMMENTS: Record<string, string> = {
  "sys_user.user_id": "用户ID", "sys_user.dept_id": "部门ID", "sys_user.user_name": "用户账号", "sys_user.nick_name": "用户昵称",
  "sys_user.user_type": "用户类型（00系统用户）", "sys_user.email": "用户邮箱", "sys_user.phonenumber": "手机号码",
  "sys_user.sex": "用户性别（0男 1女 2未知）", "sys_user.avatar": "头像地址", "sys_user.password": "密码",
  "sys_user.status": "账号状态（0正常 1停用）", "sys_user.del_flag": "删除标志（0代表存在 2代表删除）",
  "sys_user.login_ip": "最后登录IP", "sys_user.login_date": "最后登录时间", "sys_user.pwd_update_date": "密码最后更新时间",
  "sys_dept.dept_id": "部门id", "sys_dept.parent_id": "父部门id", "sys_dept.ancestors": "祖级列表", "sys_dept.dept_name": "部门名称",
  "sys_dept.order_num": "显示顺序", "sys_dept.leader": "负责人", "sys_dept.phone": "联系电话", "sys_dept.email": "邮箱",
  "sys_dept.status": "部门状态（0正常 1停用）", "sys_dept.del_flag": "删除标志（0代表存在 2代表删除）",
  "sys_post.post_id": "岗位ID", "sys_post.post_code": "岗位编码", "sys_post.post_name": "岗位名称", "sys_post.post_sort": "显示顺序",
  "sys_post.status": "状态（0正常 1停用）", "sys_role.role_id": "角色ID", "sys_role.role_name": "角色名称",
  "sys_role.role_key": "角色权限字符串", "sys_role.role_sort": "显示顺序",
  "sys_role.data_scope": "数据范围（1：全部数据权限 2：自定数据权限 3：本部门数据权限 4：本部门及以下数据权限）",
  "sys_role.menu_check_strictly": "菜单树选择项是否关联显示", "sys_role.dept_check_strictly": "部门树选择项是否关联显示",
  "sys_role.status": "角色状态（0正常 1停用）", "sys_role.del_flag": "删除标志（0代表存在 2代表删除）",
  "sys_menu.menu_id": "菜单ID", "sys_menu.menu_name": "菜单名称", "sys_menu.parent_id": "父菜单ID", "sys_menu.order_num": "显示顺序",
  "sys_menu.path": "路由地址", "sys_menu.component": "组件路径", "sys_menu.query": "路由参数", "sys_menu.route_name": "路由名称",
  "sys_menu.is_frame": "是否为外链（0是 1否）", "sys_menu.is_cache": "是否缓存（0缓存 1不缓存）",
  "sys_menu.menu_type": "菜单类型（M目录 C菜单 F按钮）", "sys_menu.visible": "菜单状态（0显示 1隐藏）",
  "sys_menu.status": "菜单状态（0正常 1停用）", "sys_menu.perms": "权限标识", "sys_menu.icon": "菜单图标",
  "sys_config.config_id": "参数主键", "sys_config.config_name": "参数名称", "sys_config.config_key": "参数键名",
  "sys_config.config_value": "参数键值", "sys_config.config_type": "系统内置（Y是 N否）",
  "sys_dict_type.dict_id": "字典主键", "sys_dict_type.dict_name": "字典名称", "sys_dict_type.dict_type": "字典类型",
  "sys_dict_type.status": "状态（0正常 1停用）", "sys_dict_data.dict_code": "字典编码", "sys_dict_data.dict_sort": "字典排序",
  "sys_dict_data.dict_label": "字典标签", "sys_dict_data.dict_value": "字典键值", "sys_dict_data.dict_type": "字典类型",
  "sys_dict_data.css_class": "样式属性（其他样式扩展）", "sys_dict_data.list_class": "表格回显样式",
  "sys_dict_data.is_default": "是否默认（Y是 N否）", "sys_dict_data.status": "状态（0正常 1停用）",
  "sys_notice.notice_id": "公告ID", "sys_notice.notice_title": "公告标题", "sys_notice.notice_type": "公告类型（1通知 2公告）",
  "sys_notice.notice_content": "公告内容", "sys_notice.status": "公告状态（0正常 1关闭）",
  "sys_job.job_id": "任务ID", "sys_job.job_name": "任务名称", "sys_job.job_group": "任务组名",
  "sys_job.invoke_target": "调用目标字符串", "sys_job.cron_expression": "cron执行表达式",
  "sys_job.misfire_policy": "计划执行错误策略（1立即执行 2执行一次 3放弃执行）",
  "sys_job.concurrent": "是否并发执行（0允许 1禁止）", "sys_job.status": "状态（0正常 1暂停）",
  "sys_job_log.job_log_id": "任务日志ID", "sys_job_log.job_name": "任务名称", "sys_job_log.job_group": "任务组名",
  "sys_job_log.invoke_target": "调用目标字符串", "sys_job_log.job_message": "日志信息", "sys_job_log.status": "执行状态（0正常 1失败）",
  "sys_job_log.exception_info": "异常信息", "sys_job_log.start_time": "执行开始时间", "sys_job_log.end_time": "执行结束时间",
  "sys_logininfor.info_id": "访问ID", "sys_logininfor.user_name": "用户账号", "sys_logininfor.ipaddr": "登录IP地址",
  "sys_logininfor.login_location": "登录地点", "sys_logininfor.browser": "浏览器类型", "sys_logininfor.os": "操作系统",
  "sys_logininfor.status": "登录状态（0成功 1失败）", "sys_logininfor.msg": "提示消息", "sys_logininfor.login_time": "访问时间",
  "sys_oper_log.oper_id": "日志主键", "sys_oper_log.title": "模块标题", "sys_oper_log.business_type": "业务类型（0其它 1新增 2修改 3删除）",
  "sys_oper_log.method": "方法名称", "sys_oper_log.request_method": "请求方式", "sys_oper_log.operator_type": "操作类别（0其它 1后台用户 2手机端用户）",
  "sys_oper_log.oper_name": "操作人员", "sys_oper_log.dept_name": "部门名称", "sys_oper_log.oper_url": "请求URL",
  "sys_oper_log.oper_ip": "主机地址", "sys_oper_log.oper_location": "操作地点", "sys_oper_log.oper_param": "请求参数",
  "sys_oper_log.json_result": "返回参数", "sys_oper_log.status": "操作状态（0正常 1异常）", "sys_oper_log.error_msg": "错误消息",
  "sys_oper_log.oper_time": "操作时间", "sys_oper_log.cost_time": "消耗时间",
  "sys_notice_read.read_id": "已读主键", "sys_notice_read.notice_id": "公告id", "sys_notice_read.user_id": "用户id", "sys_notice_read.read_time": "阅读时间",
  "sys_role_dept.role_id": "角色ID", "sys_role_dept.dept_id": "部门ID", "sys_role_menu.role_id": "角色ID", "sys_role_menu.menu_id": "菜单ID",
  "sys_user_post.user_id": "用户ID", "sys_user_post.post_id": "岗位ID", "sys_user_role.user_id": "用户ID", "sys_user_role.role_id": "角色ID"
};

for (const table of Object.keys(OFFICIAL_TABLE_COMMENTS)) {
  for (const field of ["create_by", "create_time", "update_by", "update_time", "remark"]) {
    const key = `${table}.${field}`;
    if (!(key in OFFICIAL_COLUMN_COMMENTS)) {
      OFFICIAL_COLUMN_COMMENTS[key] = field === "create_by" ? "创建者" : field === "create_time" ? "创建时间" : field === "update_by" ? "更新者" : field === "update_time" ? "更新时间" : "备注";
    }
  }
}
