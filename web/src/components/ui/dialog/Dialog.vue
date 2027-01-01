<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'

const open = defineModel<boolean>('open', { default: false })
withDefaults(defineProps<{ title: string; description?: string; width?: string }>(), { width: '42rem' })
</script>

<template>
  <DialogRoot v-model:open="open">
    <slot name="trigger" />
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] data-[state=open]:animate-in" />
      <DialogContent
        class="fixed left-1/2 top-1/2 z-50 max-h-[88vh] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-md border border-border bg-card shadow-2xl focus:outline-none"
        :style="{ maxWidth: width }"
      >
        <header class="flex items-start justify-between border-b border-border px-5 py-4">
          <div>
            <DialogTitle class="font-display text-lg font-semibold">{{ title }}</DialogTitle>
            <DialogDescription v-if="description" class="mt-1 text-sm text-muted-foreground">{{ description }}</DialogDescription>
          </div>
          <DialogClose class="focus-ring rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="关闭">
            <X class="size-4" />
          </DialogClose>
        </header>
        <div class="p-5"><slot /></div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
