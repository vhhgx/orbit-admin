<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChevronsLeft, ChevronsRight, MoreHorizontal, RefreshCw, X } from 'lucide-vue-next'
import { Button, DropdownMenu, DropdownMenuItem } from '@/components/ui'
import { useWorkspaceStore, viewNameOfRoute, type WorkspaceTab } from '@/stores/workspace'

const emit = defineEmits<{ refresh: [] }>()
const route = useRoute()
const router = useRouter()
const workspace = useWorkspaceStore()
const strip = ref<HTMLElement | null>(null)
const ctxMenu = ref<{ x: number; y: number; tab: WorkspaceTab } | null>(null)

// Only move the strip. Restoring an active tab must not reset the page's vertical scroll.
function revealTab() {
  const container = strip.value
  const tab = container?.querySelector<HTMLElement>('[aria-selected="true"]')?.parentElement
  if (!container || !tab) return
  const bounds = container.getBoundingClientRect()
  const item = tab.getBoundingClientRect()
  if (item.left < bounds.left) container.scrollLeft += item.left - bounds.left
  else if (item.right > bounds.right) container.scrollLeft += item.right - bounds.right
}
let observer: ResizeObserver | undefined

watch(() => route.fullPath, async () => {
  workspace.visit({
    title: String(route.meta.title || '未命名页面'),
    path: route.fullPath,
    name: viewNameOfRoute(route.name),
  })
  await nextTick()
  revealTab()
}, { immediate: true })

/** 当前路由页签被关闭时,导航到剩余最后一个页签或 /index */
async function fallbackNavigate() {
  if (workspace.tabs.some((item) => item.path === route.fullPath)) return
  const last = workspace.tabs[workspace.tabs.length - 1]
  await router.push(last?.path || '/index')
}

async function closeTab(tab: WorkspaceTab) {
  workspace.close(tab.path)
  await fallbackNavigate()
}

async function closeOthers(tab: WorkspaceTab | undefined) {
  if (!tab) return
  workspace.closeOthers(tab.path)
  await fallbackNavigate()
}

async function closeLeft(tab: WorkspaceTab | undefined) {
  if (!tab) return
  workspace.closeLeft(tab.path)
  await fallbackNavigate()
}

async function closeRight(tab: WorkspaceTab | undefined) {
  if (!tab) return
  workspace.closeRight(tab.path)
  await fallbackNavigate()
}

async function closeAll() {
  workspace.closeAll()
  if (route.fullPath !== '/index') await router.push('/index')
}

function currentTab(): WorkspaceTab | undefined {
  return workspace.tabs.find((item) => item.path === route.fullPath)
}

function openContextMenu(event: MouseEvent, tab: WorkspaceTab) {
  event.preventDefault()
  const width = 160
  const x = Math.min(event.clientX, window.innerWidth - width - 8)
  ctxMenu.value = { x, y: event.clientY, tab }
}

function closeContextMenu() {
  ctxMenu.value = null
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeContextMenu()
}

onMounted(() => {
  observer = new ResizeObserver(revealTab)
  if (strip.value) observer.observe(strip.value)
  window.addEventListener('click', closeContextMenu)
  window.addEventListener('scroll', closeContextMenu, true)
  window.addEventListener('resize', closeContextMenu)
  window.addEventListener('keydown', onGlobalKeydown)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('click', closeContextMenu)
  window.removeEventListener('scroll', closeContextMenu, true)
  window.removeEventListener('resize', closeContextMenu)
  window.removeEventListener('keydown', onGlobalKeydown)
})
</script>

