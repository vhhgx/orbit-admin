<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Search, ShieldCheck, ShieldX } from 'lucide-vue-next'
import { useRoute } from 'vue-router'
import PageHeader from '@/components/app/PageHeader.vue'
import { Badge, Button, Input } from '@/components/ui'
import { apiData } from '@/lib/http'
import { useAuthStore } from '@/stores/auth'

interface Access {
  id: number
  name: string
  account: string
  permission: string
  reason: string
  module: string
  allowed: boolean
  all: boolean
  self: boolean
  departments: string[]
  pages: string[]
  applies: string
  sources: Array<{ id: number; active: boolean; label: string; grants: boolean; paths: string[]; scope: string }>
}
const auth = useAuthStore()
const route = useRoute()
const account = ref(String(route.query.account || auth.user?.userName || ''))
const permission = ref('导出客户')
const actions = new Map<string, Set<string>>()
function addAction(label: string, key: string) {
  if (!label || !key) return
  if (!actions.has(label)) actions.set(label, new Set())
  actions.get(label)!.add(key)
}
addAction('导出客户', 'business:customer:export')
addAction('客户导出', 'business:customer:export')
const choices = ref<{ key: string; label: string }[]>([])
const result = ref<Access>()
const error = ref('')
const busy = ref(true)
const menuWarning = ref('')
watch([account, permission], () => { result.value = undefined; error.value = '' })
const scopes: Record<string, string> = { '1': '全部', '2': '自定义部门', '3': '本部门', '4': '本部门及下级', '5': '仅本人' }
const scope = computed(() => {
  const row = result.value
  if (!row?.allowed) return '无'
  if (row.all) return '全部数据'
  return [...row.departments, ...(row.self ? ['本人负责的数据'] : [])].join('、') || '无匹配部门'
})
async function inspect() {
  error.value = ''
  result.value = undefined
  const action = permission.value.trim()
  const candidates = Array.from(actions.get(action) ?? [])
  if (candidates.length > 1) {
    error.value = '有多个同名操作，请选择权限标识。' + candidates.join('、')
    return
  }
  const key = candidates[0] || action
  if (!/^[\w-]+(?::[\w-]+){2,5}$/.test(key)) {
    error.value = '未找到该操作，请从下拉列表中选择或填写完整权限标识。'
    return
  }
  busy.value = true
  try {
    result.value = await apiData({ url: '/atelier/access', params: { account: account.value.trim(), permission: key } })
  } catch (reason) { error.value = reason instanceof Error ? reason.message : '查询失败' }
  finally { busy.value = false }
}
onMounted(async () => {
  try {
    const rows = await apiData<{ perms: string; menuName: string }[]>({ url: '/system/menu/list' })
    const entries = new Map<string, string>()
    for (const row of rows) {
      for (const key of (row.perms || '').split(',').map(item => item.trim()).filter(Boolean)) {
        addAction(row.menuName, key)
        entries.set(key, key === 'business:customer:export' ? '导出客户' : row.menuName)
      }
    }
    choices.value = [...entries].map(([key, label]) => ({ key, label }))
  } catch { menuWarning.value = '菜单加载失败，仍可手动输入权限标识。' }
  await inspect()
})
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-6 [overflow-wrap:anywhere]">
    <PageHeader eyebrow="IDENTITY / ACCESS" title="权限解释" description="用成员登录账号和一个具体操作，核对应用、角色和数据范围。">
      <template #actions><Button variant="outline" @click="$router.push('/system/role')">维护角色</Button></template>
    </PageHeader>
    <form class="rh-panel grid items-end gap-4 md:grid-cols-[1fr_2fr_auto]" @submit.prevent="inspect">
      <label class="rh-field">登录账号<Input v-model="account" required :disabled="busy" placeholder="输入成员账号" /></label>
      <label class="rh-field">操作权限<Input v-model="permission" required :disabled="busy" list="action-perms" placeholder="操作名称或权限标识" />
        <datalist id="action-perms"><option v-for="item in choices" :key="item.key" :value="item.key">{{ item.label }}</option></datalist>
      </label>
      <Button type="submit" :disabled="busy"><Search />核对权限</Button>
    </form>
    <p v-if="menuWarning" class="rh-hint">{{ menuWarning }}</p>
    <p v-if="error" role="alert" class="rh-error">{{ error }}</p>
    <template v-if="result">
      <section class="rh-panel space-y-4">
        <div class="flex items-start gap-3">
          <ShieldCheck v-if="result.allowed" class="text-accent" /><ShieldX v-else class="text-destructive" />
          <div class="min-w-0 space-y-1">
            <h2 class="rh-heading">{{ result.name }}（{{ result.account }}）· {{ result.allowed ? '允许' : '拒绝' }}</h2>
            <p class="text-sm">{{ result.reason }}</p>
            <p class="break-all font-mono text-xs text-muted-foreground">{{ result.module }} / {{ result.permission }}</p>
          </div>
        </div>
        <dl class="grid gap-4 border-t border-border pt-4 text-sm sm:grid-cols-2">
          <div><dt class="rh-hint">数据范围</dt><dd>{{ scope }}</dd></div>
          <div><dt class="rh-hint">关联菜单</dt><dd>{{ result.id === 1 ? '全部已启用入口' : result.pages.join('、') || '未单独授权菜单' }}</dd></div>
        </dl>
        <p class="rh-hint">{{ result.applies }}</p>
      </section>
      <section>
        <h2 class="rh-heading mb-3">角色来源</h2>
        <div class="divide-y divide-border border-y border-border bg-card">
          <div v-for="row in result.sources" :key="row.id" class="grid items-center gap-2 p-4 text-sm sm:grid-cols-[1fr_1fr_1fr_auto]">
            <strong>{{ row.label }}</strong><span>{{ scopes[row.scope] }}</span><span>{{ row.paths.join('、') || '—' }}</span>
            <Badge class="justify-self-start" :variant="row.grants ? 'success' : 'outline'">{{ !row.active ? '角色停用' : row.grants ? '已授予' : '未授予' }}</Badge>
          </div>
          <p v-if="!result.sources.length" class="rh-hint p-4">未分配角色</p>
        </div>
      </section>
    </template>
  </div>
</template>
