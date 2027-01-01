<script setup lang="ts">
defineOptions({ name: 'NotFoundView' })
import { ArrowLeft } from 'lucide-vue-next'
import { Button } from '@/components/ui'
</script>

<template>
  <main class="paper-grid grid min-h-screen place-items-center bg-background p-6">
    <section class="max-w-lg text-center"><p class="font-display text-8xl font-semibold text-foreground/10">404</p><h1 class="-mt-8 font-display text-3xl font-semibold">页面没有找到</h1><p class="mt-3 text-sm leading-6 text-muted-foreground">地址可能已调整，或当前账号没有对应入口。</p><Button class="mt-6" @click="$router.push('/index')"><ArrowLeft />返回工作台</Button></section>
  </main>
</template>
