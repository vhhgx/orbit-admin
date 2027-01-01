<script setup lang="ts">
const model = defineModel<boolean>({ default: false })
defineProps<{ disabled?: boolean; label?: string }>()
</script>

<template>
  <label class="inline-flex items-center gap-2 text-sm" :class="disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'">
    <button
      type="button"
      role="switch"
      :aria-checked="model"
      :disabled="disabled"
      class="focus-ring relative h-5 w-9 rounded-full border transition-colors"
      :class="model ? 'border-accent bg-accent' : 'border-input bg-secondary'"
      @click="model = !model"
    >
      <span class="absolute top-[2px] size-3.5 rounded-full bg-white shadow-sm transition-transform" :class="model ? 'translate-x-[17px]' : 'translate-x-[2px]'" />
    </button>
    <span v-if="label">{{ label }}</span>
  </label>
</template>
