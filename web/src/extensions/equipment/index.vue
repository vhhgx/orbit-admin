<script setup lang="ts">
import WorkEntry from '@/components/work/WorkEntry.vue'
import ResourceView from '@/views/resources/ResourceView.vue'
import { resource } from './resource.generated'
</script>

<template>
  <ResourceView :resource="resource.key" :definition="resource">
    <template #record="{ row }">
      <WorkEntry app="equipment" :record="Number(row.equipmentId)" :revision="Number(row.revision)" class="mt-4" />
    </template>
  </ResourceView>
</template>
