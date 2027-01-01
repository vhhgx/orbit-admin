<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { LayoutGrid, ChartNoAxesColumn, ClipboardList, Mail, Building2, ChevronDown, Command, LockKeyhole, LogOut, Maximize, Menu, Minimize, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun, UserRound, X } from 'lucide-vue-next'
import { DropdownMenuItem } from 'reka-ui'
import AppLogo from '@/components/app/AppLogo.vue'
import AppTabs from '@/components/app/AppTabs.vue'
import SearchResults from '@/components/app/SearchResults.vue'
import NoticeCenter from '@/components/app/NoticeCenter.vue'
import TaskCenter from '@/components/app/TaskCenter.vue'
import { selectCompany, validCompany } from '@/lib/enterprise'
import { Button, Dialog, DropdownMenu, Input } from '@/components/ui'
import { deliveryNavigation, buildNavigation, fallbackNavigation, quickActions, type NavigationItem } from '@/config/navigation'
import { initials } from '@/lib/utils'
import { useBrandStore } from '@/stores/brand'
import { useAuthStore } from '@/stores/auth'
import { useLockStore } from '@/stores/lock'
import { useThemeStore } from '@/stores/theme'
import { useWorkspaceStore } from '@/stores/workspace'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const brand = useBrandStore()
const lock = useLockStore()
const theme = useThemeStore()
const workspace = useWorkspaceStore()
const collapsed = ref(false)
const mobileOpen = ref(false)
const searchOpen = ref(false)
const query = ref('')
const refreshKey = ref(0)
const isFullscreen = ref(false)

const cachedNames = computed(() => workspace.cachedNames)

/** 刷新当前页签:先从 keep-alive 缓存剔除该组件,再变更 key 强制重建 */
function pausePage(el: Element) { el.setAttribute('inert', '') }
function resumePage(el: Element) { el.removeAttribute('inert') }

async function refreshView() {
  const name = workspace.tabs.find((tab) => tab.path === route.fullPath)?.name
  if (name) {
    workspace.dropCached(name)
    await nextTick()
  }
  refreshKey.value += 1
  if (name) workspace.addCached(name)
}

const groups = computed(() => {
  const source = [...(auth.routers.length ? buildNavigation(auth.routers) : fallbackNavigation)]
  if (source[0] && auth.modules.some(m => ['customer', 'equipment'].includes(m.id) && auth.can(m.prefix + ':list'))) {
    source[0] = { ...source[0], items: [
      ...source[0].items,
      { label: '我的待办', path: '/workspace/todo', icon: ClipboardList },
      { label: '业务消息', path: '/workspace/messages', icon: Mail },
      ...(auth.modules.some(m => auth.can(m.prefix + ':statistics')) ? [{ label: '工作负载', path: '/workspace/reports', icon: ChartNoAxesColumn }] : []),
    ] }
  }
  if (auth.isOwner) source.splice(1, 0, deliveryNavigation)
  if (auth.isOwner && (auth.platform || auth.enterprise)) source.splice(1, 0, {
    label: '企业服务', items: [{ label: auth.platform ? '企业运营台' : '企业与套餐', path: auth.platform ? '/platform' : '/delivery/company', icon: Building2 }],
  })
  return source.map((group) => ({
    ...group,
    items: group.items.filter((item) => auth.can(item.permission)),
  })).filter((group) => group.items.length)
})

const matches = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase('zh-CN')
  if (!keyword) return groups.value.flatMap((group) => group.items).slice(0, 8)
  return groups.value.flatMap((group) => group.items)
    .filter((item) => `${item.label} ${item.path}`.toLocaleLowerCase('zh-CN').includes(keyword))
    .slice(0, 8)
})

function isActive(item: NavigationItem) {
  return !item.external && (route.path === item.path || route.path.startsWith(`${item.path}/`))
}

/** 面包屑第一级:当前路由所在的导航分组名,找不到时回落到原标题 */
const breadcrumbGroup = computed(() => groups.value.find((group) =>
  group.items.some((item) => !item.external && (route.path === item.path || route.path.startsWith(`${item.path}/`))),
)?.label)

async function toggleFullscreen() {
  if (document.fullscreenElement) {
    await document.exitFullscreen()
  } else {
    await document.documentElement.requestFullscreen()
  }
}

function syncFullscreen() {
  isFullscreen.value = Boolean(document.fullscreenElement)
}

