<script setup lang="ts">
defineOptions({ name: 'EmbeddedToolView' })
import PageHeader from '@/components/app/PageHeader.vue'
defineProps<{ kind: 'druid' | 'swagger' }>()
</script>

<template><div class="mx-auto max-w-[1700px] space-y-5"><PageHeader :eyebrow="kind === 'druid' ? 'MONITOR / DATABASE' : 'TOOLS / OPENAPI'" :title="kind === 'druid' ? '数据监控' : '系统接口'" :description="kind === 'druid' ? '连接池与 SQL 运行状态由独立安全控制台提供。' : '浏览后端自动生成的 OpenAPI 契约。'" /><iframe :src="kind === 'druid' ? '/druid/index.html' : '/swagger-ui.html'" :title="kind === 'druid' ? '数据监控控制台' : '系统接口文档'" class="h-[calc(100vh-190px)] min-h-[640px] w-full border border-border bg-white" /></div></template>
