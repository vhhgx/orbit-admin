import { defineStore } from 'pinia'

import { workspaceKey, session } from '@/lib/enterprise'

export interface WorkspaceTab {
  title: string
  path: string
  closable: boolean
  /** 对应 view 组件的 name(keep-alive include 匹配用) */
  name?: string
}

/** 路由 name → view 组件 name(与 router/index.ts 中 component 对应) */
const ROUTE_VIEW_NAMES: Record<string, string> = {
  dashboard: 'DashboardView',
  users: 'UsersView',
  'user-role-authorization': 'AuthorizationView',
  roles: 'RolesView',
  'role-user-authorization': 'AuthorizationView',
  menus: 'TreeResourceView',
  departments: 'TreeResourceView',
  customers: 'ResourceView',
  posts: 'ResourceView',
  dictionaries: 'ResourceView',
  'dictionary-data': 'DictDataView',
  configs: 'ResourceView',
  notices: 'NoticesView',
  'operation-logs': 'AuditLogView',
  'login-logs': 'AuditLogView',
  'online-users': 'ResourceView',
  jobs: 'JobsView',
  'job-logs': 'JobLogView',
  druid: 'EmbeddedToolView',
  server: 'ServerView',
  cache: 'CacheView',
  'cache-list': 'CacheListView',
  'form-builder': 'FormBuilderView',
  generator: 'GeneratorView',
  'generator-edit': 'GeneratorEditView',
  swagger: 'EmbeddedToolView',
  profile: 'ProfileView',
}

export function viewNameOfRoute(routeName: unknown): string | undefined {
  return typeof routeName === 'string' ? ROUTE_VIEW_NAMES[routeName] : undefined
}

function loadTabs(): WorkspaceTab[] {
  try {
    const raw = session.getItem(workspaceKey())
    if (!raw) return []
    const value = JSON.parse(raw) as unknown
    if (!Array.isArray(value)) return []
    return value.filter((item): item is WorkspaceTab => Boolean(
      item && typeof item === 'object'
      && typeof (item as WorkspaceTab).title === 'string'
      && typeof (item as WorkspaceTab).path === 'string'
      && (item as WorkspaceTab).path.startsWith('/'),
    ))
  } catch {
    return []
  }
}

function uniqueNames(tabs: WorkspaceTab[]): string[] {
  return [...new Set(tabs.map((item) => item.name).filter((name): name is string => Boolean(name)))]
}

function initialTabs(): WorkspaceTab[] {
  return [
    { title: '总览', path: '/index', closable: false, name: 'DashboardView' },
    ...loadTabs().filter((item) => item.path !== '/index').map((item) => ({ ...item, closable: true })),
  ]
}

export const useWorkspaceStore = defineStore('workspace', {
  state: () => {
    const tabs = initialTabs()
    return {
      tabs,
      cachedNames: uniqueNames(tabs),
    }
  },
  actions: {
    visit(tab: Omit<WorkspaceTab, 'closable'> & { closable?: boolean }) {
      const existing = this.tabs.find((item) => item.path === tab.path)
      if (existing) {
        existing.title = tab.title
        if (tab.name) existing.name = tab.name
      } else {
        this.tabs.push({ ...tab, closable: tab.closable ?? tab.path !== '/index' })
        this.persist()
      }
      this.syncCached()
    },
    close(path: string) {
      this.tabs = this.tabs.filter((item) => !item.closable || item.path !== path)
      this.persist()
      this.syncCached()
    },
    closeOthers(path: string) {
      this.tabs = this.tabs.filter((item) => !item.closable || item.path === path)
      this.persist()
      this.syncCached()
    },
    closeLeft(path: string) {
      const index = this.tabs.findIndex((item) => item.path === path)
      if (index < 0) return
      this.tabs = this.tabs.filter((item, i) => !item.closable || i >= index)
      this.persist()
      this.syncCached()
    },
    closeRight(path: string) {
      const index = this.tabs.findIndex((item) => item.path === path)
      if (index < 0) return
      this.tabs = this.tabs.filter((item, i) => !item.closable || i <= index)
      this.persist()
      this.syncCached()
    },
    closeAll() {
      this.tabs = this.tabs.filter((item) => !item.closable)
      this.persist()
      this.syncCached()
    },
    /** 刷新页面前临时剔除缓存,KeepAlive 会卸载该组件的所有缓存实例 */
    dropCached(name: string) {
      this.cachedNames = this.cachedNames.filter((item) => item !== name)
    },
    addCached(name: string) {
      if (name && !this.cachedNames.includes(name)) this.cachedNames.push(name)
    },
    clear() {
      this.tabs = [{ title: '总览', path: '/index', closable: false, name: 'DashboardView' }]
      session.removeItem(workspaceKey())
      this.syncCached()
    },
    persist() {
      session.setItem(workspaceKey(), JSON.stringify(this.tabs.filter((item) => item.closable)))
    },
    syncCached() {
      this.cachedNames = uniqueNames(this.tabs)
    },
  },
})
