<script setup lang="ts">
defineOptions({ name: 'UnauthorizedView' })
import { ArrowLeft, Home, ShieldX } from 'lucide-vue-next'
import { useRouter } from 'vue-router'
import AppLogo from '@/components/app/AppLogo.vue'
import { Button } from '@/components/ui'

const router = useRouter()
</script>

<template>
  <main class="paper-grid flex min-h-screen flex-col bg-background p-5 sm:p-8">
    <AppLogo />
    <section class="mx-auto flex w-full max-w-3xl flex-1 items-center py-12">
      <div class="w-full border-y border-border py-12 sm:grid sm:grid-cols-[180px_1fr] sm:items-center sm:gap-10">
        <div class="relative"><p class="font-display text-8xl font-semibold leading-none text-foreground/10 sm:text-9xl">401</p><ShieldX class="absolute left-16 top-5 size-12 text-primary sm:left-20 sm:top-8" /></div>
        <div class="mt-7 sm:mt-0"><p class="text-[10px] font-bold uppercase text-primary">ACCESS DENIED</p><h1 class="mt-2 font-display text-3xl font-semibold">你没有访问这个功能的权限</h1><p class="mt-3 max-w-xl text-sm leading-7 text-muted-foreground">当前账号已正常登录，但未被授予目标页面所需的菜单或操作权限。你可以返回上一页，或回到工作台。</p><div class="mt-6 flex flex-wrap gap-2"><Button variant="outline" @click="router.back()"><ArrowLeft />返回上一页</Button><RouterLink to="/index" class="focus-ring inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-[#982820]"><Home class="size-4" />回到总览</RouterLink></div></div>
      </div>
    </section>
  </main>
</template>
