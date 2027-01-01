<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ArrowRight, Check, RefreshCw } from 'lucide-vue-next'
import { Button, Checkbox, Input, Textarea } from '@/components/ui'
import PageHeader from '@/components/app/PageHeader.vue'
import { useBrandStore } from '@/stores/brand'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'
import { apiData } from '@/lib/http'

interface Team { deptName: string; roleName: string; userName: string }
const auth = useAuthStore()
const brand = useBrandStore()
const toast = useToastStore()
const editing = reactive({ ...brand.value })
const revision = ref(brand.revision)
const savedTeam = ref<Team | null>(null)
const team = reactive({ deptName: '', roleName: '业务专员', roleKey: 'operator', nickName: '', userName: '', password: '', moduleIds: [] as string[] })
const step = ref(0)
const busy = ref(false)
const error = ref('')
const steps = computed(() => [
  { label: '设置企业品牌', done: !!brand.revision },
  { label: '选择业务模块', done: !!auth.modules.length },
  { label: '创建首个团队', done: !!savedTeam.value },
])

async function load() {
  busy.value = true
  error.value = ''
  try {
    await brand.load()
    if (brand.error) throw new Error(brand.error)
    Object.assign(editing, brand.value)
    revision.value = brand.revision
    savedTeam.value = (await apiData<{ value: Team | null }>({ url: '/atelier/team' })).value
    step.value = steps.value.findIndex(item => !item.done)
    if (step.value === -1) step.value = 2
  } catch (reason) { error.value = reason instanceof Error ? reason.message : '加载失败' }
  finally { busy.value = false }
}

function selectLogo(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 128 * 1024) {
    input.value = ''
    error.value = '请选择不超过 128 KB 的 PNG、JPG 或 WebP 图片'
    return
  }
  const reader = new FileReader()
  reader.onload = () => { editing.logo = String(reader.result); error.value = '' }
  reader.readAsDataURL(file)
}

async function save() {
  busy.value = true
  error.value = ''
  try {
    if (step.value === 0) {
      await brand.save(editing, revision.value)
      revision.value = brand.revision
      toast.show('企业品牌已更新', 'success')
      step.value = 1
    } else {
      savedTeam.value = await apiData<Team>({ url: '/atelier/team', method: 'POST', data: team })
      team.password = ''
      toast.show('团队创建完成', 'success')
    }
  } catch (reason) { error.value = reason instanceof Error ? reason.message : '保存失败' }
  finally { busy.value = false }
}

