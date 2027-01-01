<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, ImageOff } from 'lucide-vue-next'
import { Input, Popover } from '@/components/ui'
import { defaultIcon, iconOptions, resolveIcon } from '@/config/icons'
import { cn } from '@/lib/utils'

const model = defineModel<string | undefined>({ default: '' })
const open = ref(false)
const keyword = ref('')

const filtered = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return query ? iconOptions.filter((option) => option.name.includes(query)) : iconOptions
})
const currentIcon = computed(() => resolveIcon(model.value))
/** 已存值不在图标库中(例如旧若依前端的 SVG 图标名)时展示默认图标,由用户重新选择 */
const unknownValue = computed(() => Boolean(model.value?.trim()) && !currentIcon.value)

function select(name: string) {
  model.value = name
  open.value = false
}
</script>

<template>
  <Popover v-model:open="open" align="start" content-class="w-[min(320px,calc(100vw-2rem))] p-3">
    <template #trigger>
      <button
        type="button"
        :class="cn('focus-ring flex h-9 w-full items-center gap-2 rounded-md border border-input bg-card px-3 text-sm', !model && 'text-muted-foreground')"
      >
        <component :is="currentIcon || defaultIcon" v-if="model" class="size-4 shrink-0" :class="unknownValue && 'text-muted-foreground'" />
        <ImageOff v-else class="size-4 shrink-0" />
        <span class="flex-1 truncate text-left">{{ model || '选择图标' }}</span>
        <ChevronDown class="size-3.5 shrink-0 text-muted-foreground" />
      </button>
    </template>
    <Input v-model="keyword" placeholder="搜索图标名称" class="mb-2" />
    <p v-if="unknownValue" class="mb-2 rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">当前值「{{ model }}」不在图标库中,显示为默认图标,请重新选择</p>
    <div class="grid max-h-60 grid-cols-5 gap-1 overflow-y-auto sm:grid-cols-6">
      <button
        v-for="option in filtered"
        :key="option.name"
        type="button"
        :title="option.name"
        :aria-label="option.name"
        :class="cn('focus-ring grid size-10 place-items-center rounded-md hover:bg-muted', model === option.name ? 'bg-primary text-white hover:bg-primary' : 'text-foreground')"
        @click="select(option.name)"
      >
        <component :is="option.icon" class="size-4.5" />
      </button>
      <p v-if="!filtered.length" class="col-span-full py-6 text-center text-xs text-muted-foreground">没有匹配的图标</p>
    </div>
  </Popover>
</template>
