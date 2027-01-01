<script setup lang="ts">
defineOptions({ name: 'LockView' })
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowRight, LogOut, ShieldCheck } from 'lucide-vue-next'
import AppLogo from '@/components/app/AppLogo.vue'
import { Button, Input } from '@/components/ui'
import { apiBody, ApiError } from '@/lib/http'
import { initials } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth'
import { useLockStore } from '@/stores/lock'
import { useWorkspaceStore } from '@/stores/workspace'

const router = useRouter()
const auth = useAuthStore()
const lock = useLockStore()
const workspace = useWorkspaceStore()
const password = ref('')
const loading = ref(false)
const error = ref('')
const now = ref(new Date())
let timer: number | undefined

const time = computed(() => new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(now.value))
const date = computed(() => new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(now.value))

async function unlock() {
  error.value = ''
  if (!password.value) { error.value = '请输入当前账号密码'; return }
  loading.value = true
  try {
    await apiBody({ url: '/unlockscreen', method: 'POST', data: { password: password.value } })
    const destination = lock.returnPath
    lock.unlock()
    await router.replace(destination)
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : '解锁失败，请稍后重试'
    password.value = ''
  } finally {
    loading.value = false
  }
}

async function relogin() {
  try { await auth.logout() } finally {
    lock.unlock()
    workspace.clear()
    await router.replace('/login')
  }
}

onMounted(() => { timer = window.setInterval(() => { now.value = new Date() }, 1000) })
onBeforeUnmount(() => { if (timer) window.clearInterval(timer) })
</script>

<template>
  <main class="paper-grid flex min-h-screen flex-col bg-background p-5 sm:p-8">
    <header class="flex items-center justify-between"><AppLogo /><p class="hidden items-center gap-2 text-xs text-muted-foreground sm:flex"><ShieldCheck class="size-4 text-accent" />会话仍保持在线</p></header>
    <section class="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10 text-center">
      <p class="font-mono text-5xl font-medium tabular-nums sm:text-6xl">{{ time }}</p>
      <p class="mt-2 text-sm text-muted-foreground">{{ date }}</p>
      <div class="mt-10 border-y border-border bg-card px-5 py-8 sm:px-8">
        <span class="mx-auto grid size-14 place-items-center rounded-md bg-foreground font-display text-xl font-semibold text-white">{{ initials(auth.displayName) }}</span>
        <h1 class="mt-4 font-display text-2xl font-semibold">{{ auth.displayName }}</h1>
        <p class="mt-1 text-sm text-muted-foreground">{{ auth.federated ? '请退出并通过企业身份重新登录。' : '控制台已锁定，输入密码继续。' }}</p>
        <form v-if="!auth.federated" class="mt-6 space-y-3" @submit.prevent="unlock">
          <Input v-model="password" type="password" autocomplete="current-password" placeholder="当前账号密码" class="h-11 text-center" autofocus />
          <p v-if="error" role="alert" class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-left text-sm text-destructive">{{ error }}</p>
          <Button type="submit" size="lg" class="w-full justify-between" :disabled="loading"><span>{{ loading ? '正在验证…' : '解锁控制台' }}</span><ArrowRight /></Button>
        </form>
      </div>
      <Button variant="ghost" class="mx-auto mt-5 text-muted-foreground" @click="relogin"><LogOut />退出并重新登录</Button>
    </section>
  </main>
</template>
