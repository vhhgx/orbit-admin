<script setup lang="ts">
defineOptions({ name: 'ServerView' })
import { onMounted, ref } from 'vue'
import { Cpu, HardDrive, MemoryStick, RefreshCw, ServerCog } from 'lucide-vue-next'
import PageHeader from '@/components/app/PageHeader.vue'
import UsageBar from '@/components/app/UsageBar.vue'
import { Button } from '@/components/ui'
import { apiData } from '@/lib/http'
import { useToastStore } from '@/stores/toast'

interface ServerInfo {
  cpu: { cpuNum: number; sys: number; used: number; wait: number; free: number }
  mem: { total: number; used: number; free: number; usage: number }
  jvm: { total: number; max: number; free: number; used: number; usage: number; name: string; version: string; home: string; startTime: string; runTime: string; inputArgs: string }
  sys: { computerName: string; computerIp: string; userDir: string; osName: string; osArch: string }
  sysFiles: Array<{ dirName: string; sysTypeName: string; typeName: string; total: string; free: string; used: string; usage: number }>
}

const info = ref<ServerInfo | null>(null)
const loading = ref(false)
const toast = useToastStore()

async function load() {
  loading.value = true
  try { info.value = await apiData<ServerInfo>({ url: '/monitor/server', method: 'GET' }) }
  catch (reason) { toast.show('服务信息加载失败', 'error', reason instanceof Error ? reason.message : undefined) }
  finally { loading.value = false }
}
onMounted(() => void load())
</script>

<template>
  <div class="mx-auto max-w-[1400px] space-y-6">
    <PageHeader eyebrow="MONITOR / HOST" title="服务监控" description="查看计算资源、运行时环境与磁盘容量。"><template #actions><Button variant="outline" :disabled="loading" @click="load"><RefreshCw :class="loading && 'animate-spin'" />刷新数据</Button></template></PageHeader>
    <div v-if="!info" class="py-20 text-center text-sm text-muted-foreground">{{ loading ? '正在读取服务数据…' : '暂无服务数据' }}</div>
    <template v-else>
      <section class="grid border-y border-l border-border bg-card md:grid-cols-3">
        <article class="border-b border-r border-border p-5 md:border-b-0"><div class="mb-6 flex items-center gap-2 text-xs font-semibold"><Cpu class="size-4 text-primary" />CPU · {{ info.cpu.cpuNum }} 核</div><UsageBar label="综合使用率" :value="info.cpu.used" :detail="`系统 ${info.cpu.sys}% · 空闲 ${info.cpu.free}%`" /></article>
        <article class="border-b border-r border-border p-5 md:border-b-0"><div class="mb-6 flex items-center gap-2 text-xs font-semibold"><MemoryStick class="size-4 text-accent" />物理内存</div><UsageBar label="内存占用" tone="accent" :value="info.mem.usage" :detail="`${info.mem.used} GB / ${info.mem.total} GB`" /></article>
        <article class="border-r border-border p-5"><div class="mb-6 flex items-center gap-2 text-xs font-semibold"><ServerCog class="size-4 text-[#9b6b05] dark:text-[#e0b34f]" />{{ info.jvm.name }}</div><UsageBar label="运行时内存" tone="warning" :value="info.jvm.usage" :detail="`${info.jvm.used} MB / ${info.jvm.total} MB`" /></article>
      </section>
      <section class="grid gap-6 lg:grid-cols-2">
        <div class="border-y border-border bg-card"><h2 class="border-b border-border px-4 py-3 font-display text-base font-semibold">服务器信息</h2><dl class="grid grid-cols-[130px_1fr] gap-y-3 p-4 text-sm"><dt class="text-muted-foreground">服务器名称</dt><dd>{{ info.sys.computerName }}</dd><dt class="text-muted-foreground">服务器 IP</dt><dd>{{ info.sys.computerIp }}</dd><dt class="text-muted-foreground">操作系统</dt><dd>{{ info.sys.osName }} / {{ info.sys.osArch }}</dd><dt class="text-muted-foreground">项目路径</dt><dd class="truncate font-mono text-xs">{{ info.sys.userDir }}</dd></dl></div>
        <div class="border-y border-border bg-card"><h2 class="border-b border-border px-4 py-3 font-display text-base font-semibold">运行时信息</h2><dl class="grid grid-cols-[130px_1fr] gap-y-3 p-4 text-sm"><dt class="text-muted-foreground">运行时版本</dt><dd>{{ info.jvm.version }}</dd><dt class="text-muted-foreground">启动时间</dt><dd>{{ info.jvm.startTime }}</dd><dt class="text-muted-foreground">运行时长</dt><dd>{{ info.jvm.runTime }}</dd><dt class="text-muted-foreground">安装路径</dt><dd class="truncate font-mono text-xs">{{ info.jvm.home }}</dd></dl></div>
      </section>
      <section><h2 class="mb-3 flex items-center gap-2 font-display text-lg font-semibold"><HardDrive class="size-4" />磁盘状态</h2><div class="grid gap-3 md:grid-cols-2"><article v-for="disk in info.sysFiles" :key="disk.dirName" class="border-y border-border bg-card p-4"><UsageBar :label="`${disk.dirName} · ${disk.typeName}`" :value="disk.usage" :detail="`${disk.used} / ${disk.total}，剩余 ${disk.free}`" :tone="disk.usage > 90 ? 'primary' : 'accent'" /></article></div></section>
    </template>
  </div>
</template>
