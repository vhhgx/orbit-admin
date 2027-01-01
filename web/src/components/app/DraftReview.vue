<script setup lang="ts">
import type { EditorDraft } from '@/lib/draft'
import { Button } from '@/components/ui'
defineProps<{ draft: EditorDraft }>()
const describe = (v: unknown) => typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '空')
</script>

<template>
  <section v-if="draft.candidate || draft.conflicts.length || draft.message" class="space-y-3 rounded-md border border-border bg-muted/50 p-4 text-sm">
    <div v-if="draft.candidate" class="flex flex-wrap items-center gap-2">
      <span class="mr-auto">发现 {{ new Date(draft.candidate.time).toLocaleString() }} 的本页草稿</span>
      <Button size="sm" type="button" variant="outline" @click="draft.discard">丢弃草稿</Button>
      <Button size="sm" type="button" @click="draft.restore">恢复草稿</Button>
    </div>
    <p v-if="draft.message" role="status">{{ draft.message }}</p>
    <div v-for="item in draft.conflicts" :key="item.field" class="border-t border-border pt-3">
      <strong>{{ item.label }} 同时被修改，请选择保留的内容</strong>
      <div class="mt-2 grid gap-2 sm:grid-cols-2">
        <button v-for="server in [false, true]" :key="String(server)" type="button" class="min-w-0 rounded border border-border bg-card p-3 text-left hover:border-primary" @click="draft.resolve(item.field, server)">
          <span class="text-xs font-semibold text-primary">{{ server ? '采用最新版本' : '保留我的修改' }}</span>
          <span class="mt-1 block max-h-32 overflow-y-auto whitespace-pre-wrap break-all">{{ describe(server ? item.server : item.mine) }}</span>
        </button>
      </div>
    </div>
  </section>
</template>
