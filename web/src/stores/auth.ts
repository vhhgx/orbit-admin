import { defineStore } from 'pinia'
import { clearDrafts } from '@/lib/draft'
import { accountKey, session } from '@/lib/enterprise'
import { apiBody, tokenStorage } from '@/lib/http'
import type { LoginUserInfo, RouterNode, UserSummary } from '@/types/api'

export interface ActiveModule { id: string; title: string; path: string; prefix: string; component: string; roles: string[] }
interface WorkspaceContext { rehearsal: boolean; platform: boolean; modules: ActiveModule[]; enterprise: { id: string; name: string; readonly: boolean } | null }
interface LoginInput { username: string; password: string; code?: string; uuid?: string }

export const useAuthStore = defineStore('auth', {
  state: () => ({
    token: tokenStorage().get(),
    user: null as UserSummary | null,
    roles: [] as string[],
    permissions: [] as string[],
    routers: [] as RouterNode[],
    modules: [] as ActiveModule[],
    enterprise: null as WorkspaceContext['enterprise'],
    rehearsal: false,
    platform: false,
    federated: false,
    hydrated: false,
  }),
  getters: {
    displayName: (state) => state.user?.nickName || state.user?.userName || '用户',
    isOwner: state => Number(state.user?.userId) === 1,
    isAdmin: (state) => state.roles.includes('admin'),
  },
  actions: {
    can(permission?: string) {
      if (!permission) return true
      const required = permission.split(':')
      return this.permissions.some(rule => {
        const parts = rule.split(':')
        return required.every((value, i) => parts[i] === '*' || parts[i] === value)
      })
    },
    async login(input: LoginInput) {
      const body = await apiBody<{ token: string }>({ url: '/login', method: 'POST', data: input })
      await this.startSession(String(body.token))
    },
    async startSession(token: string) {
      this.token = token
      tokenStorage().set(this.token)
      await this.hydrate()
    },
    async hydrate() {
      if (!this.token) return
      const [info, routers, workspace] = await Promise.all([

        apiBody<LoginUserInfo>({ url: '/getInfo', method: 'GET' }),
        apiBody<{ data: RouterNode[] }>({ url: '/getRouters', method: 'GET', params: { client: 'atelier' } }),
        apiBody<{ data: WorkspaceContext }>({ url: '/atelier/context' }),
      ])
      this.modules = workspace.data.modules
      this.enterprise = workspace.data.enterprise
      this.platform = workspace.data.platform
      this.rehearsal = !!workspace.data.rehearsal
      session.setItem(accountKey('atelier.member'), String(info.user.userId))
      this.federated = !!info.enterpriseLogin
      this.user = info.user
      this.roles = info.roles || []
      this.permissions = info.permissions || []
      this.routers = routers.data || []
      this.hydrated = true
    },
    async logout() {
      try { await apiBody({ url: '/logout', method: 'POST' }) } finally { this.clear() }
    },
    clear() {
      clearDrafts()
      tokenStorage().clear()
      this.token = ''
      this.user = null
      this.roles = []
      this.permissions = []
      this.routers = []
      this.modules = []
      this.enterprise = null
      this.federated = false
      this.platform = false
      this.rehearsal = false
      this.hydrated = false
    },
  },
})
