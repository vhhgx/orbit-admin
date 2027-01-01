<script setup lang="ts">
defineOptions({ name: 'LoginView' })
import { onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowRight, Eye, EyeOff, LockKeyhole, ShieldCheck, UserRound } from 'lucide-vue-next'
import AppLogo from '@/components/app/AppLogo.vue'
import { companyId, accountKey, selectCompany, validCompany } from '@/lib/enterprise'
import { Button, Checkbox, Input, Dialog } from '@/components/ui'
import { apiBody, apiData, ApiError } from '@/lib/http'
import { useBrandStore } from '@/stores/brand'
import { useAuthStore } from '@/stores/auth'

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()
const brand = useBrandStore()
const en = brand.value.locale === 'en'
const text = (zh: string, english: string) => en ? english : zh
const loading = ref(false)
const showPassword = ref(false)
const error = ref('')
const registerEnabled = ref(false)
const sso = ref(false)
async function corporateLogin() {
  error.value = ''
  loading.value = true
  try {
    const { url, state, proof } = await apiData<{ url: string; state: string; proof: string }>({ url: '/auth/sso/start', method: 'POST' })
    sessionStorage.setItem('sso.request', JSON.stringify({ state, proof, next: route.query.redirect }))
    location.assign(url)
  } catch (e) {
    error.value = e instanceof Error ? e.message : text('企业登录不可用', 'Enterprise login is unavailable.')
    loading.value = false
  }
}
const captcha = reactive({ enabled: false, image: '', uuid: '' })

const USERNAME_KEY = accountKey('ruoyi-atelier-username')
const hosted = ref(!!companyId)
const company = ref(companyId)
const invite = ref(false)
const activation = ref('')
const firstPassword = ref('')
const inviteError = ref('')
const intent = ref<'switch' | 'activate' | 'join'>('switch')

async function accept() {
  const id = company.value.trim().toLowerCase()
  inviteError.value = ''
  if (id ? !validCompany(id) : intent.value !== 'switch') { inviteError.value = text('请输入有效的企业代码', 'Enter a valid company code.'); return }
  if (intent.value === 'switch') { selectCompany(id); return }
  loading.value = true
  try {
    const join = intent.value === 'join'
    await apiBody({
      baseURL: '/dev-api', url: join ? '/t/' + id + '/company/accept' : '/platform/activate', method: 'POST',
      data: { id, [join ? 'token' : 'activation']: activation.value.trim(), password: firstPassword.value },
    })
    selectCompany(id)
  } catch (e) { inviteError.value = e instanceof Error ? e.message : text('处理失败', 'Could not complete the request.') }
  finally { loading.value = false }
}
const username = localStorage.getItem(USERNAME_KEY) || ''
const remember = ref(Boolean(username))
const form = reactive({ username, password: '', code: '' })

watch(remember, (checked) => { if (!checked) localStorage.removeItem(USERNAME_KEY) })

async function refreshCaptcha() {
  const body = await apiBody<{ captchaEnabled?: boolean; registerEnabled?: boolean; img?: string; uuid?: string }>({ url: '/captchaImage', method: 'GET' })
  captcha.enabled = Boolean(body.captchaEnabled)
  captcha.image = body.img ? `data:image/gif;base64,${body.img}` : ''
  captcha.uuid = body.uuid || ''
  registerEnabled.value = Boolean(body.registerEnabled)
}

async function submit() {
  error.value = ''
  if (!form.username.trim() || !form.password) { error.value = text('请输入账号和密码', 'Enter your account and password.'); return }
  if (captcha.enabled && !form.code.trim()) { error.value = text('请输入验证码', 'Enter the verification code.'); return }
  loading.value = true
  try {
    await auth.login({ username: form.username.trim(), password: form.password, code: form.code, uuid: captcha.uuid })
    if (remember.value) localStorage.setItem(USERNAME_KEY, form.username.trim())
    else localStorage.removeItem(USERNAME_KEY)
    await router.replace(typeof route.query.redirect === 'string' ? route.query.redirect : '/index')
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : text('登录失败，请稍后重试', 'Sign-in failed. Try again later.')
    form.code = ''
    await refreshCaptcha()
  } finally { loading.value = false }
}

