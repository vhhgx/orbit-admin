import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { buildNavigation } from '@/config/navigation'
import type { RouterNode } from '@/types/api'
import { useAuthStore } from '@/stores/auth'
import { useLockStore } from '@/stores/lock'

import { extensionPages } from '../../../src/shared/extension-pages'
import type { Component } from 'vue'

const installedPages = import.meta.glob<{ default: Component }>('../extensions/*/index.vue')
const extensionRoutes: RouteRecordRaw[] = extensionPages.map(({ id, title }) => ({
  path: 'business/' + id, name: 'extension-' + id,
  component: installedPages['../extensions/' + id + '/index.vue'],
  meta: { title, permission: 'business:' + id + ':list', module: id },
}))

const routes: RouteRecordRaw[] = [
  { path: '/sso/callback', name: 'sso-callback', component: () => import('@/views/auth/CallbackView.vue'), meta: { public: true } },
  { path: '/login', name: 'login', component: () => import('@/views/auth/LoginView.vue'), meta: { public: true } },
  { path: '/register', name: 'register', component: () => import('@/views/auth/RegisterView.vue'), meta: { public: true } },
  { path: '/401', name: 'unauthorized', component: () => import('@/views/error/UnauthorizedView.vue'), meta: { public: true } },
  { path: '/lock', name: 'lock', component: () => import('@/views/auth/LockView.vue'), meta: { lockScreen: true } },
  {
    path: '/',
    name: 'shell',
    component: () => import('@/layouts/AppShell.vue'),
    children: [
      ...extensionRoutes,
      { path: 'workspace/todo', name: 'todo', component: () => import('@/views/work/WorkBoard.vue'), meta: { title: '我的待办' } },
      { path: 'workspace/reports', name: 'work-reports', component: () => import('@/views/work/WorkBoard.vue'), props: { report: true }, meta: { title: '工作负载' } },
      { path: 'workspace/messages', name: 'messages', component: () => import('@/views/work/MessagesView.vue'), meta: { title: '业务消息' } },
      { path: 'platform', name: 'platform', component: () => import('@/views/delivery/HostingView.vue'), meta: { title: '企业运营台', ownerOnly: true } },
      { path: 'delivery/company', name: 'company', component: () => import('@/views/delivery/HostingView.vue'), meta: { title: '企业与套餐', ownerOnly: true } },
      { path: '', redirect: '/index' },
      { path: 'index', name: 'dashboard', component: () => import('@/views/dashboard/DashboardView.vue'), meta: { title: '总览' } },
      { path: 'delivery/support', name: 'support', component: () => import('@/views/delivery/SupportView.vue'), meta: { title: '现场支持', ownerOnly: true } },
      { path: 'delivery/release', name: 'release', component: () => import('@/views/delivery/ReleaseView.vue'), meta: { title: '升级与恢复', ownerOnly: true } },
      { path: 'delivery/identity', name: 'identity', component: () => import('@/views/delivery/IdentityView.vue'), meta: { title: '组织与身份', ownerOnly: true } },
      { path: 'delivery/settings', name: 'delivery-settings', component: () => import('@/views/delivery/SettingsView.vue'), meta: { title: '配置迁移', ownerOnly: true } },
      { path: 'delivery/setup', name: 'delivery-setup', component: () => import('@/views/delivery/SetupView.vue'), meta: { title: '交付向导', ownerOnly: true } },
      { path: 'delivery/access', name: 'access', component: () => import('@/views/delivery/AccessView.vue'), meta: { title: '权限解释', ownerOnly: true } },
      { path: 'delivery/modules', name: 'delivery-modules', component: () => import('@/views/delivery/ModulesView.vue'), meta: { title: '模块管理', ownerOnly: true } },
      { path: 'inbox', name: 'inbox', component: () => import('@/views/dashboard/InboxView.vue'), meta: { title: '个人收件箱' } },
      { path: 'system/user', name: 'users', component: () => import('@/views/system/UsersView.vue'), meta: { title: '用户管理', permission: 'system:user:list' } },
      { path: 'system/user-auth/role/:userId', name: 'user-role-authorization', component: () => import('@/views/system/AuthorizationView.vue'), props: { mode: 'user-roles' }, meta: { title: '分配角色', permission: 'system:user:edit' } },
      { path: 'system/role', name: 'roles', component: () => import('@/views/system/RolesView.vue'), meta: { title: '角色管理', permission: 'system:role:list' } },
      { path: 'system/role-auth/user/:roleId', name: 'role-user-authorization', component: () => import('@/views/system/AuthorizationView.vue'), props: { mode: 'role-users' }, meta: { title: '分配用户', permission: 'system:role:edit' } },
      { path: 'system/menu', name: 'menus', component: () => import('@/views/system/TreeResourceView.vue'), props: { resource: 'menu' }, meta: { title: '菜单管理', permission: 'system:menu:list' } },
      { path: 'system/dept', name: 'departments', component: () => import('@/views/system/TreeResourceView.vue'), props: { resource: 'dept' }, meta: { title: '部门管理', permission: 'system:dept:list' } },
      { path: 'system/post', name: 'posts', component: () => import('@/views/resources/ResourceView.vue'), props: { resource: 'post' }, meta: { title: '岗位管理', permission: 'system:post:list' } },
      { path: 'system/dict', name: 'dictionaries', component: () => import('@/views/resources/ResourceView.vue'), props: { resource: 'dict' }, meta: { title: '字典管理', permission: 'system:dict:list' } },
      { path: 'system/dict-data/index/:dictId', name: 'dictionary-data', component: () => import('@/views/system/DictDataView.vue'), meta: { title: '字典数据', permission: 'system:dict:list' } },
      { path: 'system/config', name: 'configs', component: () => import('@/views/resources/ResourceView.vue'), props: { resource: 'config' }, meta: { title: '参数设置', permission: 'system:config:list' } },
      { path: 'system/notice', name: 'notices', component: () => import('@/views/system/NoticesView.vue'), meta: { title: '通知公告', permission: 'system:notice:list' } },
      { path: 'system/log/operlog', name: 'operation-logs', component: () => import('@/views/monitor/AuditLogView.vue'), props: { kind: 'operation' }, meta: { title: '操作日志', permission: 'monitor:operlog:list' } },
      { path: 'system/log/logininfor', name: 'login-logs', component: () => import('@/views/monitor/AuditLogView.vue'), props: { kind: 'login' }, meta: { title: '登录日志', permission: 'monitor:logininfor:list' } },
      { path: 'monitor/online', name: 'online-users', component: () => import('@/views/resources/ResourceView.vue'), props: { resource: 'online' }, meta: { title: '在线用户', permission: 'monitor:online:list' } },
      { path: 'business/customer', name: 'customers', component: () => import('@/views/resources/ResourceView.vue'), props: { resource: 'customer' }, meta: { title: '客户管理', module: 'customer', permission: 'business:customer:list' } },
      { path: 'monitor/job', name: 'jobs', component: () => import('@/views/monitor/JobsView.vue'), meta: { title: '定时任务', permission: 'monitor:job:list' } },
      { path: 'monitor/job-log/index/:jobId', name: 'job-logs', component: () => import('@/views/monitor/JobLogView.vue'), meta: { title: '调度日志', permission: 'monitor:job:list' } },
      { path: 'monitor/druid', name: 'druid', component: () => import('@/views/tools/EmbeddedToolView.vue'), props: { kind: 'druid' }, meta: { title: '数据监控', permission: 'monitor:druid:list' } },
      { path: 'monitor/server', name: 'server', component: () => import('@/views/monitor/ServerView.vue'), meta: { title: '服务监控', permission: 'monitor:server:list' } },
      { path: 'monitor/cache', name: 'cache', component: () => import('@/views/monitor/CacheView.vue'), meta: { title: '缓存监控', permission: 'monitor:cache:list' } },
      { path: 'monitor/cacheList', name: 'cache-list', component: () => import('@/views/monitor/CacheListView.vue'), meta: { title: '缓存列表', permission: 'monitor:cache:list' } },
      { path: 'tool/build', name: 'form-builder', component: () => import('@/views/tools/FormBuilderView.vue'), meta: { title: '表单构建', permission: 'tool:build:list' } },
      { path: 'tool/gen', name: 'generator', component: () => import('@/views/tools/GeneratorView.vue'), meta: { title: '代码生成', permission: 'tool:gen:list' } },
      { path: 'tool/gen-edit/index/:tableId', name: 'generator-edit', component: () => import('@/views/tools/GeneratorEditView.vue'), meta: { title: '修改生成配置', permission: 'tool:gen:edit' } },
      { path: 'tool/swagger', name: 'swagger', component: () => import('@/views/tools/EmbeddedToolView.vue'), props: { kind: 'swagger' }, meta: { title: '系统接口', permission: 'tool:swagger:list' } },
      { path: 'user/profile', name: 'profile', component: () => import('@/views/profile/ProfileView.vue'), meta: { title: '个人中心' } },
    ],
  },
  { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('@/views/error/NotFoundView.vue'), meta: { public: true } },
]

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
})

