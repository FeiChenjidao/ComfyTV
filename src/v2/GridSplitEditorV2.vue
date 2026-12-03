<template>
  <div class="v2-ed" @pointerdown.stop>
    <div ref="containerEl" class="v2-ed__canvas">
      <div class="v2-ed__fit">
        <img
          v-if="sourceImageUrl"
          ref="imgEl"
          :src="sourceImageUrl"
          :style="displayed ? { width: displayed.w + 'px', height: displayed.h + 'px' } : undefined"
          draggable="false"
          @load="onImgLoad"
          @dragstart.prevent
        />
      </div>
      <div v-if="sourceImageUrl" class="v2-grid__overlay">
        <div v-for="(style, i) in vBands" :key="`v${i}`" class="v2-grid__band" :style="style" />
        <div v-for="(style, i) in hBands" :key="`h${i}`" class="v2-grid__band" :style="style" />
      </div>
      <slot v-if="sourceImageUrl && displayed" name="annotations"
        :scale="displayed.scale" :left="displayed.ox" :top="displayed.oy" />
      <div v-if="!sourceImageUrl" class="v2-ed__empty">{{ $t('gridSplit.connectImage') }}</div>
    </div>

    <div class="v2-ed__panel">
      <GridSplitControlsV2 :rows="rows" :cols="cols" :border="border" :outer-border="outerBorder"
        @grid="setGrid" @border="setBorder" @outer-border="setOuterBorder" />
    </div>

    <div v-if="!controller" class="v2-ed__status">
      <span class="v2-ed__dims">{{ rows }} × {{ cols }}</span>
      <span class="v2-ed__spacer" />
      <span v-if="!sourceImageUrl">{{ $t('gridSplit.connectImage') }}</span>
      <span v-else-if="splitting" class="v2-ed__busy">{{ $t('gridSplit.splitting', { n: rows * cols }) }}</span>
      <span v-else-if="state.output" class="v2-ed__ok">{{ $t('gridSplit.done', { n: rows * cols }) }}</span>
      <span v-else>{{ $t('gridSplit.pickGrid') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useElementSize } from '@vueuse/core'

import { displayedImageRect, dividerBands, useGridSplit } from '@/composables/stages/useGridSplit'
import type { LGraphNode } from '@/lib/comfyApp'
import type { StageState } from '@/stores/stageStore'
import GridSplitControlsV2 from '@/v2/GridSplitControlsV2.vue'

const props = defineProps<{
  node: LGraphNode
  state: StageState
  controller?: ReturnType<typeof useGridSplit>
  imageUrl?: string | null
}>()

const { sourceImageUrl: legacyImageUrl, rows, cols, setGrid, border, setBorder,
        outerBorder, setOuterBorder, splitting } =
  props.controller ?? useGridSplit(props.node, props.state)
const sourceImageUrl = computed(() => props.controller ? props.imageUrl : legacyImageUrl.value)

const containerEl = ref<HTMLDivElement | null>(null)
const imgEl = ref<HTMLImageElement | null>(null)
const natW = ref(0)
const natH = ref(0)
const { width: contW, height: contH } = useElementSize(containerEl)

function onImgLoad() {
  if (!imgEl.value) return
  natW.value = imgEl.value.naturalWidth
  natH.value = imgEl.value.naturalHeight
}

const displayed = computed(() =>
  displayedImageRect(natW.value, natH.value, contW.value, contH.value))

const vBands = computed(() => {
  const d = displayed.value
  if (!d) return []
  return dividerBands('v', d, natW.value, cols.value, border.value, outerBorder.value)
})

const hBands = computed(() => {
  const d = displayed.value
  if (!d) return []
  return dividerBands('h', d, natH.value, rows.value, border.value, outerBorder.value)
})
</script>

<style scoped>
.v2-grid__overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.v2-grid__band {
  position: absolute;
  background: color-mix(in srgb, var(--v2-accent) 75%, transparent);
  box-shadow: 0 0 3px rgba(0, 0, 0, 0.7);
}
</style>
