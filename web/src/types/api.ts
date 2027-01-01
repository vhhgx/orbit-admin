export interface ApiResponse<T = unknown> {
  code: number
  msg: string
  data?: T
  rows?: unknown[]
  total?: number
  [key: string]: unknown
}

export interface PageResult<T> {
  rows: T[]
  total: number
}

export interface UserSummary {
  userId: number
  deptId?: number
  userName: string
  nickName: string
  email?: string
  phonenumber?: string
  sex?: string
  avatar?: string
  status: string
  delFlag?: string
  loginIp?: string
  loginDate?: string
  pwdUpdateDate?: string
  createTime?: string
  createBy?: string
  updateTime?: string
  updateBy?: string
  remark?: string
  dept?: { deptId: number; deptName: string }
  roles?: Array<{ roleId: number; roleName: string; roleKey: string }>
}

export interface LoginUserInfo {
  user: UserSummary
  roles: string[]
  permissions: string[]
  enterpriseLogin?: boolean
  isDefaultModifyPwd?: boolean
  isPasswordExpired?: boolean
}

export interface DictDataItem {
  label: string
  value: string
  listClass?: string
  cssClass?: string
}

export interface RouterNode {
  name?: string
  path: string
  hidden?: boolean
  redirect?: string
  component?: string
  alwaysShow?: boolean
  meta?: {
    title?: string
    icon?: string
    noCache?: boolean
    link?: string | null
  }
  children?: RouterNode[]
}