onMounted(async () => {
  try {
    hosted.value = (await apiBody<{ data: { enabled: boolean } }>({ baseURL: '/dev-api', url: '/atelier/mode' })).data.enabled || !!companyId
    await refreshCaptcha()
    if (!companyId) sso.value = (await apiData<{ enabled: boolean }>({ url: '/auth/sso' })).enabled
  } catch (e) { error.value = e instanceof Error ? e.message : text('服务不可用', 'Service unavailable.') }
})
</script>

<template>
  <main class="grid min-h-screen bg-[#171918] lg:grid-cols-[minmax(420px,0.82fr)_1.18fr]">
    <section class="relative hidden min-h-screen flex-col justify-between overflow-hidden border-r border-white/10 p-14 text-white lg:flex">
      <div class="absolute inset-0 opacity-30 [background-image:linear-gradient(rgba(255,255,255,.08)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.08)_1px,transparent_1px)] [background-size:32px_32px]" />
      <div class="relative"><AppLogo inverse /></div>
      <div class="relative max-w-lg py-16">
        <p class="mb-4 text-[11px] font-bold uppercase text-[#df776f]">{{ brand.value.subtitle }}</p>
        <h1 class="whitespace-pre-line break-words font-display text-4xl font-semibold leading-[1.15] sm:text-5xl">{{ brand.value.title }}</h1>
        <p class="mt-6 max-w-md text-sm leading-7 text-[#b8bbb6]">{{ brand.value.description }}</p>
      </div>
      <div class="relative flex items-center gap-2 text-xs text-[#8e928c]"><ShieldCheck class="size-4 text-[#62a79f]" />{{ text('受控访问 · 操作留痕 · 权限隔离', 'Access control · Audit history · Role permissions') }}</div>
    </section>

    <section class="flex min-h-screen min-w-0 items-center justify-center bg-background p-5 sm:p-10">
      <form class="w-full min-w-0 max-w-[400px] [overflow-wrap:anywhere]" @submit.prevent="submit">
        <AppLogo class="mb-6 lg:hidden" />
        <p class="text-[10px] font-bold uppercase text-primary">SECURE ACCESS</p>
        <h2 class="mt-2 font-display text-3xl font-semibold">{{ en ? 'Sign in to ' + brand.value.name : '登录' + brand.value.name }}</h2>
        <p class="mt-2 text-sm leading-6 text-muted-foreground">{{ en ? 'Use the account assigned by your administrator.' : '使用已分配的系统账号继续。' }}</p>

        <div v-if="hosted" class="mt-4 flex flex-wrap items-center gap-3 text-sm">
          <span class="font-medium">{{ companyId ? text('企业', 'Company') + ' · ' + companyId : text('平台工作区', 'Platform workspace') }}</span>
          <button type="button" class="text-primary" @click="invite = true">{{ text('切换 / 加入企业', 'Switch or join a company') }}</button>
        </div>
        <div class="mt-8 space-y-5">
          <label class="block">
            <span class="mb-1.5 block text-xs font-semibold">{{ en ? 'Account' : '账号' }}</span>
            <span class="relative block"><UserRound class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input v-model="form.username" autocomplete="username" :placeholder="en ? 'Account' : '请输入账号'" class="h-11 pl-10" /></span>
          </label>
          <label class="block">
            <span class="mb-1.5 block text-xs font-semibold">{{ en ? 'Password' : '密码' }}</span>
            <span class="relative block"><LockKeyhole class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input v-model="form.password" :type="showPassword ? 'text' : 'password'" autocomplete="current-password" :placeholder="en ? 'Password' : '请输入密码'" class="h-11 px-10" /><button type="button" class="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" :aria-label="showPassword ? text('隐藏密码', 'Hide password') : text('显示密码', 'Show password')" @click="showPassword = !showPassword"><EyeOff v-if="showPassword" class="size-4" /><Eye v-else class="size-4" /></button></span>
          </label>
          <label v-if="captcha.enabled" class="block">
            <span class="mb-1.5 block text-xs font-semibold">{{ text('验证码', 'Verification code') }}</span>
            <span class="grid grid-cols-[minmax(0,1fr)_112px] gap-2"><Input v-model="form.code" :placeholder="text('计算结果', 'Answer')" class="h-11" /><button type="button" class="overflow-hidden rounded-md border border-border bg-white" :aria-label="text('刷新验证码', 'New verification code')" @click="refreshCaptcha"><img :src="captcha.image" :alt="text('验证码', 'Verification code')" class="h-10 w-full object-contain" /></button></span>
          </label>
          <div class="flex flex-wrap items-center justify-between gap-2"><Checkbox v-model="remember" :label="en ? 'Remember account' : '记住账号'" /><RouterLink v-if="registerEnabled" to="/register" class="text-xs text-primary hover:underline">{{ text('创建账号', 'Create account') }}</RouterLink><span v-else class="text-xs text-muted-foreground">{{ text('默认账号由管理员分配', 'Accounts are assigned by your administrator.') }}</span></div>
          <p v-if="error" role="alert" class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{{ error }}</p>
          <Button v-if="sso" variant="outline" size="lg" class="w-full" :disabled="loading" @click="corporateLogin"><ShieldCheck />{{ en ? 'Enterprise login' : '企业单点登录' }}</Button>
          <Button type="submit" size="lg" class="w-full justify-between" :disabled="loading"><span>{{ en ? (loading ? 'Signing in…' : 'Sign in') : loading ? '正在验证…' : '进入控制台' }}</span><ArrowRight class="size-4" /></Button>
        </div>
        <p class="mt-8 text-center text-xs text-muted-foreground">{{ brand.value.name }} <a v-if="brand.value.helpUrl" :href="brand.value.helpUrl" target="_blank" rel="noopener noreferrer" class="ml-3 text-accent underline">{{ en ? 'Help' : '使用帮助' }}</a></p>
      </form>
    </section>
    <Dialog v-model:open="invite" :title="text('企业入口', 'Company access')" width="28rem">
      <form class="space-y-4" @submit.prevent="accept">
        <label class="rh-field">{{ text('操作', 'Action') }}<select v-model="intent" class="rh-select"><option value="switch">{{ text('切换企业', 'Switch company') }}</option><option value="activate">{{ text('首次激活企业', 'Activate company') }}</option><option value="join">{{ text('接受成员邀请', 'Accept invitation') }}</option></select></label>
        <label class="rh-field">{{ text('企业代码', 'Company code') }}<Input v-model="company" :placeholder="text('留空返回平台工作区', 'Leave blank for the platform')" /></label>
        <template v-if="intent !== 'switch'">
          <label class="rh-field">{{ text('一次性凭据', 'One-time code') }}<Input v-model="activation" autocomplete="off" /></label>
          <label class="rh-field">{{ text('设置登录密码', 'Choose a password') }}<Input v-model="firstPassword" type="password" autocomplete="new-password" minlength="12" maxlength="20" :placeholder="text('12 至 20 个字符', '12 to 20 characters')" /></label>
          <p class="rh-hint">{{ intent === 'activate' ? text('激活后使用 admin 和新密码登录。', 'After activation, sign in as admin with your new password.') : text('加入后使用管理员分配的账号登录。', 'After joining, use the account assigned by your administrator.') }}</p>
        </template>
        <p v-if="inviteError" class="rh-error" role="alert">{{ inviteError }}</p>
        <div class="flex justify-end"><Button type="submit" :disabled="loading">{{ text('确认并前往登录', 'Continue to sign in') }}</Button></div>
      </form>
    </Dialog>
  </main>
</template>
