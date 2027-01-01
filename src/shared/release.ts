export const version = "0.6.0";
export const history = [
  { version: "0.2.0", through: "011_menu_publish_target", title: "首次交付", detail: "工作台与公告、可读详情、空白初始化、表单与菜单发布检查。" },
  { version: "0.3.0", through: "014_enterprises", title: "模块复用", detail: "品牌和交付向导、模块管理、全栈生成器、个人视图与权限解释。" },
  { version: "0.4.0", through: "017_business_work", title: "业务协作", detail: "客户档案与回收站、批处理、数据任务、客户转交、设备报修、配置迁移。" },
  { version: "0.5.0", through: "018_directory", title: "升级与企业接入", detail: "字段权限、草稿合并、移动审批、组织同步、升级演练、企业套餐和交接。" },
  { version, through: "020_local_support", title: "独立交付", detail: "消息投递、跨应用搜索、工作负载、离线交付、账单和维护服务。" }
];
export function versionForSchema(last: string | undefined) {
  if (!last || last <= "010_active_customer_name") return "0.1.0";
  return history.find(item => last <= item.through)?.version ?? version;
}

export const compatibility = {
  node: "^22.20.0 || >=24.12.0", client: "Vue 3 · web", legacy: "RuoYi Vue 3.9.2 API",
  database: ["SQLite", "MySQL 8.0"], file: ["本地", "S3 兼容存储"], cache: ["memory", "Redis"],
  moduleFormat: 1, configuration: "orbit-admin-config/1", archive: "orbit-admin-archive/1"
};
