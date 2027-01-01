<script setup lang="ts">
defineOptions({ name: 'NoticesView' })
import { computed, onMounted, reactive, ref } from 'vue'
import DOMPurify from 'dompurify'
import { Eye, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Trash2, Users } from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import PaginationControls from '@/components/app/PaginationControls.vue'
import DictTag from '@/components/app/DictTag.vue'
import RichTextEditor from '@/components/app/RichTextEditor.vue'
import { Button, Checkbox, DataTableShell, Dialog, DropdownMenu, DropdownMenuItem, Input, Textarea } from '@/components/ui'
import { useDict } from '@/composables/useDict'
import { apiBody, apiData, apiPage, ApiError } from '@/lib/http'
import { formatDate } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'

interface Notice { noticeId: number; noticeTitle: string; noticeType: string; noticeContent?: string; status: string; createBy?: string; createTime?: string; remark?: string }
interface ReadUser { userId: number; userName: string; nickName: string; deptName?: string; phonenumber?: string; readTime?: string }

const auth = useAuthStore()
const toast = useToastStore()
const dicts = useDict('sys_notice_type', 'sys_notice_status')
const rows = ref<Notice[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = 10
const loading = ref(false)
const saving = ref(false)
const selected = reactive(new Set<number>())
const editorOpen = ref(false)
const detailOpen = ref(false)
const readersOpen = ref(false)
const deleteOpen = ref(false)
const current = ref<Notice | null>(null)
const pendingIds = ref<number[]>([])
const formError = ref('')
const filters = reactive({ noticeTitle: '', createBy: '', noticeType: '' })
const form = reactive({ noticeId: undefined as number | undefined, noticeTitle: '', noticeType: '1', noticeContent: '', status: '0', remark: '' })
const readers = ref<ReadUser[]>([])
const readerTotal = ref(0)
const readerPage = ref(1)
const readerSearch = ref('')
const safeContent = computed(() => DOMPurify.sanitize(current.value?.noticeContent || '<p>暂无正文</p>'))
const allSelected = computed(() => rows.value.length > 0 && rows.value.every((row) => selected.has(row.noticeId)))

async function load() { loading.value = true; try { const result = await apiPage<Notice>('/system/notice/list', { pageNum: page.value, pageSize, ...filters }); rows.value = result.rows; total.value = result.total; selected.clear() } catch (reason) { toast.show('公告加载失败', 'error', reason instanceof Error ? reason.message : undefined) } finally { loading.value = false } }
function resetFilters() { Object.assign(filters, { noticeTitle: '', createBy: '', noticeType: '' }); page.value = 1; void load() }
function toggle(id: number, checked: boolean) { if (checked) selected.add(id); else selected.delete(id) }
function togglePage(checked: boolean) { rows.value.forEach((row) => checked ? selected.add(row.noticeId) : selected.delete(row.noticeId)) }
function resetForm() { Object.assign(form, { noticeId: undefined, noticeTitle: '', noticeType: '1', noticeContent: '', status: '0', remark: '' }); formError.value = '' }

async function openEditor(row?: Notice) { resetForm(); try { if (row) Object.assign(form, await apiData<Notice>({ url: `/system/notice/${row.noticeId}`, method: 'GET' })); editorOpen.value = true } catch (reason) { toast.show('公告详情加载失败', 'error', reason instanceof Error ? reason.message : undefined) } }
async function save() { if (!form.noticeTitle.trim()) { formError.value = '公告标题不能为空'; return }; saving.value = true; try { await apiBody({ url: '/system/notice', method: form.noticeId ? 'PUT' : 'POST', data: form }); editorOpen.value = false; toast.show(form.noticeId ? '公告已更新' : '公告已发布', 'success'); await load() } catch (reason) { formError.value = reason instanceof ApiError ? reason.message : '保存失败' } finally { saving.value = false } }

async function showDetail(row: Notice) { try { current.value = await apiData<Notice>({ url: `/system/notice/${row.noticeId}`, method: 'GET' }); detailOpen.value = true; await apiBody({ url: '/system/notice/markRead', method: 'POST', data: { noticeId: row.noticeId } }) } catch (reason) { toast.show('公告详情加载失败', 'error', reason instanceof Error ? reason.message : undefined) } }

async function loadReaders() { if (!current.value) return; try { const result = await apiPage<ReadUser>('/system/notice/readUsers/list', { pageNum: readerPage.value, pageSize, noticeId: current.value.noticeId, searchValue: readerSearch.value }); readers.value = result.rows; readerTotal.value = result.total } catch (reason) { toast.show('阅读用户加载失败', 'error', reason instanceof Error ? reason.message : undefined) } }
async function showReaders(row: Notice) { current.value = row; readerPage.value = 1; readerSearch.value = ''; readersOpen.value = true; await loadReaders() }
function requestDelete(ids: number[]) { pendingIds.value = ids; deleteOpen.value = true }
async function remove() { try { await apiBody({ url: `/system/notice/${pendingIds.value.join(',')}`, method: 'DELETE' }); deleteOpen.value = false; toast.show('公告已删除', 'success'); await load() } catch (reason) { toast.show('删除失败', 'error', reason instanceof Error ? reason.message : undefined) } }
onMounted(() => void load())
</script>

<template>
  <div class="mx-auto max-w-[1500px] space-y-6"><PageHeader eyebrow="SYSTEM / BULLETINS" title="通知公告" description="发布富文本通知，查看正文和阅读用户。"><template #actions><Button v-if="auth.can('system:notice:remove')" variant="outline" class="text-destructive" :disabled="!selected.size" @click="requestDelete([...selected])"><Trash2 />批量删除</Button><Button v-if="auth.can('system:notice:add')" @click="openEditor()"><Plus />新增公告</Button></template></PageHeader>
    <form class="grid gap-3 border-y border-border bg-card p-4 md:grid-cols-[1fr_1fr_180px_auto]" @submit.prevent="page = 1; load()"><Input v-model="filters.noticeTitle" placeholder="公告标题" /><Input v-model="filters.createBy" placeholder="操作人员" /><select v-model="filters.noticeType" class="focus-ring h-9 rounded-md border border-input bg-card px-3 text-sm"><option value="">全部类型</option><option value="1">通知</option><option value="2">公告</option></select><div class="flex gap-2"><Button type="submit"><Search />查询</Button><Button variant="outline" @click="resetFilters"><RefreshCw />重置</Button></div></form>
    <DataTableShell><thead class="border-b border-border bg-muted/60 text-[11px] text-muted-foreground"><tr><th class="w-12 px-3 py-3"><Checkbox :model-value="allSelected" aria-label="选择当前页" @update:model-value="togglePage" /></th><th class="px-3 py-3">编号</th><th class="px-3 py-3">公告标题</th><th class="px-3 py-3">类型</th><th class="px-3 py-3">状态</th><th class="px-3 py-3">创建者</th><th class="px-3 py-3">创建时间</th><th class="px-3 py-3 text-right">操作</th></tr></thead><tbody class="divide-y divide-border"><tr v-for="row in rows" :key="row.noticeId" class="hover:bg-muted/35"><td class="px-3 py-3"><Checkbox :model-value="selected.has(row.noticeId)" :aria-label="`选择${row.noticeTitle}`" @update:model-value="toggle(row.noticeId, $event)" /></td><td class="px-3 py-3 font-mono text-xs">#{{ row.noticeId }}</td><td class="px-3 py-3"><button class="font-medium hover:text-primary hover:underline" @click="showDetail(row)">{{ row.noticeTitle }}</button></td><td class="px-3 py-3"><DictTag :options="dicts.sys_notice_type" :value="row.noticeType" /></td><td class="px-3 py-3"><DictTag :options="dicts.sys_notice_status" :value="row.status" /></td><td class="px-3 py-3">{{ row.createBy || '—' }}</td><td class="px-3 py-3 text-xs text-muted-foreground">{{ formatDate(row.createTime) }}</td><td class="px-3 py-2 text-right"><DropdownMenu><template #trigger><Button size="icon" variant="ghost" aria-label="公告操作"><MoreHorizontal /></Button></template><DropdownMenuItem @click="showDetail(row)"><Eye />查看正文</DropdownMenuItem><DropdownMenuItem @click="showReaders(row)"><Users />阅读用户</DropdownMenuItem><DropdownMenuItem v-if="auth.can('system:notice:edit')" @click="openEditor(row)"><Pencil />编辑公告</DropdownMenuItem><DropdownMenuItem v-if="auth.can('system:notice:remove')" destructive @click="requestDelete([row.noticeId])"><Trash2 />删除公告</DropdownMenuItem></DropdownMenu></td></tr><tr v-if="loading"><td colspan="8" class="px-4 py-14 text-center text-sm text-muted-foreground">正在读取公告…</td></tr><tr v-else-if="!rows.length"><td colspan="8" class="px-4 py-14 text-center text-sm text-muted-foreground">暂无公告</td></tr></tbody></DataTableShell><PaginationControls :page="page" :page-size="pageSize" :total="total" @change="page = $event; load()" />

    <Dialog v-model:open="editorOpen" :title="form.noticeId ? '编辑公告' : '新增公告'" width="54rem"><form class="space-y-5" @submit.prevent="save"><div class="grid gap-4 sm:grid-cols-2"><label><span class="mb-1.5 block text-xs font-semibold">公告标题 *</span><Input v-model="form.noticeTitle" /></label><label><span class="mb-1.5 block text-xs font-semibold">公告类型</span><select v-model="form.noticeType" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="1">通知</option><option value="2">公告</option></select></label><label><span class="mb-1.5 block text-xs font-semibold">发布状态</span><select v-model="form.status" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="0">正常</option><option value="1">关闭</option></select></label><label class="sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">公告内容</span><RichTextEditor v-model="form.noticeContent" /></label><label class="sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">备注</span><Textarea v-model="form.remark" /></label></div><p v-if="formError" class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{{ formError }}</p><div class="flex justify-end gap-2 border-t border-border pt-4"><Button variant="outline" @click="editorOpen = false">取消</Button><Button type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存公告' }}</Button></div></form></Dialog>

    <Dialog v-model:open="detailOpen" :title="current?.noticeTitle || '公告详情'" :description="current ? `${current.createBy || '系统'} · ${formatDate(current.createTime)}` : undefined" width="50rem"><article class="notice-content prose max-w-none text-sm leading-7" v-html="safeContent" /></Dialog>

    <Dialog v-model:open="readersOpen" :title="`“${current?.noticeTitle || ''}”阅读用户`" :description="`共 ${readerTotal} 人已读`" width="54rem"><div class="space-y-4"><form class="flex gap-2" @submit.prevent="readerPage = 1; loadReaders()"><Input v-model="readerSearch" placeholder="登录名称 / 用户名称" /><Button type="submit"><Search />查询</Button></form><DataTableShell><thead class="border-b border-border bg-muted/60 text-xs"><tr><th class="px-3 py-2">登录名称</th><th class="px-3 py-2">用户名称</th><th class="px-3 py-2">所属部门</th><th class="px-3 py-2">手机号码</th><th class="px-3 py-2">阅读时间</th></tr></thead><tbody class="divide-y divide-border"><tr v-for="user in readers" :key="user.userId"><td class="px-3 py-2 font-mono text-xs">{{ user.userName }}</td><td class="px-3 py-2">{{ user.nickName }}</td><td class="px-3 py-2">{{ user.deptName || '—' }}</td><td class="px-3 py-2">{{ user.phonenumber || '—' }}</td><td class="px-3 py-2 text-xs text-muted-foreground">{{ formatDate(user.readTime) }}</td></tr><tr v-if="!readers.length"><td colspan="5" class="py-10 text-center text-sm text-muted-foreground">暂无阅读记录</td></tr></tbody></DataTableShell><PaginationControls :page="readerPage" :page-size="pageSize" :total="readerTotal" @change="readerPage = $event; loadReaders()" /></div></Dialog>

    <Dialog v-model:open="deleteOpen" title="删除公告" width="28rem"><p class="text-sm leading-6">确认删除选中的 {{ pendingIds.length }} 条公告？相关阅读记录会一并删除。</p><div class="mt-6 flex justify-end gap-2"><Button variant="outline" @click="deleteOpen = false">取消</Button><Button variant="destructive" @click="remove"><Trash2 />确认删除</Button></div></Dialog>
  </div>
</template>

<style scoped lang="scss">
.notice-content :deep(h1), .notice-content :deep(h2), .notice-content :deep(h3) { font-family: var(--font-display, serif); font-weight: 600; margin: 1.2em 0 .5em; }
.notice-content :deep(ul) { list-style: disc; padding-left: 1.4rem; }
.notice-content :deep(ol) { list-style: decimal; padding-left: 1.4rem; }
.notice-content :deep(blockquote) { border-left: 3px solid var(--primary); color: var(--muted-foreground); padding-left: 1rem; }
</style>
