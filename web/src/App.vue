<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import ToastViewport from '@/components/app/ToastViewport.vue'
import { useAuthStore } from '@/stores/auth'
import { useLockStore } from '@/stores/lock'
import { useToastStore } from '@/stores/toast'

const router = useRouter()
const auth = useAuthStore()
const lock = useLockStore()
const toast = useToastStore()

function sessionExpired() {
  auth.clear()
  lock.unlock()
  toast.show('登录状态已过期', 'warning', '请重新登录后继续操作。')
  void router.push({ name: 'login', query: { redirect: router.currentRoute.value.fullPath } })
}

onMounted(() => window.addEventListener('session-expired', sessionExpired))
onUnmounted(() => window.removeEventListener('session-expired', sessionExpired))
</script>

<template>
  <RouterView v-slot="{ Component }">
    <Transition name="page" mode="out-in"><component :is="Component" /></Transition>
  </RouterView>
  <ToastViewport />
</template>
