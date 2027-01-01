<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Boxes, ChevronRight, RefreshCw } from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import { Badge, Button, Dialog } from '@/components/ui'
import { apiData } from '@/lib/http'
import { useAuthStore, type ActiveModule } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'
import { useWorkspaceStore } from '@/stores/workspace'
import { formatDate } from '@/lib/utils'

interface ModulePreview extends ActiveModule {
  version: string
  installedVersion: string | null
  table: string
  enabled: boolean
  entitled: boolean
  ownership: string
  description: string
  dependencies: string[]
  inFlight: number
  dependents: string[]
  conflicts: string[]
  actions: Record<string, string>
  updatedBy?: string
  updatedAt?: string
}

const toast = useToastStore()
const auth = useAuthStore()
const workspace = useWorkspaceStore()
const modules = ref<ModulePreview[]>([])
const current = ref<ModulePreview>()
const confirm = ref(false)
const busy = ref(false)
const error = ref('')
const desired = ref(false)

async function load() {
  busy.value = true
  error.value = ''
  try { modules.value = await apiData({ url: '/atelier/modules' }) }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '清单加载失败' }
  finally { busy.value = false }
}

async function inspect(item: ModulePreview, enabled: boolean) {
  busy.value = true
  try {
    current.value = await apiData({ url: '/atelier/modules/' + item.id })
    desired.value = enabled
    confirm.value = true
  } catch (reason) { toast.show('预检失败', 'error', reason instanceof Error ? reason.message : '') }
  finally { busy.value = false }
}

async function apply() {
  if (!current.value || busy.value) return
  busy.value = true
  const item = current.value
  try {
    await apiData({ url: '/atelier/modules/' + item.id, method: 'PUT', data: { enabled: desired.value } })
    confirm.value = false
    if (!desired.value) workspace.close(item.path)
    await Promise.all([auth.hydrate(), load()])
    toast.show(item.title + (desired.value ? '已启用' : '已停用'), 'success')
  } catch (reason) { toast.show('更新失败', 'error', reason instanceof Error ? reason.message : '') }
  finally { busy.value = false }
}
onMounted(load)
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-6">
    <PageHeader eyebrow="DELIVERY / APPLICATIONS" title="模块管理" description="选择本项目需要的业务应用。安装只注册页面和权限，员工访问范围由角色决定。">
      <template #actions><Button variant="outline" :disabled="busy" @click="load"><RefreshCw />刷新清单</Button></template>
    </PageHeader>
    <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
    <div class="divide-y divide-border border-y border-border bg-card">
      <article v-for="item in modules" :key="item.id" class="grid gap-5 p-5 lg:grid-cols-[1fr_11rem_10rem] lg:items-center">
        <div class="flex gap-4">
          <span class="grid size-10 shrink-0 place-items-center rounded-md border border-border bg-background text-accent"><Boxes class="size-5" /></span>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="font-display text-lg font-semibold">{{ item.title }}</h2>
              <Badge :variant="item.enabled && item.entitled ? 'success' : 'outline'">{{ !item.entitled ? '未开通' : item.enabled ? '已启用' : item.installedVersion ? '已停用' : '未安装' }}</Badge>
              <small class="font-mono text-muted-foreground">v{{ item.installedVersion || item.version }}</small>
            </div>
            <p class="mt-1 text-sm text-muted-foreground">{{ item.description }}</p>
            <p class="mt-2 break-all font-mono text-xs text-muted-foreground">{{ item.path }} · {{ item.table }}</p>
          </div>
        </div>
        <div class="space-y-1 text-xs text-muted-foreground">
          <p>{{ item.ownership }}</p>
          <p>{{ item.updatedBy || '尚未安装' }} {{ formatDate(item.updatedAt) }}</p>
        </div>
        <div class="flex flex-wrap gap-2 lg:justify-end">
          <Button v-if="item.enabled && item.entitled" size="sm" variant="outline" @click="$router.push(item.path)">进入<ChevronRight /></Button>
          <Button size="sm" :variant="item.enabled ? 'outline' : 'default'" :disabled="busy" @click="inspect(item, !item.enabled)">{{ item.enabled ? '停用' : item.installedVersion ? '启用' : '安装预检' }}</Button>
          <Button v-if="item.enabled && item.version !== item.installedVersion" size="sm" :disabled="busy" @click="inspect(item, true)">升级至 {{ item.version }}</Button>
        </div>
      </article>
    </div>
    <p class="text-xs leading-6 text-muted-foreground">新增应用请先用代码生成器导出揽星模块，完成本地注册与构建后刷新清单。停用会关闭业务操作，保留数据和角色配置。</p>
    <Dialog v-model:open="confirm" title="模块变更预检" width="36rem">
      <div v-if="current" class="space-y-4 text-sm">
        <h3 class="text-lg font-semibold">{{ current.title }} · {{ desired ? '安装并启用' : '停用' }}</h3>
        <p>{{ desired ? '检查表结构并注册页面。既有角色授权将保留。' : '菜单、业务接口将关闭，已保存的记录仍可在重新启用后访问。' }}</p>
        <div class="space-y-2 border-y border-border py-3 text-xs leading-5">
          <p>页面　{{ current.component }}</p><p>权限　{{ current.prefix }} · {{ Object.values(current.actions).join('、') }}</p>
          <p>依赖　{{ current.dependencies.join('、') || '无' }}　 在途任务　{{ current.inFlight }}</p>
        </div>
        <div role="status" class="text-destructive">
          <p v-if="desired">{{ current.conflicts.join('，') }}</p>
          <p v-else-if="current.inFlight || current.dependents.length">请先处理在途业务或停用依赖应用 {{ current.dependents.join('、') }}</p>
        </div>
        <div class="flex justify-end gap-2">
          <Button variant="outline" @click="confirm = false">取消</Button>
          <Button :variant="desired ? 'default' : 'destructive'" :disabled="busy || (desired ? !!current.conflicts.length : !!current.inFlight || !!current.dependents.length)" @click="apply">{{ desired ? '确认启用' : '确认停用' }}</Button>
        </div>
      </div>
    </Dialog>
  </div>
</template>
