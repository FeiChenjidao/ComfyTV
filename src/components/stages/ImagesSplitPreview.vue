<template>
  <div class="split-preview">
    <div v-if="!items.length" class="split-preview__empty">
      {{ connected ? $t('imagesSplit.empty') : $t('imagesSplit.connect') }}
    </div>
    <div v-else ref="viewport" class="split-preview__viewport">
      <div class="split-preview__list" :style="gridStyle">
        <button
          v-for="(item, index) in items"
          :key="`${item.index}:${item.image_url}`"
          type="button"
          class="split-preview__item"
          :data-on="selectedSet.has(index) ? '1' : ''"
          :aria-selected="selectedSet.has(index)"
          @click="$emit('select', index, $event)"
        >
          <span class="split-preview__name" :title="item.label">{{ item.label }}</span>
          <div class="split-preview__thumb">
            <ThumbImg :src="item.image_url" :thumb-max="1024" />
          </div>
        </button>
      </div>
    </div>
    <div v-if="items.length" class="split-preview__hint">
      {{ $t('imagesSplit.selectHint') }}
    </div>
    <div v-if="truncated" class="split-preview__hint">
      {{ $t('imagesSplit.truncated', { n: max }) }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useElementSize } from '@vueuse/core'

import ThumbImg from '@/components/widgets/ThumbImg.vue'
import type { ImageGroupItem } from '@/composables/stages/imagesSplit'
import { IMAGE_PREVIEW_GAP, IMAGE_PREVIEW_MIN_TILE, fitImagePreviewColumns } from '@/v2/imagePreviewLayout'

const props = defineProps<{
  items: ImageGroupItem[]
  truncated: boolean
  connected: boolean
  max: number
  selectedSet: Set<number>
}>()

defineEmits<{
  select: [index: number, event: MouseEvent]
}>()

const LABEL_HEIGHT = 20
const viewport = ref<HTMLElement | null>(null)
const { width, height } = useElementSize(viewport)
const gridStyle = computed(() => {
  const count = props.items.length
  const columns = fitImagePreviewColumns(count, width.value, height.value, LABEL_HEIGHT)
  return {
    '--split-columns': columns,
    '--split-rows': Math.max(1, Math.ceil(count / columns)),
    '--split-gap': `${IMAGE_PREVIEW_GAP}px`,
    '--split-min-tile': `${IMAGE_PREVIEW_MIN_TILE}px`,
    '--split-label-height': `${LABEL_HEIGHT}px`,
  }
})
</script>

<style scoped>
.split-preview {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  flex: 1;
}
.split-preview__empty {
  display: flex;
  flex: 1;
  min-height: 120px;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 8px;
  font-size: 11px;
  color: var(--p-text-muted-color, #9ca3af);
}
.split-preview__viewport {
  container-type: size;
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  scrollbar-gutter: stable;
}
.split-preview__list {
  display: grid;
  align-content: start;
  gap: var(--split-gap);
  grid-template-columns: repeat(var(--split-columns), minmax(0, 1fr));
  --split-tile: max(var(--split-min-tile), calc((100cqh + var(--split-gap)) / var(--split-rows) - var(--split-gap) - var(--split-label-height)));
  width: min(100%, calc((var(--split-tile) + var(--split-gap)) * var(--split-columns) - var(--split-gap)));
  margin-inline: auto;
}
.split-preview__item {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  appearance: none;
}
.split-preview__item[data-on='1'] .split-preview__name {
  color: var(--p-primary-color, #a78bfa);
}
.split-preview__item[data-on='1'] .split-preview__thumb {
  outline: 2px solid var(--p-primary-color, #a78bfa);
  outline-offset: -2px;
}
.split-preview__name {
  box-sizing: border-box;
  height: var(--split-label-height);
  flex: none;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
}
.split-preview__thumb {
  width: 100%;
  aspect-ratio: 1 / 1;
  overflow: hidden;
  border-radius: 8px;
  background-color: #1a1a1a;
  background-image:
    linear-gradient(45deg, #2a2a2a 25%, transparent 25%),
    linear-gradient(-45deg, #2a2a2a 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #2a2a2a 75%),
    linear-gradient(-45deg, transparent 75%, #2a2a2a 75%);
  background-size: 16px 16px;
  background-position: 0 0, 0 8px, 8px -8px, -8px 0;
}
.split-preview__thumb :deep(img) {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}
.split-preview__hint {
  font-size: 10px;
  text-align: center;
  color: var(--p-text-muted-color, #9ca3af);
}
</style>