let installed: RouterNode[] | undefined
const removers: Array<() => void> = []

function syncAliases(routers: RouterNode[]) {
  if (installed === routers) return false
  installed = routers
  for (const remove of removers.splice(0)) remove()
  const pages = routes.find(record => record.name === 'shell')!.children!
  for (const { items } of buildNavigation(routers)) {
    for (const item of items) {
      if (!item.canonical || item.path === item.canonical || router.resolve(item.path).name !== 'not-found') continue
      const base = pages.find(page => '/' + page.path === item.canonical)
      if (!base || !base.component) continue
      removers.push(router.addRoute('shell', {
        path: item.path.slice(1), name: 'alias:' + item.path,
        component: base.component, props: base.props, meta: { ...base.meta, title: item.label },
      }))
    }
  }
  return true
}

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  const lock = useLockStore()
  if (to.meta.public && (to.name !== 'not-found' || !auth.token)) return auth.token && (to.name === 'login' || to.name === 'register') ? '/index' : true
  if (!auth.token) return { name: 'login', query: { redirect: to.fullPath } }
  if (!auth.hydrated) {
    try { await auth.hydrate() } catch { auth.clear(); return { name: 'login', query: { redirect: to.fullPath } } }
  }
  if (syncAliases(auth.routers) && router.resolve(to.fullPath).name !== to.name) return to.fullPath
  if (lock.locked && to.name !== 'lock') return { name: 'lock' }
  if (!lock.locked && to.name === 'lock') return lock.returnPath || '/index'
  if (to.name === 'company' && !auth.enterprise || to.name === 'platform' && !auth.platform) return { name: 'unauthorized' }
  if (auth.enterprise && /^\/(?:tool\/(?:gen|swagger)|monitor\/(?:server|cache|job|druid))/.test(to.path)) return { name: 'unauthorized' }
  if (to.name === 'work-reports' && !auth.modules.some(m => auth.can(m.prefix + ':statistics'))) return { name: 'unauthorized' }
  if (to.meta.ownerOnly && !auth.isOwner) return { name: 'unauthorized' }
  if (to.meta.module && !auth.modules.some(item => item.id === to.meta.module)) return { name: 'unauthorized' }
  const permission = to.meta.permission as string | undefined
  return auth.can(permission) ? true : { name: 'unauthorized', query: { from: to.fullPath } }
})

declare module 'vue-router' {
  interface RouteMeta { module?: string; ownerOnly?: boolean; public?: boolean; lockScreen?: boolean; title?: string; permission?: string }
}