function selectModule(id: string, checked: boolean) {
  team.moduleIds = checked ? [...team.moduleIds, id] : team.moduleIds.filter(key => key !== id)
}
onMounted(load)
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-6">
    <PageHeader eyebrow="DELIVERY / SETUP" title="交付向导" description="逐步完成初次配置。已保存的步骤会保留，可稍后继续。">
      <template #actions><Button variant="outline" :disabled="busy" @click="load"><RefreshCw />重新读取</Button></template>
    </PageHeader>
    <nav class="grid gap-px border border-border bg-border sm:grid-cols-3" aria-label="交付步骤">
      <button v-for="(item, index) in steps" :key="item.label" class="flex items-center gap-3 bg-card p-4 text-left text-sm font-medium" :aria-current="step === index ? 'step' : undefined" :class="step === index ? 'text-primary shadow-[inset_0_-2px_var(--primary)]' : 'hover:bg-muted'" :disabled="busy" @click="step = index; error = ''">
        <span class="grid size-6 place-items-center rounded-full border border-current text-xs"><Check v-if="item.done" class="size-4" /><span v-else>{{ index + 1 }}</span></span>
        {{ item.label }}
      </button>
    </nav>
    <p v-if="error" role="alert" class="rh-error">{{ error }}</p>
    <div v-if="step === 0" class="grid items-start gap-6 lg:grid-cols-[1.4fr_1fr]">
      <form class="rh-panel grid gap-5 sm:grid-cols-2" @submit.prevent="save">
        <label class="rh-field">系统名称<Input v-model="editing.name" required maxlength="32" /></label>
        <label class="rh-field">品牌副标题<Input v-model="editing.subtitle" maxlength="42" /></label>
        <label class="rh-field sm:col-span-2">登录页标题<Textarea v-model="editing.title" required maxlength="80" /></label>
        <label class="rh-field sm:col-span-2">登录页介绍<Textarea v-model="editing.description" maxlength="200" /></label>
        <label class="rh-field sm:col-span-2">帮助链接<Input v-model="editing.helpUrl" type="url" placeholder="https://" /></label>
        <label class="rh-field">主题色<input v-model="editing.color" type="color" class="h-9 w-full cursor-pointer rounded border border-input p-1" /></label>
        <label class="rh-field">登录与接口语言<select v-model="editing.locale" class="rh-select"><option value="zh-CN">简体中文</option><option value="en">English</option></select></label>
        <div class="sm:col-span-2">
          <label class="rh-field">企业标志 · PNG、JPG、WebP，最大 128 KB<input type="file" accept="image/png,image/jpeg,image/webp" class="w-full text-sm file:mr-3 file:cursor-pointer file:rounded file:bg-muted file:px-4 file:py-2" @change="selectLogo" /></label>
          <Button v-if="editing.logo" size="sm" variant="ghost" @click="editing.logo = ''">移除标志</Button>
        </div>
        <div class="sm:col-span-2"><Button type="submit" :disabled="busy">保存并继续<ArrowRight /></Button></div>
      </form>
      <aside class="space-y-3">
        <div class="min-h-72 rounded-md bg-[#171918] p-7 text-white">
          <div class="flex items-center gap-3">
            <img v-if="editing.logo" :src="editing.logo" alt="标志预览" class="size-10 rounded-md object-cover" />
            <div class="min-w-0"><h2 class="truncate font-bold">{{ editing.name }}</h2><p class="truncate text-xs uppercase opacity-70">{{ editing.subtitle }}</p></div>
          </div>
          <p class="mt-12 whitespace-pre-line break-words font-display text-2xl font-semibold">{{ editing.title }}</p>
          <p class="mt-3 break-words text-sm opacity-70">{{ editing.description }}</p>
          <div class="mt-7 h-1 w-16" :style="{ background: editing.color }" />
        </div>
        <p class="rh-hint">登录页预览。保存后，导航、浏览器标题和登录页共用同一套企业配置。</p>
      </aside>
    </div>
    <section v-else-if="step === 1" class="rh-panel space-y-4">
      <h2 class="rh-heading">选择业务模块</h2>
      <p class="rh-hint">{{ auth.modules.length ? '已启用 ' + auth.modules.map(item => item.title).join('、') : '暂未启用业务应用。完成安装后，可为首位成员授予本部门的查询权限。' }}</p>
      <div class="flex flex-wrap gap-2">
        <Button variant="outline" @click="$router.push('/delivery/modules')">管理模块</Button>
        <Button @click="step = 2">继续建组<ArrowRight /></Button>
      </div>
    </section>
    <section v-else-if="savedTeam" class="rh-panel space-y-4">
      <h2 class="rh-heading">首个团队已创建</h2>
      <p class="rh-hint">{{ savedTeam.deptName }} · {{ savedTeam.roleName }} · {{ savedTeam.userName }}</p>
      <Button @click="$router.push('/system/user')">管理成员<ArrowRight /></Button>
    </section>
    <form v-else class="rh-panel grid max-w-3xl gap-5 sm:grid-cols-2" @submit.prevent="save">
      <label class="rh-field sm:col-span-2">部门名称<Input v-model="team.deptName" required maxlength="30" placeholder="例如 客户服务部" /></label>
      <label class="rh-field">角色名<Input v-model="team.roleName" required maxlength="30" /></label>
      <label class="rh-field">角色编码<Input v-model="team.roleKey" required pattern="[a-z][a-z0-9_]{1,39}" /></label>
      <label class="rh-field">首位员工姓名<Input v-model="team.nickName" required maxlength="30" /></label>
      <label class="rh-field">登录账号<Input v-model="team.userName" required minlength="3" maxlength="30" /></label>
      <label class="rh-field sm:col-span-2">初始密码 · 12 至 20 个字符<Input v-model="team.password" type="password" autocomplete="new-password" required minlength="12" maxlength="20" /></label>
      <fieldset class="space-y-2 sm:col-span-2">
        <legend class="mb-1 text-xs font-semibold">可查询的应用 · 限本部门</legend>
        <Checkbox v-for="item in auth.modules" :key="item.id" :label="item.title" :model-value="team.moduleIds.includes(item.id)" @update:model-value="selectModule(item.id, $event)" />
        <p v-if="!team.moduleIds.length" class="rh-hint">未选择应用，首位员工将只能使用个人功能。</p>
      </fieldset>
      <div class="sm:col-span-2"><Button type="submit" :disabled="busy">创建部门、角色和成员</Button></div>
    </form>
  </div>
</template>
