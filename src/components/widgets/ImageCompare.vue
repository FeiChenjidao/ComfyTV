<template>
  <div
    ref="containerRef"
    class="ctv:relative ctv:w-full ctv:h-full ctv:min-h-[160px] ctv:rounded-md ctv:overflow-hidden ctv:cursor-ew-resize
           ctv:bg-black ctv:border ctv:border-border-subtle"
    @pointerdown.stop
    :class="{ 'compare-checker': transparentPreview }"
  >
    <template v-if="beforeImage || afterImage">
      <img
        v-if="baseImage"
        :src="baseImage"
        :alt="$t(afterImage ? 'imageCompare.after' : 'imageCompare.before')"
        class="ctv:absolute ctv:inset-0 ctv:size-full ctv:object-contain ctv:select-none"
        draggable="false"
        :style="transparentPreview && hasBoth ? { clipPath: `inset(0 0 0 ${sliderPosition}%)` } : undefined"
        @dragstart.prevent
      />
      <img
        v-if="overlaidImage"
        :src="overlaidImage"
        :alt="beforeLabel || $t('imageCompare.before')"
        class="ctv:absolute ctv:inset-0 ctv:size-full ctv:object-contain ctv:select-none"
        draggable="false"
        :style="hasBoth ? { clipPath: `inset(0 ${100 - sliderPosition}% 0 0)` } : undefined"
        @dragstart.prevent
      />
      <template v-if="hasBoth && comparing">
        <div
          class="ctv:absolute ctv:top-0 ctv:bottom-0 ctv:w-0.5 ctv:-ml-px ctv:z-[5] ctv:pointer-events-none
                 ctv:bg-white/85 ctv:shadow-[0_0_4px_rgb(0_0_0/0.6)]"
          :style="{ left: `${sliderPosition}%` }"
        />
        <div
          class="ctv:absolute ctv:top-1/2 ctv:size-6 ctv:-translate-x-1/2 ctv:-translate-y-1/2 ctv:rounded-full
                 ctv:border-2 ctv:border-white ctv:bg-white/30 ctv:backdrop-blur-[2px]
                 ctv:shadow-[0_1px_4px_rgb(0_0_0/0.5)] ctv:pointer-events-none ctv:z-[6]"
          :style="{ left: `${sliderPosition}%` }"
        />
        <span class="ctv:absolute ctv:top-2 ctv:left-2 ctv:z-[7] ctv:py-0.5 ctv:px-1.5 ctv:rounded-lg
                     ctv:bg-black/60 ctv:text-white/90 ctv:text-2xs ctv:tracking-wide ctv:pointer-events-none">
          {{ beforeLabel || $t('imageCompare.before') }}
        </span>
        <span class="ctv:absolute ctv:top-2 ctv:right-2 ctv:z-[7] ctv:py-0.5 ctv:px-1.5 ctv:rounded-lg
                     ctv:bg-black/60 ctv:text-white/90 ctv:text-2xs ctv:tracking-wide ctv:pointer-events-none">
          {{ $t('imageCompare.after') }}
        </span>
      </template>
    </template>

    <div
      v-else
      class="ctv:absolute ctv:inset-0 ctv:flex ctv:items-center ctv:justify-center ctv:px-4 ctv:text-center
             ctv:text-white/50 ctv:text-xs"
    >{{ $t('imageCompare.noImages') }}</div>
  </div>
</template>

<script setup lang="ts">
import { useMouseInElement } from '@vueuse/core'
import { computed, ref, watch } from 'vue'

const props = defineProps<{
  beforeImage: string | null
  afterImage: string | null
  compareOnHover?: boolean
  comparisonEnabled?: boolean
  beforeLabel?: string
  transparentPreview?: boolean
}>()

const containerRef = ref<HTMLElement | null>(null)
const lastPosition = ref(50)

const hasBoth = computed(() => Boolean(props.beforeImage && props.afterImage))
const baseImage = computed(() => props.afterImage || props.beforeImage)
const overlaidImage = computed(() => hasBoth.value ? props.beforeImage : null)

const { elementX, elementWidth, isOutside } = useMouseInElement(containerRef)
const comparing = computed(() => props.comparisonEnabled !== false && (!props.compareOnHover || !isOutside.value))
const sliderPosition = computed(() => comparing.value ? lastPosition.value : 0)
watch([elementX, elementWidth, isOutside], ([x, width, outside]) => {
  if (!outside && width > 0) {
    lastPosition.value = Math.max(0, Math.min(100, (x / width) * 100))
  }
})
</script>

<style scoped>
.compare-checker {
  background: repeating-conic-gradient(#282930 0% 25%, #202127 0% 50%) 0 0 / 20px 20px;
}
</style>