<template>
  <div class="sticky top-16 z-20 flex h-10 items-stretch border-b border-border bg-card/95 backdrop-blur-md">
    <div ref="strip" class="scrollbar-thin flex min-w-0 flex-1 overflow-x-auto px-2" role="tablist" aria-label="已打开页面">
      <div
        v-for="tab in workspace.tabs"
        :key="tab.path"
        class="group relative flex h-10 shrink-0 items-center border-r border-border/70"
        :class="route.fullPath === tab.path ? 'bg-background text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'"
        @contextmenu="openContextMenu($event, tab)"
      >
        <RouterLink
          :to="tab.path"
          class="focus-ring flex h-full min-w-0 items-center gap-2 px-3 text-xs font-medium"
          role="tab"
          :aria-selected="route.fullPath === tab.path"
          :aria-current="route.fullPath === tab.path ? 'page' : undefined"
        >
          <span class="size-1.5 shrink-0 rounded-full" :class="route.fullPath === tab.path ? 'bg-primary' : 'bg-border'" />
          <span class="max-w-40 truncate">{{ tab.title }}</span>
        </RouterLink>
        <button
          v-if="tab.closable"
          class="focus-ring mr-1 grid size-6 shrink-0 place-items-center rounded text-muted-foreground opacity-55 hover:bg-muted hover:text-foreground group-hover:opacity-100"
          :aria-label="`关闭${tab.title}`"
          @click="closeTab(tab)"
          @mousedown.middle.prevent="closeTab(tab)"
        >
          <X class="size-3.5" />
        </button>
        <span v-if="route.fullPath === tab.path" class="absolute inset-x-0 bottom-0 h-0.5 bg-primary" />
      </div>
    </div>
    <DropdownMenu>
      <template #trigger>
        <Button variant="ghost" size="icon" class="h-10 w-10 rounded-none border-l border-border" aria-label="标签页操作"><MoreHorizontal /></Button>
      </template>
      <DropdownMenuItem @click="emit('refresh')"><RefreshCw />刷新当前页</DropdownMenuItem>
      <DropdownMenuItem v-if="currentTab()?.closable" @click="closeTab(currentTab()!)"><X />关闭当前页</DropdownMenuItem>
      <DropdownMenuItem @click="closeOthers(currentTab())"><X />关闭其他页</DropdownMenuItem>
      <DropdownMenuItem @click="closeLeft(currentTab())"><ChevronsLeft />关闭左侧页</DropdownMenuItem>
      <DropdownMenuItem @click="closeRight(currentTab())"><ChevronsRight />关闭右侧页</DropdownMenuItem>
      <DropdownMenuItem @click="closeAll"><X />关闭全部页</DropdownMenuItem>
    </DropdownMenu>

    <Teleport to="body">
      <ul
        v-if="ctxMenu"
        class="fixed z-50 w-40 rounded-md border border-border bg-popover p-1 text-sm shadow-lg"
        :style="{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }"
        role="menu"
        @click.stop
        @contextmenu.prevent
      >
        <li>
          <button
            class="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="ctxMenu.tab.path !== route.fullPath"
            role="menuitem"
            @click="emit('refresh'); closeContextMenu()"
          ><RefreshCw class="size-3.5" />刷新当前</button>
        </li>
        <li>
          <button
            class="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="!ctxMenu.tab.closable"
            role="menuitem"
            @click="closeTab(ctxMenu.tab); closeContextMenu()"
          ><X class="size-3.5" />关闭当前</button>
        </li>
        <li>
          <button class="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-muted" role="menuitem" @click="closeOthers(ctxMenu.tab); closeContextMenu()">
            <X class="size-3.5" />关闭其他
          </button>
        </li>
        <li>
          <button class="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-muted" role="menuitem" @click="closeLeft(ctxMenu.tab); closeContextMenu()">
            <ChevronsLeft class="size-3.5" />关闭左侧
          </button>
        </li>
        <li>
          <button class="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-muted" role="menuitem" @click="closeRight(ctxMenu.tab); closeContextMenu()">
            <ChevronsRight class="size-3.5" />关闭右侧
          </button>
        </li>
        <li>
          <button class="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-muted" role="menuitem" @click="closeAll(); closeContextMenu()">
            <X class="size-3.5" />关闭全部
          </button>
        </li>
      </ul>
    </Teleport>
  </div>
</template>
