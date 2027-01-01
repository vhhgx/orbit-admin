<script setup lang="ts">
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from 'lucide-vue-next'
import { useToastStore } from '@/stores/toast'

const toast = useToastStore()
const icons = { success: CheckCircle2, error: AlertCircle, info: Info, warning: TriangleAlert }
</script>

<template>
  <div class="pointer-events-none fixed right-4 top-4 z-[100] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
    <TransitionGroup name="toast">
      <article
        v-for="item in toast.messages"
        :key="item.id"
        class="pointer-events-auto flex items-start gap-3 rounded-md border border-border bg-popover p-3 shadow-xl"
      >
        <component :is="icons[item.tone]" class="mt-0.5 size-4 shrink-0" :class="{ 'text-accent': item.tone === 'success', 'text-destructive': item.tone === 'error', 'text-[#9b6b05] dark:text-[#e0b34f]': item.tone === 'warning', 'text-muted-foreground': item.tone === 'info' }" />
        <div class="min-w-0 flex-1">
          <p class="text-sm font-semibold">{{ item.title }}</p>
          <p v-if="item.description" class="mt-0.5 text-xs leading-5 text-muted-foreground">{{ item.description }}</p>
        </div>
        <button class="rounded p-1 text-muted-foreground hover:bg-muted" aria-label="关闭通知" @click="toast.dismiss(item.id)"><X class="size-3.5" /></button>
      </article>
    </TransitionGroup>
  </div>
</template>

<style scoped lang="scss">
.toast-enter-active, .toast-leave-active { transition: opacity .2s ease, transform .2s ease; }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateX(12px); }
</style>
