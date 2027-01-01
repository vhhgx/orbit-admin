import {
  Activity,
  ArchiveRestore,
  Bell,
  BookOpenText,
  Boxes,
  Braces,
  BriefcaseBusiness,
  Building2,
  CircleGauge,
  ClipboardList,
  Code2,
  Database,
  ExternalLink,
  FileClock,
  FileText,
  FormInput,
  KeyRound,
  LifeBuoy,
  ListTree,
  Network,
  ServerCog,
  Settings2,
  ShieldCheck,
  Users,
  type LucideIcon,
} from 'lucide-vue-next'
import { publicationIssue, resolvePage } from '../../../src/shared/page-catalog'
import type { RouterNode } from '@/types/api'
import { resolveIconOrDefault } from '@/config/icons'

export interface NavigationItem {
  label: string
  path: string
  icon: LucideIcon
  permission?: string
  canonical?: string
  external?: boolean
}

export interface NavigationGroup {
  label: string
  items: NavigationItem[]
}

export const deliveryNavigation: NavigationGroup = {
  label: '项目交付',
  items: [
    { label: '交付向导', path: '/delivery/setup', icon: Settings2 },
    { label: '模块管理', path: '/delivery/modules', icon: Boxes },
    { label: '配置迁移', path: '/delivery/settings', icon: FileText },
    { label: '组织与身份', path: '/delivery/identity', icon: Users },
    { label: '升级与恢复', path: '/delivery/release', icon: ArchiveRestore },
    { label: '现场支持', path: '/delivery/support', icon: LifeBuoy },
    { label: '权限解释', path: '/delivery/access', icon: ShieldCheck },
  ],
}

export const fallbackNavigation: NavigationGroup[] = [
  {
    label: '工作台',
    items: [{ label: '总览', path: '/index', icon: CircleGauge }, { label: '个人收件箱', path: '/inbox', icon: Bell }],
  },
  {
    label: '系统管理',
    items: [
      { label: '用户管理', path: '/system/user', icon: Users, permission: 'system:user:list' },
      { label: '角色管理', path: '/system/role', icon: ShieldCheck, permission: 'system:role:list' },
      { label: '菜单管理', path: '/system/menu', icon: ListTree, permission: 'system:menu:list' },
      { label: '部门管理', path: '/system/dept', icon: Building2, permission: 'system:dept:list' },
      { label: '岗位管理', path: '/system/post', icon: BriefcaseBusiness, permission: 'system:post:list' },
      { label: '字典管理', path: '/system/dict', icon: BookOpenText, permission: 'system:dict:list' },
      { label: '参数设置', path: '/system/config', icon: Settings2, permission: 'system:config:list' },
      { label: '通知公告', path: '/system/notice', icon: Bell, permission: 'system:notice:list' },
      { label: '操作日志', path: '/system/log/operlog', icon: ClipboardList, permission: 'monitor:operlog:list' },
      { label: '登录日志', path: '/system/log/logininfor', icon: FileClock, permission: 'monitor:logininfor:list' },
    ],
  },
  {
    label: '系统监控',
    items: [
      { label: '在线用户', path: '/monitor/online', icon: Activity, permission: 'monitor:online:list' },
      { label: '定时任务', path: '/monitor/job', icon: FileText, permission: 'monitor:job:list' },
      { label: '数据监控', path: '/monitor/druid', icon: Database, permission: 'monitor:druid:list' },
      { label: '服务监控', path: '/monitor/server', icon: ServerCog, permission: 'monitor:server:list' },
      { label: '缓存监控', path: '/monitor/cache', icon: Boxes, permission: 'monitor:cache:list' },
      { label: '缓存列表', path: '/monitor/cacheList', icon: Network, permission: 'monitor:cache:list' },
    ],
  },
  {
    label: '系统工具',
    items: [
      { label: '表单构建', path: '/tool/build', icon: FormInput, permission: 'tool:build:list' },
      { label: '代码生成', path: '/tool/gen', icon: Code2, permission: 'tool:gen:list' },
      { label: '系统接口', path: '/tool/swagger', icon: Braces, permission: 'tool:swagger:list' },
    ],
  },
]

export function buildNavigation(routers: RouterNode[]): NavigationGroup[] {
  if (!routers.length) return fallbackNavigation

  const groups: NavigationGroup[] = [{
    label: '工作台',
    items: [{ label: '总览', path: '/index', icon: CircleGauge }, { label: '个人收件箱', path: '/inbox', icon: Bell }],
  }]
  const externalItems: NavigationItem[] = []

  for (const node of routers.filter((item) => !item.hidden)) {
    const rootPath = resolvePath('', node.path)
    const items = collectLeafItems(node, '', rootPath)
    if (items.length) {
      const internal = items.filter((item) => !item.external)
      externalItems.push(...items.filter((item) => item.external))
      if (internal.length) groups.push({ label: node.meta?.title || '功能导航', items: internal })
    }
  }

  if (externalItems.length) groups.push({ label: '外部资源', items: externalItems })
  return groups
}

function collectLeafItems(node: RouterNode, parentPath: string, resolvedPath?: string): NavigationItem[] {
  if (node.hidden) return []
  const link = node.meta?.link || (isExternal(node.path) ? node.path : undefined)
  const currentPath = link || resolvedPath || resolvePath(parentPath, node.path)
  const visibleChildren = (node.children || []).filter((child) => !child.hidden)

  if (visibleChildren.length) {
    return visibleChildren.flatMap((child) => collectLeafItems(child, currentPath))
  }

  if (!link && (node.component === 'Layout' || node.component === 'ParentView')) return []
  if (!link && publicationIssue(node.component || '', currentPath)) return []
  return [{
    canonical: link ? undefined : resolvePage(node.component || ''),
    label: node.meta?.title || node.name || '未命名功能',
    path: currentPath,
    icon: link ? ExternalLink : resolveIconOrDefault(node.meta?.icon),
    external: Boolean(link),
  }]
}

function resolvePath(parent: string, child: string): string {
  if (isExternal(child)) return child
  if (child.startsWith('/')) return normalizePath(child)
  return normalizePath(`${parent}/${child}`)
}

function normalizePath(path: string): string {
  const normalized = path.replace(/\/{2,}/g, '/')
  return normalized.startsWith('/') ? normalized : `/${normalized}`
}

function isExternal(path: string): boolean {
  return /^(https?:|mailto:|tel:)/.test(path)
}

export const quickActions = [
  { label: '修改密码', path: '/user/profile?tab=password', icon: KeyRound },
  { label: '个人资料', path: '/user/profile', icon: Boxes },
]
