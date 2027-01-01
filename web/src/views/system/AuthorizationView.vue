<script setup lang="ts">
defineOptions({ name: 'AuthorizationView' })
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, Plus, RefreshCw, Save, Search, UserMinus, Users } from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import PaginationControls from '@/components/app/PaginationControls.vue'
import { Badge, Button, Checkbox, DataTableShell, Dialog, Input } from '@/components/ui'
import { apiBody, apiData, apiPage } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useToastStore } from '@/stores/toast'

type Mode = 'user-roles' | 'role-users'
interface Role { roleId: number; roleName: string; roleKey: string; roleSort: number; status: string; flag?: boolean; createTime?: string }
interface User { userId: number; userName: string; nickName: string; email?: string; phonenumber?: string; status: string; createTime?: string }
interface UserSummary { userId: number; userName: string; nickName: string }
interface RoleSummary { roleId: number; roleName: string; roleKey: string }

const props = defineProps<{ mode: Mode }>()
const route = useRoute()
const router = useRouter()
const toast = useToastStore()
const loading = ref(false)
const saving = ref(false)
const roles = ref<Role[]>([])
const users = ref<User[]>([])
const unallocated = ref<User[]>([])
const subjectUser = ref<UserSummary | null>(null)
const subjectRole = ref<RoleSummary | null>(null)
const selected = reactive(new Set<number>())
const candidateSelected = reactive(new Set<number>())
const page = ref(1)
const pageSize = 10
const total = ref(0)
const addOpen = ref(false)
const removeOpen = ref(false)
const pendingRemove = ref<number[]>([])
const candidatePage = ref(1)
const candidateTotal = ref(0)
const filters = reactive({ userName: '', phonenumber: '' })
const candidateFilters = reactive({ userName: '', phonenumber: '' })

