export interface ResourceOption { label: string; value: string }
export interface ResourceField {
  key: string
  label: string
  type?: 'text' | 'number' | 'textarea' | 'select' | 'date' | 'datetime'
  dict?: string
  editOnly?: boolean
  required?: boolean
  placeholder?: string
  options?: ResourceOption[]
  createOnly?: boolean
}
export interface ResourceColumn {
  dict?: string
  key: string
  label: string
  kind?: 'text' | 'date' | 'status' | 'boolean' | 'duration'
}
export interface ResourceConfig {
  key: string
  title: string
  eyebrow: string
  description: string
  endpoint: string
  listPath?: string
  idKey: string
  permission: string
  filters: ResourceField[]
  columns: ResourceColumn[]
  fields?: ResourceField[]
  defaults?: Record<string, unknown>
  paginated?: boolean
  exportable?: boolean
  refreshPath?: string
  deleteLabel?: string
}

const statusOptions = [{ label: '正常', value: '0' }, { label: '停用', value: '1' }]

export const resourceConfigs: Record<string, ResourceConfig> = {
  post: {
    key: 'post', title: '岗位管理', eyebrow: 'SYSTEM / POSITIONS', description: '维护岗位编码、展示顺序和使用状态。', endpoint: '/system/post', idKey: 'postId', permission: 'system:post', exportable: true,
    filters: [{ key: 'postCode', label: '岗位编码' }, { key: 'postName', label: '岗位名称' }, { key: 'status', label: '状态', type: 'select', options: statusOptions }],
    columns: [{ key: 'postId', label: '编号' }, { key: 'postCode', label: '岗位编码' }, { key: 'postName', label: '岗位名称' }, { key: 'postSort', label: '顺序' }, { key: 'status', label: '状态', kind: 'status' }, { key: 'createTime', label: '创建时间', kind: 'date' }],
    fields: [{ key: 'postName', label: '岗位名称', required: true }, { key: 'postCode', label: '岗位编码', required: true }, { key: 'postSort', label: '显示顺序', type: 'number', required: true }, { key: 'status', label: '状态', type: 'select', options: statusOptions, required: true }, { key: 'remark', label: '备注', type: 'textarea' }], defaults: { postSort: 1, status: '0' },
  },
  dict: {
    key: 'dict', title: '字典管理', eyebrow: 'SYSTEM / TAXONOMY', description: '维护业务枚举类型并进入字典数据管理。', endpoint: '/system/dict/type', idKey: 'dictId', permission: 'system:dict', exportable: true, refreshPath: '/system/dict/type/refreshCache',
    filters: [{ key: 'dictName', label: '字典名称' }, { key: 'dictType', label: '字典类型' }, { key: 'status', label: '状态', type: 'select', options: statusOptions }],
    columns: [{ key: 'dictId', label: '编号' }, { key: 'dictName', label: '字典名称' }, { key: 'dictType', label: '字典类型' }, { key: 'status', label: '状态', kind: 'status' }, { key: 'remark', label: '备注' }, { key: 'createTime', label: '创建时间', kind: 'date' }],
    fields: [{ key: 'dictName', label: '字典名称', required: true }, { key: 'dictType', label: '字典类型', required: true }, { key: 'status', label: '状态', type: 'select', options: statusOptions, required: true }, { key: 'remark', label: '备注', type: 'textarea' }], defaults: { status: '0' },
  },
  config: {
    key: 'config', title: '参数设置', eyebrow: 'SYSTEM / CONFIGURATION', description: '维护系统运行时参数及内置配置。', endpoint: '/system/config', idKey: 'configId', permission: 'system:config', exportable: true, refreshPath: '/system/config/refreshCache',
    filters: [{ key: 'configName', label: '参数名称' }, { key: 'configKey', label: '参数键名' }, { key: 'configType', label: '系统内置', type: 'select', options: [{ label: '是', value: 'Y' }, { label: '否', value: 'N' }] }],
    columns: [{ key: 'configId', label: '编号' }, { key: 'configName', label: '参数名称' }, { key: 'configKey', label: '参数键名' }, { key: 'configValue', label: '参数键值' }, { key: 'configType', label: '内置', kind: 'boolean' }, { key: 'createTime', label: '创建时间', kind: 'date' }],
    fields: [{ key: 'configName', label: '参数名称', required: true }, { key: 'configKey', label: '参数键名', required: true }, { key: 'configValue', label: '参数键值', required: true }, { key: 'configType', label: '系统内置', type: 'select', options: [{ label: '是', value: 'Y' }, { label: '否', value: 'N' }], required: true }, { key: 'remark', label: '备注', type: 'textarea' }], defaults: { configType: 'N' },
  },
  customer: {
    key: 'customer', title: '客户管理', eyebrow: 'BUSINESS / CUSTOMERS', description: '维护客户档案、联系人信息和业务状态。', endpoint: '/business/customer', idKey: 'customerId', permission: 'business:customer', exportable: true,
    filters: [{ key: 'customerName', label: '客户名称' }, { key: 'contactName', label: '联系人' }, { key: 'phone', label: '手机号' }],
    columns: [{ key: 'customerId', label: '编号' }, { key: 'customerName', label: '客户名称' }, { key: 'ownerName', label: '负责人' }, { key: 'deptName', label: '所属部门' }, { key: 'contactName', label: '联系人' }, { key: 'phone', label: '电话' }, { key: 'email', label: '邮箱' }, { key: 'status', label: '状态', kind: 'status' }, { key: 'createTime', label: '创建时间', kind: 'date' }],
    fields: [{ key: 'customerName', label: '客户名称', required: true }, { key: 'contactName', label: '联系人' }, { key: 'phone', label: '电话' }, { key: 'email', label: '邮箱' }, { key: 'status', label: '状态', type: 'select', options: statusOptions, required: true }, { key: 'remark', label: '备注', type: 'textarea' }], defaults: { status: '0' },
  },
  online: {
    key: 'online', title: '在线用户', eyebrow: 'MONITOR / SESSIONS', description: '查看活跃会话并对异常会话执行强制退出。', endpoint: '/monitor/online', idKey: 'tokenId', permission: 'monitor:online', paginated: false, deleteLabel: '强制退出',
    filters: [{ key: 'userName', label: '用户名称' }, { key: 'ipaddr', label: '登录地址' }],
    columns: [{ key: 'tokenId', label: '会话编号' }, { key: 'userName', label: '登录名称' }, { key: 'deptName', label: '所属部门' }, { key: 'ipaddr', label: '主机' }, { key: 'loginLocation', label: '登录地点' }, { key: 'os', label: '操作系统' }, { key: 'browser', label: '浏览器' }, { key: 'loginTime', label: '登录时间', kind: 'date' }],
  },
}
