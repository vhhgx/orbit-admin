<script setup lang="ts">
import { ref, watch } from 'vue'
import { apiData } from '@/lib/http'
import { problem } from '@/lib/work'
import { Input } from '@/components/ui'

const props = defineProps<{ app: string; record: number; kind: 'reviewer' | 'recipient'; label: string }>()
const selected = defineModel<number>()
const people = ref<{ name: string; id: number }[]>([])
const search = ref('')
const busy = ref(false)
const error = ref('')
watch(search, (q, _, cancel) => {
  busy.value = true
  error.value = ''
  let active = true
  const timer = window.setTimeout(async () => {
    try {
      const data = await apiData<typeof people.value>({
        url: '/atelier/work/members', params: { module: props.app, ref: props.record, q, role: props.kind },
      })
      if (active) {
        people.value = data
        if (!data.some(person => person.id === selected.value)) selected.value = undefined
      }
    } catch (e) { if (active) error.value = problem(e) }
    finally { if (active) busy.value = false }
  }, q ? 250 : 0)
  cancel(() => { active = false; clearTimeout(timer) })
}, { immediate: true })
</script>

<template>
  <div class="space-y-1.5">
    <span class="text-xs font-medium">{{ label }}</span>
    <Input v-model="search" :aria-label="'查找' + label" placeholder="按姓名或账号查找" maxlength="30" />
    <select v-model="selected" required class="rh-select w-full" :aria-label="label" :disabled="busy">
      <option :value="undefined">{{ busy ? '读取中…' : people.length ? '请选择' : '没有匹配的授权成员' }}</option>
      <option v-for="person in people" :key="person.id" :value="person.id">{{ person.name }}</option>
    </select>
    <p v-if="error" role="alert" class="rh-error">{{ error }}</p>
  </div>
</template>
