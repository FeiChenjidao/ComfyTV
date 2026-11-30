<template>
  <ImageCutStage :node="node" :state="state" />
</template>

<script setup lang="ts">
import type { LGraphNode } from '@/lib/comfyApp'
import type { StageState } from '@/stores/stageStore'
import ImageCutStage from '@/v2/ImageCutStage.vue'

defineOptions({ inheritAttrs: false })
defineProps<{ node: LGraphNode; state: StageState }>()
</script>
