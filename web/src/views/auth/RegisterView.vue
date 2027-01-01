<script setup lang="ts">
defineOptions({ name: 'RegisterView' })
import { onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowLeft, ArrowRight, Eye, EyeOff, LockKeyhole, UserPlus, UserRound } from 'lucide-vue-next'
import AppLogo from '@/components/app/AppLogo.vue'
import { Button, Input } from '@/components/ui'
import { apiBody, ApiError } from '@/lib/http'

const router = useRouter()
const loading = ref(false)
const checking = ref(true)
const registerEnabled = ref(false)
const showPassword = ref(false)
const showConfirmation = ref(false)
const error = ref('')
const success = ref('')
const captcha = reactive({ enabled: false, image: '', uuid: '' })
const form = reactive({ username: '', password: '', confirmPassword: '', code: '' })

async function refreshCaptcha() {
  try {
    const body = await apiBody<{ captchaEnabled?: boolean; registerEnabled?: boolean; img?: string; uuid?: string }>({ url: '/captchaImage', method: 'GET' })
    captcha.enabled = Boolean(body.captchaEnabled)
    captcha.image = body.img ? `data:image/gif;base64,${body.img}` : ''
    captcha.uuid = body.uuid || ''
    registerEnabled.value = body.registerEnabled !== false
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : '无法读取注册配置'
  } finally {
    checking.value = false
  }
}

async function submit() {
  error.value = ''
  success.value = ''
  const username = form.username.trim()
  if (!registerEnabled.value) { error.value = '当前系统没有开启注册功能'; return }
  if (username.length < 2 || username.length > 20) { error.value = '账号长度必须在 2 到 20 个字符之间'; return }
  if (form.password.length < 5 || form.password.length > 20) { error.value = '密码长度必须在 5 到 20 个字符之间'; return }
  if (form.password !== form.confirmPassword) { error.value = '两次输入的密码不一致'; return }
  if (captcha.enabled && !form.code.trim()) { error.value = '请输入验证码'; return }

  loading.value = true
  try {
    await apiBody({ url: '/register', method: 'POST', data: { username, password: form.password, code: form.code, uuid: captcha.uuid } })
    success.value = `账号 ${username} 注册成功，正在返回登录页`
    window.setTimeout(() => void router.replace({ name: 'login' }), 900)
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : '注册失败，请稍后重试'
    form.code = ''
    await refreshCaptcha()
  } finally {
    loading.value = false
  }
}

onMounted(() => void refreshCaptcha())
</script>

<template>
  <main class="grid min-h-screen bg-background lg:grid-cols-[minmax(360px,.72fr)_1.28fr]">
    <section class="relative hidden overflow-hidden bg-[#171918] p-12 text-white lg:flex lg:flex-col lg:justify-between">
      <div class="absolute inset-0 opacity-30 [background-image:linear-gradient(rgba(255,255,255,.08)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.08)_1px,transparent_1px)] [background-size:32px_32px]" />
      <AppLogo class="relative" inverse />
      <div class="relative max-w-md">
        <p class="text-[11px] font-bold uppercase text-[#df776f]">CONTROLLED ONBOARDING</p>
        <h1 class="mt-3 font-display text-4xl font-semibold leading-tight">加入工作空间，<br />从清晰权限开始。</h1>
        <p class="mt-5 text-sm leading-7 text-[#b8bbb6]">注册能力由系统管理员统一控制。账号创建后仍受角色、菜单和数据范围约束。</p>
      </div>
      <p class="relative text-xs text-[#8e928c]">账号自助服务 · 权限隔离 · 操作留痕</p>
    </section>

    <section class="flex min-h-screen items-center justify-center p-5 sm:p-10">
      <form class="w-full max-w-[420px]" @submit.prevent="submit">
        <div class="mb-8 flex items-center justify-between lg:hidden"><AppLogo /><Button variant="ghost" size="icon" aria-label="返回登录" @click="router.push('/login')"><ArrowLeft /></Button></div>
        <p class="text-[10px] font-bold uppercase text-primary">ACCOUNT REQUEST</p>
        <h2 class="mt-2 font-display text-3xl font-semibold">创建系统账号</h2>
        <p class="mt-2 text-sm leading-6 text-muted-foreground">填写基础凭据，账号权限将在登录后按角色加载。</p>

        <div v-if="checking" class="mt-8 rounded-md border border-border bg-card p-5 text-sm text-muted-foreground">正在读取注册配置…</div>
        <div v-else-if="!registerEnabled" class="mt-8 rounded-md border border-border bg-card p-5">
          <div class="flex items-start gap-3"><span class="grid size-9 shrink-0 place-items-center rounded-md bg-muted"><LockKeyhole class="size-4" /></span><div><p class="font-medium">自助注册当前未开放</p><p class="mt-1 text-sm leading-6 text-muted-foreground">请联系管理员创建账号，或使用已有账号登录。</p></div></div>
          <Button class="mt-5 w-full" variant="outline" @click="router.push('/login')"><ArrowLeft />返回登录</Button>
        </div>
        <div v-else class="mt-8 space-y-4">
          <label class="block"><span class="mb-1.5 block text-xs font-semibold">账号</span><span class="relative block"><UserRound class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input v-model="form.username" autocomplete="username" placeholder="2 至 20 个字符" class="h-11 pl-10" /></span></label>
          <label class="block"><span class="mb-1.5 block text-xs font-semibold">密码</span><span class="relative block"><LockKeyhole class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input v-model="form.password" :type="showPassword ? 'text' : 'password'" autocomplete="new-password" placeholder="5 至 20 个字符" class="h-11 px-10" /><button type="button" class="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" :aria-label="showPassword ? '隐藏密码' : '显示密码'" @click="showPassword = !showPassword"><EyeOff v-if="showPassword" class="size-4" /><Eye v-else class="size-4" /></button></span></label>
          <label class="block"><span class="mb-1.5 block text-xs font-semibold">确认密码</span><span class="relative block"><LockKeyhole class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input v-model="form.confirmPassword" :type="showConfirmation ? 'text' : 'password'" autocomplete="new-password" placeholder="再次输入密码" class="h-11 px-10" /><button type="button" class="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" :aria-label="showConfirmation ? '隐藏确认密码' : '显示确认密码'" @click="showConfirmation = !showConfirmation"><EyeOff v-if="showConfirmation" class="size-4" /><Eye v-else class="size-4" /></button></span></label>
          <label v-if="captcha.enabled" class="block"><span class="mb-1.5 block text-xs font-semibold">验证码</span><span class="grid grid-cols-[1fr_112px] gap-2"><Input v-model="form.code" placeholder="计算结果" class="h-11" /><button type="button" class="overflow-hidden rounded-md border border-border bg-white" aria-label="刷新验证码" @click="refreshCaptcha"><img :src="captcha.image" alt="验证码" class="h-10 w-full object-contain" /></button></span></label>
          <p v-if="error" role="alert" class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{{ error }}</p>
          <p v-if="success" role="status" class="rounded-md border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-accent">{{ success }}</p>
          <Button type="submit" size="lg" class="w-full justify-between" :disabled="loading"><span class="flex items-center gap-2"><UserPlus class="size-4" />{{ loading ? '正在创建…' : '创建账号' }}</span><ArrowRight /></Button>
          <button type="button" class="mx-auto block text-xs text-muted-foreground hover:text-foreground" @click="router.push('/login')">已有账号，返回登录</button>
        </div>
      </form>
    </section>
  </main>
</template>