async function navigate(item: Pick<NavigationItem, 'path' | 'external'> | string) {
  const target = typeof item === 'string' ? { path: item, external: false } : item
  mobileOpen.value = false
  searchOpen.value = false
  query.value = ''
  if (target.external) {
    window.open(target.path, '_blank', 'noopener,noreferrer')
    return
  }
  await router.push(target.path)
}

const switchOpen = ref(false)
const targetCompany = ref('')
async function switchWorkspace() {
  if (targetCompany.value && !validCompany(targetCompany.value)) return
  try { await auth.logout() } finally {
    workspace.clear()
    lock.unlock()
    selectCompany(targetCompany.value)
  }
}

async function logout() {
  await auth.logout()
  lock.unlock()
  workspace.clear()
  await router.replace('/login')
}

async function lockScreen() {
  lock.lock(route.fullPath)
  await router.push('/lock')
}

function onShortcut(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    searchOpen.value = !searchOpen.value
  }
  if (event.key === 'Escape') {
    searchOpen.value = false
    mobileOpen.value = false
  }
}

onMounted(() => {
  window.addEventListener('keydown', onShortcut)
  document.addEventListener('fullscreenchange', syncFullscreen)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onShortcut)
  document.removeEventListener('fullscreenchange', syncFullscreen)
})
</script>

