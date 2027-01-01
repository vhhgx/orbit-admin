<script setup lang="ts">
import { ref } from 'vue'
import { Bookmark, Columns3, Pin, Trash2, X } from 'lucide-vue-next'
import { Button, Checkbox, Input, Popover } from '@/components/ui'
import type { Grid } from '@/lib/grid'

const props = defineProps<{ grid: Grid; unpaged?: boolean }>()
const name = ref('')
const open = ref(false)
const deleting = ref('')

async function save() {
  if (await props.grid.save(name.value)) name.value = ''
}
async function remove(label: string) {
  if (deleting.value !== label) { deleting.value = label; return }
  await props.grid.sync(props.grid.views.value.filter(v => v.name !== label))
  deleting.value = ''
}
</script>

<template>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-xs text-muted-foreground"><slot /></span>
      <button v-for="chip in grid.chips" :key="chip.key" class="flex items-center gap-1 rounded border border-border bg-card px-2 py-1 text-xs" :aria-label="'移除条件 ' + chip.text" @click="grid.clearFilter(chip.key)">
        <span class="max-w-44 truncate">{{ chip.text }}</span><X class="size-3" />
      </button>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <select v-if="!unpaged" v-model.number="grid.layout.size" aria-label="每页条数" class="rh-select !h-8 !text-xs" @change="grid.reload">
        <option v-for="size in [10,20,50,100]" :key="size" :value="size">{{ size }} 条 / 页</option>
      </select>
      <Popover v-model:open="open" content-class="w-[min(340px,90vw)] p-4">
        <template #trigger><Button variant="outline" size="sm"><Bookmark />个人视图</Button></template>
        <p class="mb-3 text-sm font-semibold">保存筛选、排序和表格布局</p>
        <form class="flex gap-2" @submit.prevent="save">
          <Input v-model="name" placeholder="视图名称" maxlength="30" />
          <Button type="submit" :disabled="!name.trim() || grid.busy">保存</Button>
        </form>
        <p v-if="grid.error" role="alert" class="text-xs text-destructive">{{ grid.error }}</p>
        <div class="mt-3 max-h-[38vh] divide-y divide-border overflow-auto">
          <div v-for="view in grid.views.value" :key="view.name" class="flex items-center gap-2 py-1">
            <button class="min-w-0 flex-1 truncate py-1 text-left text-sm hover:text-primary" @click="grid.selectView(view); open = false">{{ view.name }}</button>
            <Button variant="ghost" size="sm" class="text-destructive" :aria-label="'删除视图 ' + view.name" :disabled="grid.busy" @click="remove(view.name)"><Trash2 />{{ deleting === view.name ? '确认删除' : '' }}</Button>
          </div>
        </div>
        <div class="mt-2 flex justify-between"><Button variant="ghost" size="sm" @click="grid.selectView(); open = false">恢复默认</Button><Button variant="ghost" size="sm" @click="grid.sync()">重新读取</Button></div>
      </Popover>
      <Popover content-class="w-[min(365px,94vw)] p-4">
        <template #trigger><Button variant="outline" size="sm"><Columns3 />表格设置</Button></template>
        <div class="flex items-center justify-between gap-3"><p class="text-sm font-semibold">显示列与列宽</p><Checkbox v-model="grid.layout.compact" label="紧凑模式" /></div>
        <p class="rh-hint my-2">列宽可填 80 到 480 像素。点击图钉固定一列。</p>
        <div class="max-h-[50vh] divide-y divide-border overflow-auto">
          <div v-for="column in grid.columns" :key="column.key" class="flex items-center gap-2 py-1.5">
            <Checkbox :model-value="!grid.layout.hidden.includes(column.key)" :label="column.label" @update:model-value="grid.toggle(column.key, $event)" />
            <input class="rh-select ml-auto !h-8 w-20 !px-2" type="number" min="80" max="480" step="10" placeholder="自动" :aria-label="column.label + '列宽'" :value="grid.layout.widths[column.key]" @change="grid.width(column.key, ($event.target as HTMLInputElement).value)" />
            <Button size="icon" variant="ghost" :aria-label="'固定' + column.label" :aria-pressed="grid.layout.pin === column.key" :disabled="grid.layout.hidden.includes(column.key)" :class="grid.layout.pin === column.key ? 'bg-primary/10 text-primary' : ''" @click="grid.layout.pin = grid.layout.pin === column.key ? '' : column.key"><Pin /></Button>
          </div>
        </div>
      </Popover>
    </div>
  </div>
</template>
