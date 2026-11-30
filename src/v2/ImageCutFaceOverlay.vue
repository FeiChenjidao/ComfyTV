<template>
  <div class="cut-faces">
    <button
      v-for="tile in shown"
      :key="tile.id"
      type="button"
      class="cut-faces__tile"
      :class="{ 'cut-faces__tile--selected': tile.index === selectedIndex }"
      :disabled="!annotating"
      :aria-label="tile.label"
      :style="{
        left: `${left + tile.x * scale}px`,
        top: `${top + tile.y * scale}px`,
        width: `${tile.width * scale}px`,
        height: `${tile.height * scale}px`,
      }"
      @click.stop="$emit('stamp', tile.index)"
    >
      <span v-if="tile.faceLabel">{{ tile.faceLabel }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { useImageCut } from '@/composables/stages/useImageCut'

const props = defineProps<{
  tiles: ReturnType<typeof useImageCut>['tiles']['value']
  annotating: boolean
  selectedIndex?: number
  scale: number
  left: number
  top: number
}>()
defineEmits<{ stamp: [index: number] }>()
const shown = computed(() => props.annotating ? props.tiles : props.tiles.filter(tile => tile.faceLabel))
</script>

<style scoped>
.cut-faces {
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
}
.cut-faces__tile {
  position: absolute;
  display: flex;
  align-items: flex-start;
  padding: 4px;
  border: 0;
  background: transparent;
  pointer-events: none;
}
.cut-faces__tile--selected { z-index: 1; }
.cut-faces__tile:not(:disabled) {
  background: color-mix(in srgb, var(--v2-accent) 10%, transparent);
  pointer-events: auto;
  cursor: pointer;
}
.cut-faces__tile:not(:disabled):hover {
  background: color-mix(in srgb, var(--v2-accent) 22%, transparent);
}
.cut-faces__tile span {
  margin-left: 16px;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgb(0 0 0 / .68);
  color: #fff;
  font: 600 11px/1 system-ui, sans-serif;
}
</style>
