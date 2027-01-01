<script setup lang="ts">
defineOptions({ name: 'ProfileView' })
import { http as avatarClient } from '@/lib/http'
import { onBeforeUnmount, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Camera, KeyRound, Mail, MapPin, Phone, Save, ShieldCheck, UserRound } from 'lucide-vue-next'
import AvatarCropper from '@/components/app/AvatarCropper.vue'
import PageHeader from '@/components/app/PageHeader.vue'
import { Badge, Button, Input } from '@/components/ui'
import { apiBody, apiData, ApiError } from '@/lib/http'
import { initials } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'
import type { UserSummary } from '@/types/api'

interface ProfileResponse { data: UserSummary; roleGroup: string; postGroup: string }

const auth = useAuthStore()
const route = useRoute()
const toast = useToastStore()
const loading = ref(true)
const roleGroup = ref('')
const postGroup = ref('')
const infoError = ref('')
const passwordError = ref('')
const profile = reactive({ nickName: '', phonenumber: '', email: '', sex: '0' })
const password = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' })
const passwordSection = ref<HTMLElement>()

function revealRequestedSection() {
  if (route.query.tab === 'password') passwordSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

async function load() {
  const body = await apiBody<ProfileResponse>({ url: '/system/user/profile', method: 'GET' })
  Object.assign(profile, body.data)
  roleGroup.value = body.roleGroup
  postGroup.value = body.postGroup
  loading.value = false
  await nextTick()
  revealRequestedSection()
}

async function saveInfo() {
  infoError.value = ''
  if (!profile.nickName.trim()) { infoError.value = '用户昵称不能为空'; return }
  try { await apiBody({ url: '/system/user/profile', method: 'PUT', data: profile }); toast.show('个人资料已保存', 'success'); await auth.hydrate() }
  catch (reason) { infoError.value = reason instanceof ApiError ? reason.message : '保存失败' }
}

async function savePassword() {
  passwordError.value = ''
  if (!password.oldPassword || password.newPassword.length < 5) { passwordError.value = '请输入原密码，新密码至少 5 位'; return }
  if (password.newPassword !== password.confirmPassword) { passwordError.value = '两次输入的新密码不一致'; return }
  try { await apiBody({ url: '/system/user/profile/updatePwd', method: 'PUT', data: { oldPassword: password.oldPassword, newPassword: password.newPassword } }); password.oldPassword = ''; password.newPassword = ''; password.confirmPassword = ''; toast.show('密码已更新', 'success') }
  catch (reason) { passwordError.value = reason instanceof ApiError ? reason.message : '密码修改失败' }
}

const cropperOpen = ref(false)
const cropperFile = ref<File | null>(null)
const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
const AVATAR_MAX_SIZE = 5 * 1024 * 1024

function pickAvatar(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!AVATAR_TYPES.includes(file.type)) { toast.show('仅支持 jpg / png / gif / webp 格式的图片', 'error'); return }
  if (file.size > AVATAR_MAX_SIZE) { toast.show('图片大小不能超过 5MB', 'error'); return }
  cropperFile.value = file
  cropperOpen.value = true
}

async function uploadAvatar(blob: Blob) {
  const data = new FormData(); data.append('avatarfile', new File([blob], 'avatar.png', { type: 'image/png' }))
  try { await apiData({ url: '/system/user/profile/avatar', method: 'POST', data, headers: { 'Content-Type': 'multipart/form-data' } }); toast.show('头像已更新', 'success'); await auth.hydrate() }
  catch (reason) { toast.show('头像上传失败', 'error', reason instanceof Error ? reason.message : undefined) }
}