const userId = computed(() => Number(route.params.userId))
const roleId = computed(() => Number(route.params.roleId))
const pagedRoles = computed(() => roles.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const allRowsSelected = computed(() => {
  const ids = props.mode === 'user-roles' ? pagedRoles.value.filter((row) => row.status === '0').map((row) => row.roleId) : users.value.map((row) => row.userId)
  return ids.length > 0 && ids.every((id) => selected.has(id))
})
const allCandidatesSelected = computed(() => unallocated.value.length > 0 && unallocated.value.every((row) => candidateSelected.has(row.userId)))

async function load() {
  loading.value = true
  selected.clear()
  try {
    if (props.mode === 'user-roles') {
      const body = await apiBody<{ user: UserSummary; roles: Role[] }>({ url: `/system/user/authRole/${userId.value}`, method: 'GET' })
      subjectUser.value = body.user
      roles.value = body.roles || []
      roles.value.filter((role) => role.flag).forEach((role) => selected.add(role.roleId))
      total.value = roles.value.length
    } else {
      const [detail, result] = await Promise.all([
        apiData<RoleSummary>({ url: `/system/role/${roleId.value}`, method: 'GET' }),
        apiPage<User>('/system/role/authUser/allocatedList', { pageNum: page.value, pageSize, roleId: roleId.value, ...filters }),
      ])
      subjectRole.value = detail
      users.value = result.rows
      total.value = result.total
    }
  } catch (reason) { toast.show('授权信息加载失败', 'error', reason instanceof Error ? reason.message : undefined) }
  finally { loading.value = false }
}

function toggleSelection(id: number, checked: boolean, target = selected) { if (checked) target.add(id); else target.delete(id) }
function toggleRows(checked: boolean) {
  const ids = props.mode === 'user-roles' ? pagedRoles.value.filter((row) => row.status === '0').map((row) => row.roleId) : users.value.map((row) => row.userId)
  ids.forEach((id) => checked ? selected.add(id) : selected.delete(id))
}
function toggleCandidates(checked: boolean) { unallocated.value.forEach((row) => checked ? candidateSelected.add(row.userId) : candidateSelected.delete(row.userId)) }

async function saveUserRoles() {
  saving.value = true
  try {
    await apiBody({ url: '/system/user/authRole', method: 'PUT', params: { userId: userId.value, roleIds: [...selected].join(',') } })
    toast.show('用户角色授权已保存', 'success')
    await router.push('/system/user')
  } catch (reason) { toast.show('授权保存失败', 'error', reason instanceof Error ? reason.message : undefined) }
  finally { saving.value = false }
}

async function loadCandidates() {
  try {
    const result = await apiPage<User>('/system/role/authUser/unallocatedList', { pageNum: candidatePage.value, pageSize, roleId: roleId.value, ...candidateFilters })
    unallocated.value = result.rows
    candidateTotal.value = result.total
    candidateSelected.clear()
  } catch (reason) { toast.show('候选用户加载失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

async function openCandidates() { candidatePage.value = 1; candidateFilters.userName = ''; candidateFilters.phonenumber = ''; addOpen.value = true; await loadCandidates() }

async function addUsers() {
  if (!candidateSelected.size) { toast.show('请选择要授权的用户', 'warning'); return }
  saving.value = true
  try {
    await apiBody({ url: '/system/role/authUser/selectAll', method: 'PUT', params: { roleId: roleId.value, userIds: [...candidateSelected].join(',') } })
    addOpen.value = false
    toast.show('用户已加入角色', 'success')
    await load()
  } catch (reason) { toast.show('添加用户失败', 'error', reason instanceof Error ? reason.message : undefined) }
  finally { saving.value = false }
}

function requestRemove(ids: number[]) { pendingRemove.value = ids; removeOpen.value = true }

async function removeUsers() {
  if (!pendingRemove.value.length) return
  try {
    if (pendingRemove.value.length === 1) await apiBody({ url: '/system/role/authUser/cancel', method: 'PUT', data: { roleId: roleId.value, userId: pendingRemove.value[0] } })
    else await apiBody({ url: '/system/role/authUser/cancelAll', method: 'PUT', params: { roleId: roleId.value, userIds: pendingRemove.value.join(',') } })
    removeOpen.value = false
    toast.show('角色授权已取消', 'success')
    await load()
  } catch (reason) { toast.show('取消授权失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

function resetSearch() { filters.userName = ''; filters.phonenumber = ''; page.value = 1; void load() }
function resetCandidateSearch() { candidateFilters.userName = ''; candidateFilters.phonenumber = ''; candidatePage.value = 1; void loadCandidates() }

watch(() => props.mode, () => { page.value = 1; void load() })
onMounted(() => void load())
</script>

<template>
  <div class="mx-auto max-w-[1400px] space-y-6">
    <PageHeader eyebrow="SYSTEM / AUTHORIZATION" :title="mode === 'user-roles' ? '分配角色' : '分配用户'" :description="mode === 'user-roles' ? `为 ${subjectUser?.nickName || subjectUser?.userName || '当前用户'} 配置系统角色。` : `管理角色 ${subjectRole?.roleName || ''} 的成员。`">
      <template #actions><Button variant="outline" @click="router.push(mode === 'user-roles' ? '/system/user' : '/system/role')"><ArrowLeft />返回</Button><template v-if="mode === 'user-roles'"><Button :disabled="saving" @click="saveUserRoles"><Save />{{ saving ? '保存中…' : '保存授权' }}</Button></template><template v-else><Button variant="outline" class="text-destructive" :disabled="!selected.size" @click="requestRemove([...selected])"><UserMinus />批量取消</Button><Button @click="openCandidates"><Plus />添加用户</Button></template></template>
    </PageHeader>

    <section v-if="mode === 'user-roles'" class="grid gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-2"><div class="bg-card p-4"><p class="text-[10px] font-semibold text-muted-foreground">用户昵称</p><p class="mt-1 font-medium">{{ subjectUser?.nickName || '—' }}</p></div><div class="bg-card p-4"><p class="text-[10px] font-semibold text-muted-foreground">登录账号</p><p class="mt-1 font-mono text-sm">{{ subjectUser?.userName || '—' }}</p></div></section>

    <form v-else class="grid gap-3 border-y border-border bg-card p-4 md:grid-cols-[1fr_1fr_auto]" @submit.prevent="page = 1; load()"><Input v-model="filters.userName" placeholder="用户名称" /><Input v-model="filters.phonenumber" placeholder="手机号码" /><div class="flex gap-2"><Button type="submit"><Search />查询</Button><Button variant="outline" @click="resetSearch"><RefreshCw />重置</Button></div></form>

    <DataTableShell>
      <thead class="border-b border-border bg-muted/60 text-[11px] text-muted-foreground"><tr><th class="w-12 px-3 py-3"><Checkbox :model-value="allRowsSelected" aria-label="选择当前页" @update:model-value="toggleRows" /></th><template v-if="mode === 'user-roles'"><th class="px-3 py-3">角色编号</th><th class="px-3 py-3">角色名称</th><th class="px-3 py-3">权限字符</th><th class="px-3 py-3">状态</th><th class="px-3 py-3">创建时间</th></template><template v-else><th class="px-3 py-3">用户账号</th><th class="px-3 py-3">用户昵称</th><th class="px-3 py-3">邮箱</th><th class="px-3 py-3">手机</th><th class="px-3 py-3">状态</th><th class="px-3 py-3">创建时间</th><th class="px-3 py-3 text-right">操作</th></template></tr></thead>
      <tbody class="divide-y divide-border">
        <template v-if="mode === 'user-roles'"><tr v-for="role in pagedRoles" :key="role.roleId" class="hover:bg-muted/35"><td class="px-3 py-3"><Checkbox :model-value="selected.has(role.roleId)" :disabled="role.status !== '0'" :aria-label="`选择${role.roleName}`" @update:model-value="toggleSelection(role.roleId, $event)" /></td><td class="px-3 py-3 font-mono text-xs">#{{ role.roleId }}</td><td class="px-3 py-3 font-medium">{{ role.roleName }}</td><td class="px-3 py-3 font-mono text-xs">{{ role.roleKey }}</td><td class="px-3 py-3"><Badge :variant="role.status === '0' ? 'success' : 'neutral'">{{ role.status === '0' ? '正常' : '停用' }}</Badge></td><td class="px-3 py-3 text-xs text-muted-foreground">{{ formatDate(role.createTime) }}</td></tr></template>
        <template v-else><tr v-for="user in users" :key="user.userId" class="hover:bg-muted/35"><td class="px-3 py-3"><Checkbox :model-value="selected.has(user.userId)" :aria-label="`选择${user.userName}`" @update:model-value="toggleSelection(user.userId, $event)" /></td><td class="px-3 py-3 font-mono text-xs">{{ user.userName }}</td><td class="px-3 py-3 font-medium">{{ user.nickName }}</td><td class="px-3 py-3">{{ user.email || '—' }}</td><td class="px-3 py-3">{{ user.phonenumber || '—' }}</td><td class="px-3 py-3"><Badge :variant="user.status === '0' ? 'success' : 'neutral'">{{ user.status === '0' ? '正常' : '停用' }}</Badge></td><td class="px-3 py-3 text-xs text-muted-foreground">{{ formatDate(user.createTime) }}</td><td class="px-3 py-2 text-right"><Button size="sm" variant="ghost" class="text-destructive" @click="requestRemove([user.userId])"><UserMinus />取消授权</Button></td></tr></template>
        <tr v-if="loading"><td colspan="9" class="px-4 py-14 text-center text-sm text-muted-foreground">正在读取授权信息…</td></tr><tr v-else-if="!(mode === 'user-roles' ? pagedRoles.length : users.length)"><td colspan="9" class="px-4 py-14 text-center text-sm text-muted-foreground">暂无授权数据</td></tr>
      </tbody>
    </DataTableShell>
    <PaginationControls :page="page" :page-size="pageSize" :total="total" @change="page = $event; mode === 'role-users' && load()" />

    <Dialog v-model:open="addOpen" title="选择用户" :description="`添加到角色 ${subjectRole?.roleName || ''}`" width="60rem"><div class="space-y-4"><form class="grid gap-3 sm:grid-cols-[1fr_1fr_auto]" @submit.prevent="candidatePage = 1; loadCandidates()"><Input v-model="candidateFilters.userName" placeholder="用户名称" /><Input v-model="candidateFilters.phonenumber" placeholder="手机号码" /><div class="flex gap-2"><Button type="submit"><Search />查询</Button><Button variant="outline" @click="resetCandidateSearch"><RefreshCw />重置</Button></div></form><DataTableShell><thead class="border-b border-border bg-muted/60 text-[11px] text-muted-foreground"><tr><th class="w-12 px-3 py-3"><Checkbox :model-value="allCandidatesSelected" aria-label="选择当前页候选用户" @update:model-value="toggleCandidates" /></th><th class="px-3 py-3">用户账号</th><th class="px-3 py-3">用户昵称</th><th class="px-3 py-3">邮箱</th><th class="px-3 py-3">手机</th><th class="px-3 py-3">状态</th></tr></thead><tbody class="divide-y divide-border"><tr v-for="user in unallocated" :key="user.userId" class="hover:bg-muted/35"><td class="px-3 py-3"><Checkbox :model-value="candidateSelected.has(user.userId)" :aria-label="`选择${user.userName}`" @update:model-value="toggleSelection(user.userId, $event, candidateSelected)" /></td><td class="px-3 py-3 font-mono text-xs">{{ user.userName }}</td><td class="px-3 py-3">{{ user.nickName }}</td><td class="px-3 py-3">{{ user.email || '—' }}</td><td class="px-3 py-3">{{ user.phonenumber || '—' }}</td><td class="px-3 py-3"><Badge :variant="user.status === '0' ? 'success' : 'neutral'">{{ user.status === '0' ? '正常' : '停用' }}</Badge></td></tr><tr v-if="!unallocated.length"><td colspan="6" class="px-4 py-10 text-center text-sm text-muted-foreground">没有可分配的用户</td></tr></tbody></DataTableShell><PaginationControls :page="candidatePage" :page-size="pageSize" :total="candidateTotal" @change="candidatePage = $event; loadCandidates()" /><div class="flex justify-end gap-2 border-t border-border pt-4"><Button variant="outline" @click="addOpen = false">取消</Button><Button :disabled="saving || !candidateSelected.size" @click="addUsers"><Users />确认添加 {{ candidateSelected.size ? `(${candidateSelected.size})` : '' }}</Button></div></div></Dialog>

    <Dialog v-model:open="removeOpen" title="取消角色授权" width="28rem"><p class="text-sm leading-6">确认取消选中的 {{ pendingRemove.length }} 个用户对当前角色的授权？</p><div class="mt-6 flex justify-end gap-2"><Button variant="outline" @click="removeOpen = false">返回</Button><Button variant="destructive" @click="removeUsers"><UserMinus />确认取消</Button></div></Dialog>
  </div>
</template>