<template>
  <div class="min-h-screen bg-background">
    <aside
      class="fixed inset-y-0 left-0 z-40 hidden border-r border-[var(--sidebar-border)] bg-[var(--sidebar)] text-white transition-[width] duration-200 lg:flex lg:flex-col"
      :class="collapsed ? 'w-[72px]' : 'w-[248px]'"
    >
      <div class="flex h-16 items-center border-b border-[var(--sidebar-border)] px-4" :class="collapsed && 'justify-center px-2'">
        <AppLogo :compact="collapsed" inverse />
      </div>
      <nav class="scrollbar-thin flex-1 overflow-y-auto px-3 py-4" aria-label="主导航">
        <div v-for="group in groups" :key="group.label" class="mb-5">
          <p v-if="!collapsed" class="mb-1.5 px-2 text-[10px] font-semibold uppercase text-[var(--sidebar-muted)]">{{ group.label }}</p>
          <div class="space-y-1">
            <a
              v-for="item in group.items.filter((entry) => entry.external)"
              :key="item.path"
              :href="item.path"
              target="_blank"
              rel="noopener noreferrer"
              :title="collapsed ? item.label : undefined"
              class="focus-ring group flex h-9 items-center rounded-md text-[13px] text-[#c7cac5] transition-colors hover:bg-white/8 hover:text-white"
              :class="collapsed ? 'justify-center px-2' : 'gap-3 px-2.5'"
            >
              <component :is="item.icon" class="size-4 shrink-0" :stroke-width="1.8" />
              <span v-if="!collapsed" class="truncate">{{ item.label }}</span>
            </a>
            <RouterLink
              v-for="item in group.items.filter((entry) => !entry.external)"
              :key="item.path"
              :to="item.path"
              :title="collapsed ? item.label : undefined"
              class="focus-ring group flex h-9 items-center rounded-md text-[13px] transition-colors"
              :class="[
                collapsed ? 'justify-center px-2' : 'gap-3 px-2.5',
                isActive(item) ? 'nav-active' : 'text-[#c7cac5] hover:bg-white/8 hover:text-white',
              ]"
            >
              <component :is="item.icon" class="size-4 shrink-0" :stroke-width="1.8" />
              <span v-if="!collapsed" class="truncate">{{ item.label }}</span>
            </RouterLink>
          </div>
        </div>
      </nav>
      <button class="flex h-11 items-center justify-center border-t border-[var(--sidebar-border)] text-[var(--sidebar-muted)] hover:text-white" :aria-label="collapsed ? '展开导航' : '收起导航'" @click="collapsed = !collapsed">
        <PanelLeftOpen v-if="collapsed" class="size-4" />
        <PanelLeftClose v-else class="size-4" />
      </button>
    </aside>

    <div class="transition-[padding] duration-200" :class="collapsed ? 'lg:pl-[72px]' : 'lg:pl-[248px]'">
      <header class="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-border bg-background/92 px-4 backdrop-blur-md sm:px-6">
        <Button variant="ghost" size="icon" class="lg:hidden" aria-label="打开导航" @click="mobileOpen = true"><Menu /></Button>
        <div class="min-w-0 flex-1">
          <p class="truncate text-[10px] font-semibold uppercase text-muted-foreground">{{ brand.value.name }} / {{ breadcrumbGroup || route.meta.title || '工作台' }}</p>
          <p class="truncate text-sm font-medium">{{ route.meta.title || '管理控制台' }}</p>
        </div>
        <button class="hidden h-9 w-64 items-center gap-2 rounded-md border border-input bg-card px-3 text-left text-sm text-muted-foreground hover:border-foreground/30 sm:flex" @click="searchOpen = true">
          <Search class="size-4" /><span class="flex-1">搜索功能</span><kbd class="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px]">⌘ K</kbd>
        </button>
        <DropdownMenu v-if="auth.modules.length > 1">
          <template #trigger><Button size="icon" variant="ghost" aria-label="切换应用"><LayoutGrid /></Button></template>
          <DropdownMenuItem v-for="app in auth.modules" :key="app.id" class="cursor-default rounded px-2.5 py-2 outline-none data-[highlighted]:bg-muted" @select="navigate(app.path)">
            <span class="block font-medium">{{ app.title }}</span><span class="text-xs text-muted-foreground">{{ app.roles.join('、') }}</span>
          </DropdownMenuItem>
        </DropdownMenu>
        <TaskCenter />
        <NoticeCenter />
        <Button variant="ghost" size="icon" :aria-label="isFullscreen ? '退出全屏' : '进入全屏'" @click="toggleFullscreen">
          <Minimize v-if="isFullscreen" /><Maximize v-else />
        </Button>
        <Button variant="ghost" size="icon" :aria-label="theme.mode === 'dark' ? '切换到浅色模式' : '切换到深色模式'" @click="theme.toggle()">
          <Sun v-if="theme.mode === 'dark'" /><Moon v-else />
        </Button>
        <DropdownMenu>
          <template #trigger>
            <button class="focus-ring flex h-9 items-center gap-2 rounded-md px-1.5 hover:bg-muted">
              <span class="grid size-7 place-items-center rounded bg-foreground text-[11px] font-bold text-background">{{ initials(auth.displayName) }}</span>
              <span class="hidden max-w-24 truncate text-sm font-medium sm:block">{{ auth.displayName }}</span>
              <ChevronDown class="hidden size-3.5 text-muted-foreground sm:block" />
            </button>
          </template>
          <DropdownMenuItem class="flex cursor-default items-center gap-2 rounded px-2.5 py-2 outline-none data-[highlighted]:bg-muted" @select="navigate('/user/profile')"><UserRound class="size-4" />个人中心</DropdownMenuItem>
          <DropdownMenuItem
            v-for="item in quickActions"
            :key="item.path"
            class="flex cursor-default items-center gap-2 rounded px-2.5 py-2 outline-none data-[highlighted]:bg-muted"
            @select="navigate(item.path)"
          ><component :is="item.icon" class="size-4" />{{ item.label }}</DropdownMenuItem>
          <DropdownMenuItem v-if="auth.enterprise || auth.platform" class="flex cursor-default items-center gap-2 rounded px-2.5 py-2 outline-none data-[highlighted]:bg-muted" @select="switchOpen = true"><Building2 class="size-4" />切换企业</DropdownMenuItem>
          <DropdownMenuItem class="flex cursor-default items-center gap-2 rounded px-2.5 py-2 outline-none data-[highlighted]:bg-muted" @select="lockScreen"><LockKeyhole class="size-4" />锁定屏幕</DropdownMenuItem>
          <DropdownMenuItem class="flex cursor-default items-center gap-2 rounded px-2.5 py-2 text-destructive outline-none data-[highlighted]:bg-muted" @select="logout"><LogOut class="size-4" />退出登录</DropdownMenuItem>
        </DropdownMenu>
      </header>

      <AppTabs @refresh="refreshView" />
      <div v-if="auth.enterprise?.readonly" role="status" class="border-b border-border bg-muted px-6 py-2 text-sm">企业已到期或正在交接，当前仅可读取和下载。</div>
      <Dialog v-model:open="switchOpen" title="切换企业" width="26rem">
        <form class="space-y-4" @submit.prevent="switchWorkspace">
          <p class="rh-hint">当前为 {{ auth.enterprise?.name || '平台工作区' }}。切换将退出本页登录并清除已打开的页签，请先保存修改。</p>
          <label class="rh-field">目标企业代码<Input v-model.trim="targetCompany" placeholder="留空返回平台工作区" /></label>
          <Button type="submit" :disabled="!!targetCompany && !validCompany(targetCompany)">退出并切换</Button>
        </form>
      </Dialog>

      <main class="paper-grid min-h-[calc(100vh-6.5rem)] p-4 sm:p-6 lg:p-8">
        <aside v-if="auth.rehearsal" role="status" class="mb-4 rounded-md border border-accent/40 bg-card px-4 py-3 text-sm">
          <strong class="text-accent">演练环境</strong>　写入会保存在当前数据库。定时任务、企业登录和外部消息、收款回调均已暂停。
        </aside>
        <RouterView v-slot="{ Component }">
          <Transition name="page" mode="out-in" @before-leave="pausePage" @before-enter="resumePage" @leave-cancelled="resumePage">
            <KeepAlive :include="cachedNames">
              <component :is="Component" :key="`${route.fullPath}:${refreshKey}`" />
            </KeepAlive>
          </Transition>
        </RouterView>
      </main>
    </div>

    <Transition name="fade">
      <div v-if="mobileOpen" class="fixed inset-0 z-50 bg-black/45 lg:hidden" @click.self="mobileOpen = false">
        <aside class="flex h-full w-[280px] flex-col bg-[var(--sidebar)] text-white">
          <div class="flex h-16 items-center justify-between border-b border-[var(--sidebar-border)] px-4"><AppLogo inverse /><Button variant="ghost" size="icon" class="text-white hover:bg-white/10" aria-label="关闭导航" @click="mobileOpen = false"><X /></Button></div>
          <nav class="scrollbar-thin flex-1 overflow-y-auto p-3" aria-label="移动端主导航">
            <div v-for="group in groups" :key="group.label" class="mb-5">
              <p class="mb-1 px-2 text-[10px] font-semibold uppercase text-[var(--sidebar-muted)]">{{ group.label }}</p>
              <a
                v-for="item in group.items.filter((entry) => entry.external)"
                :key="item.path"
                :href="item.path"
                target="_blank"
                rel="noopener noreferrer"
                class="flex h-10 items-center gap-3 rounded-md px-2.5 text-sm text-[#c7cac5]"
                @click="mobileOpen = false"
              ><component :is="item.icon" class="size-4" />{{ item.label }}</a>
              <RouterLink
                v-for="item in group.items.filter((entry) => !entry.external)"
                :key="item.path"
                :to="item.path"
                class="flex h-10 items-center gap-3 rounded-md px-2.5 text-sm text-[#c7cac5]"
                :class="isActive(item) && 'nav-active'"
                @click="mobileOpen = false"
              ><component :is="item.icon" class="size-4" />{{ item.label }}</RouterLink>
            </div>
          </nav>
        </aside>
      </div>
    </Transition>

    <Transition name="fade">
      <div v-if="searchOpen" class="fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-4 pt-[12vh] backdrop-blur-[2px]" @click.self="searchOpen = false">
        <section class="w-full max-w-xl overflow-hidden rounded-md border border-border bg-popover shadow-2xl">
          <div class="flex items-center gap-3 border-b border-border px-4"><Command class="size-4 text-muted-foreground" /><Input v-model="query" autofocus maxlength="64" placeholder="搜索菜单、业务记录或待办" class="h-12 border-0 bg-transparent px-0 shadow-none outline-none" /></div>
          <div class="max-h-[62vh] overflow-y-auto p-2">
            <SearchResults :query="query" :matched="Boolean(matches.length)" @navigate="navigate" />
            <button v-for="item in matches" :key="item.path" class="flex w-full items-center gap-3 rounded px-3 py-2.5 text-left hover:bg-muted" @click="navigate(item)"><component :is="item.icon" class="size-4 text-muted-foreground" /><span class="flex-1">{{ item.label }}</span><span class="max-w-44 truncate text-xs text-muted-foreground">{{ item.path }}</span></button>
 
          </div>
        </section>
      </div>
    </Transition>
  </div>
</template>

<style scoped lang="scss">
.nav-active { background: #fff; color: #171918; }
.fade-enter-active, .fade-leave-active { transition: opacity .18s ease; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
</style>
