<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { apiBody } from '@/lib/http'
import { useAuthStore } from '@/stores/auth'
import { problem } from '@/lib/work'

const router = useRouter()
const auth = useAuthStore()
const error = ref('')
onMounted(async () => {
  const query = new URLSearchParams(location.search)
  const stored = sessionStorage.getItem('sso.request')
  sessionStorage.removeItem('sso.request')
  history.replaceState(history.state, '', '/sso/callback')
  try {
    if (query.has('error') || !stored) throw new Error('企业登录已取消或请求过期')
    const { proof, state, next } = JSON.parse(stored)
    if (!query.get('code') || query.get('state') !== state) throw new Error('无法匹配登录请求，请重试')
    const response = await apiBody<{ token: string }>({
      url: '/auth/sso/complete', method: 'POST', data: { code: query.get('code'), iss: query.get('iss') || undefined, state, proof },
    })
    await auth.startSession(response.token)
    await router.replace(typeof next === 'string' && /^\/(?![\\/])/.test(next) ? next : '/index')
  } catch (e) { error.value = problem(e) }
})
</script>

<template>
  <main class="paper-grid grid min-h-screen place-items-center">
    <div class="rh-panel space-y-4 text-center">
      <h1 class="rh-heading">企业单点登录</h1>
      <p v-if="error" role="alert" class="rh-error">{{ error }}</p>
      <p v-else class="rh-hint">正在确认身份和应用权限…</p>
      <RouterLink v-if="error" to="/login" class="text-sm text-accent">返回登录</RouterLink>
    </div>
  </main>
</template>