const avatar = ref('')
watch(() => auth.user?.avatar, async (path, _, invalidate) => {
  let cancelled = false
  invalidate(() => { cancelled = true })
  if (avatar.value) URL.revokeObjectURL(avatar.value)
  avatar.value = ''
  if (!path || !path.startsWith('/profile/')) return
  try {
    const result = await avatarClient.get<Blob>(path, { responseType: 'blob' })
    if (!cancelled) avatar.value = URL.createObjectURL(result.data)
  } catch { /* Leave initials visible if the avatar was removed. */ }
}, { immediate: true })
onBeforeUnmount(() => { if (avatar.value) URL.revokeObjectURL(avatar.value) })
onMounted(() => void load())
watch(() => route.query.tab, async () => { await nextTick(); revealRequestedSection() })
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-6">
    <PageHeader eyebrow="ACCOUNT / PROFILE" title="个人中心" description="管理公开资料、头像和登录凭据。" />
    <div v-if="loading" class="py-16 text-center text-sm text-muted-foreground">正在读取个人资料…</div>
    <div v-else class="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
      <aside class="self-start border-y border-border bg-card p-5">
        <div class="relative mx-auto grid size-24 place-items-center rounded-md bg-foreground text-2xl font-bold text-white">
          <img v-if="avatar" :src="avatar" alt="用户头像" class="size-full rounded-md object-cover" />
          <span v-else>{{ initials(auth.displayName) }}</span>
          <label class="absolute -bottom-2 -right-2 grid size-8 cursor-pointer place-items-center rounded-md border border-border bg-card text-foreground shadow"><Camera class="size-4" /><input type="file" accept="image/jpeg,image/png,image/gif,image/webp" class="sr-only" @change="pickAvatar" /></label>
        </div>
        <div class="mt-5 text-center"><h2 class="font-display text-xl font-semibold">{{ auth.displayName }}</h2><p class="mt-1 text-xs text-muted-foreground">@{{ auth.user?.userName }}</p></div>
        <div class="mt-5 space-y-3 border-t border-border pt-4 text-xs">
          <p class="flex items-center gap-2"><ShieldCheck class="size-4 text-muted-foreground" /><span class="text-muted-foreground">角色</span><strong class="ml-auto">{{ roleGroup }}</strong></p>
          <p class="flex items-center gap-2"><UserRound class="size-4 text-muted-foreground" /><span class="text-muted-foreground">岗位</span><strong class="ml-auto">{{ postGroup }}</strong></p>
          <p class="flex items-center gap-2"><MapPin class="size-4 text-muted-foreground" /><span class="text-muted-foreground">部门</span><strong class="ml-auto">{{ auth.user?.dept?.deptName || '—' }}</strong></p>
        </div>
        <Badge variant="success" class="mt-5 w-full justify-center">账号状态正常</Badge>
      </aside>

      <div class="space-y-6">
        <section class="border-y border-border bg-card p-5 sm:p-6">
          <div class="mb-5"><h2 class="font-display text-lg font-semibold">基本资料</h2><p class="mt-1 text-xs text-muted-foreground">联系方式仅用于系统内部业务协作。</p></div>
          <form class="grid gap-4 sm:grid-cols-2" @submit.prevent="saveInfo">
            <label class="block"><span class="mb-1.5 flex items-center gap-2 text-xs font-semibold"><UserRound class="size-3.5" />用户昵称</span><Input v-model="profile.nickName" /></label>
            <label class="block"><span class="mb-1.5 flex items-center gap-2 text-xs font-semibold"><Phone class="size-3.5" />手机号码</span><Input v-model="profile.phonenumber" /></label>
            <label class="block"><span class="mb-1.5 flex items-center gap-2 text-xs font-semibold"><Mail class="size-3.5" />邮箱</span><Input v-model="profile.email" type="email" /></label>
            <label class="block"><span class="mb-1.5 block text-xs font-semibold">性别</span><select v-model="profile.sex" class="focus-ring h-9 w-full rounded-md border border-input bg-card px-3 text-sm"><option value="0">男</option><option value="1">女</option><option value="2">未知</option></select></label>
            <p v-if="infoError" class="text-sm text-destructive sm:col-span-2">{{ infoError }}</p>
            <div class="sm:col-span-2"><Button type="submit"><Save />保存资料</Button></div>
          </form>
        </section>

        <section ref="passwordSection" class="scroll-mt-28 border-y border-border bg-card p-5 sm:p-6">
          <div class="mb-5"><h2 class="font-display text-lg font-semibold">修改密码</h2><p class="mt-1 text-xs text-muted-foreground">修改成功后请在后续登录中使用新密码。</p></div>
          <form class="grid gap-4 sm:grid-cols-2" @submit.prevent="savePassword">
            <label class="block sm:col-span-2"><span class="mb-1.5 block text-xs font-semibold">当前密码</span><Input v-model="password.oldPassword" type="password" autocomplete="current-password" /></label>
            <label class="block"><span class="mb-1.5 block text-xs font-semibold">新密码</span><Input v-model="password.newPassword" type="password" autocomplete="new-password" /></label>
            <label class="block"><span class="mb-1.5 block text-xs font-semibold">确认新密码</span><Input v-model="password.confirmPassword" type="password" autocomplete="new-password" /></label>
            <p v-if="passwordError" class="text-sm text-destructive sm:col-span-2">{{ passwordError }}</p>
            <div class="sm:col-span-2"><Button type="submit" variant="outline"><KeyRound />更新密码</Button></div>
          </form>
        </section>
      </div>
    </div>
    <AvatarCropper v-model:open="cropperOpen" :file="cropperFile" @confirm="uploadAvatar" @cancel="cropperFile = null" />
  </div>
</template>
