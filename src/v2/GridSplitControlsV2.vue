<template>
  <div class="v2-ed__chips">
    <button v-for="[r, c] in GRID_SPLIT_PRESETS" :key="`${r}x${c}`" type="button" class="v2-ed__chip"
      :data-on="presetActive && rows === r && cols === c ? '1' : ''" @click="$emit('grid', r, c)"
    >{{ r }}×{{ c }}</button>
  </div>
  <div class="v2-ed__chips">
    <div v-for="ctl in controls" :key="ctl.label" class="v2-ed__step">
      <span class="v2-ed__label">{{ ctl.label }}</span>
      <span class="v2-ed__stepval">{{ ctl.value }}</span>
      <button type="button" class="v2-ed__stepbtn" @click="ctl.change(-1)">−</button>
      <button type="button" class="v2-ed__stepbtn" @click="ctl.change(1)">+</button>
    </div>
  </div>
  <div v-if="border !== undefined" class="v2-ed__chips">
    <button type="button" class="v2-ed__chip" :data-on="outerBorder ? '1' : ''"
      @click="$emit('outerBorder', !outerBorder)"
    >{{ $t('gridSplit.outerBorder') }}</button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { GRID_SPLIT_PRESETS } from '@/composables/stages/useGridSplit'

const props = withDefaults(defineProps<{
  rows: number
  cols: number
  border?: number
  outerBorder?: boolean
  presetActive?: boolean
}>(), { presetActive: true })
const emit = defineEmits<{
  grid: [rows: number, cols: number]
  border: [value: number]
  outerBorder: [value: boolean]
}>()
const { t } = useI18n()
const controls = computed(() => {
  const items = [
    { label: t('gridSplit.rows'), value: props.rows, change: (step: number) => emit('grid', props.rows + step, props.cols) },
    { label: t('gridSplit.cols'), value: props.cols, change: (step: number) => emit('grid', props.rows, props.cols + step) },
  ]
  if (props.border !== undefined) {
    const border = props.border
    items.push({ label: t('gridSplit.border'), value: border, change: step => emit('border', border + step * 2) })
  }
  return items
})
</script>
