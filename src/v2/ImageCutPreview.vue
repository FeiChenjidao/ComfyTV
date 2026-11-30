<template>
  <div class="cut-preview" :style="{
    '--cut-columns': columns,
    '--cut-rows': Math.max(1, Math.ceil(tiles.length / columns)),
    '--cut-gap': `${IMAGE_PREVIEW_GAP}px`,
    '--cut-min-tile': `${IMAGE_PREVIEW_MIN_TILE}px`,
  }">
    <button
      v-for="tile in tiles"
      :key="tile.index"
      type="button"
      class="cut-preview__tile"
      :aria-label="tileLabel(tile)"
      :aria-pressed="tile.index === selectedIndex"
      :title="tileLabel(tile)"
      @click.stop="$emit('select', tile.index)"
    >
      <span class="cut-preview__frame" :style="frameStyle(tile)">
        <img :src="image.src" alt="" draggable="false" :style="imageStyle(tile)" />
      </span>
      <span v-if="!compact" class="cut-preview__label">{{ tile.label }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import type { useImageCut } from '@/composables/stages/useImageCut'
import { IMAGE_PREVIEW_GAP, IMAGE_PREVIEW_MIN_TILE } from '@/v2/imagePreviewLayout'
import { useI18n } from 'vue-i18n'

type Tile = ReturnType<typeof useImageCut>['tiles']['value'][number]
const props = defineProps<{
  image: HTMLImageElement
  tiles: Tile[]
  columns: number
  selectedIndex?: number
  compact?: boolean
}>()
defineEmits<{ select: [index: number] }>()
const { t } = useI18n()

function tileLabel(tile: Tile) {
  return t('imageCut.tileLabel', { label: tile.label, width: tile.width, height: tile.height })
}

function frameStyle(tile: Tile) {
  return {
    width: `${Math.min(100, tile.width / tile.height * 100)}%`,
    height: `${Math.min(100, tile.height / tile.width * 100)}%`,
  }
}

function imageStyle(tile: Tile) {
  return {
    left: `${-tile.x / tile.width * 100}%`,
    top: `${-tile.y / tile.height * 100}%`,
    width: `${props.image.naturalWidth / tile.width * 100}%`,
    height: `${props.image.naturalHeight / tile.height * 100}%`,
  }
}
</script>

<style scoped>
.cut-preview {
  display: grid;
  align-content: start;
  gap: var(--cut-gap);
  margin-inline: auto;
  grid-template-columns: repeat(var(--cut-columns), minmax(0, 1fr));
  --cut-cell: max(var(--cut-min-tile), calc((100cqh + var(--cut-gap)) / var(--cut-rows) - var(--cut-gap)));
  width: var(--cut-preview-width, min(100%, calc((var(--cut-cell) + var(--cut-gap)) * var(--cut-columns) - var(--cut-gap))));
}
.cut-preview__tile {
  position: relative;
  display: grid;
  place-items: center;
  min-width: 0;
  aspect-ratio: 1;
  overflow: hidden;
  padding: 0;
  border: 1px solid var(--v2-chip-border);
  border-radius: 7px;
  background: var(--v2-checker);
  background-size: 14px 14px;
  cursor: pointer;
}
.cut-preview__tile[aria-pressed='true'] {
  border-color: var(--v2-accent);
  box-shadow: inset 0 0 0 1px var(--v2-accent);
}
.cut-preview__tile[aria-pressed='true']::after {
  content: '';
  position: absolute;
  inset: 0;
  border: 1px solid var(--v2-accent);
  border-radius: inherit;
  pointer-events: none;
}
.cut-preview__frame {
  position: relative;
  overflow: hidden;
}
.cut-preview__frame img {
  position: absolute;
  display: block;
  max-width: none;
  max-height: none;
  pointer-events: none;
  user-select: none;
}
.cut-preview__label {
  position: absolute;
  inset: auto auto 3px 3px;
  max-width: calc(100% - 6px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border-radius: 3px;
  padding: 2px 4px;
  color: white;
  background: rgb(0 0 0 / .68);
  font: 600 10px/1 system-ui, sans-serif;
}
</style>
