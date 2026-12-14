<template>
  <div class="ctv:mt-2 ctv:rounded-md ctv:border ctv:border-white/10 ctv:bg-white/[0.03] ctv:p-2">
    <div class="ctv:flex ctv:flex-wrap ctv:gap-2" role="group" :aria-label="$t('modelPreview.lightingTitle')">
      <div v-for="(light, index) in lights" :key="index" class="ctv:group ctv:relative">
        <button
          type="button"
          :class="[chipClass, index === selectedIndex
            ? 'ctv:border-[#b8ef45]/60 ctv:bg-[#b8ef45]/15 ctv:text-white'
            : 'ctv:border-white/15 ctv:bg-transparent ctv:text-white/70 ctv:hover:bg-white/10']"
          :aria-label="$t('modelPreview.selectLight', { index: index + 1 })"
          :aria-pressed="index === selectedIndex"
          @click="selectedIndex = index"
        >
          <span class="ctv:size-1.5 ctv:rounded-full" :style="{ backgroundColor: light.color }" aria-hidden="true" />
          {{ index + 1 }}
        </button>
        <button
          type="button"
          class="ctv:absolute ctv:-top-1 ctv:-right-1 ctv:flex ctv:size-4 ctv:cursor-pointer ctv:items-center
                 ctv:justify-center ctv:rounded-full ctv:border ctv:border-white/25 ctv:bg-[#26282c] ctv:text-white/75
                 ctv:hover:bg-[#613034] ctv:hover:text-white"
          :class="index !== selectedIndex && [
            'ctv:pointer-events-none ctv:opacity-0',
            'ctv:group-hover:pointer-events-auto ctv:group-hover:opacity-100',
            'ctv:group-focus-within:pointer-events-auto ctv:group-focus-within:opacity-100',
          ]"
          :title="$t('modelPreview.removeLight', { index: index + 1 })"
          :aria-label="$t('modelPreview.removeLight', { index: index + 1 })"
          @click.stop="removeLight(index)"
        ><IconX class="ctv:size-2.5" /></button>
      </div>
      <button
        type="button"
        :class="[chipClass, 'ctv:border-dashed ctv:border-white/25 ctv:bg-transparent ctv:text-white/75 ctv:hover:bg-white/10']"
        :title="$t('lightBall.addLight')"
        :aria-label="$t('lightBall.addLight')"
        @click="addLight"
      ><IconPlus class="ctv:size-3.5" /></button>
    </div>

    <template v-if="selectedLight">
      <fieldset class="ctv:mt-2 ctv:min-w-0 ctv:border-0 ctv:p-0">
        <legend class="ctv:mb-1 ctv:p-0 ctv:text-[10px] ctv:text-white/70">
          {{ $t('modelPreview.lightRotation') }}
        </legend>
        <div class="ctv:grid ctv:gap-0.5">
          <label v-for="(axis, index) in axes" :key="axis"
                 class="ctv:grid ctv:grid-cols-[1rem_minmax(0,1fr)_3rem] ctv:items-center ctv:gap-2 ctv:text-[10px]">
            <span class="ctv:text-white/65" aria-hidden="true">{{ axis }}</span>
            <input
              type="range"
              min="-180"
              max="180"
              step="1"
              :aria-label="$t('modelPreview.lightRotationAxis', { axis })"
              :aria-valuetext="`${rotationAngles[index]}°`"
              :value="rotationAngles[index]"
              class="ctv:m-0 ctv:h-6 ctv:w-full ctv:min-w-0 ctv:cursor-ew-resize ctv:accent-[#b8ef45]"
              @input="onRotationInput(index, $event)"
            />
            <span class="ctv:text-right ctv:font-mono ctv:text-white/70" aria-hidden="true">{{ rotationAngles[index] }}°</span>
          </label>
        </div>
      </fieldset>

      <label class="ctv:mt-2 ctv:block ctv:text-[10px] ctv:text-white/70">
        <span class="ctv:mb-0.5 ctv:flex ctv:justify-between">
          <span>{{ $t('lightBall.color') }}</span>
          <span aria-hidden="true" class="ctv:font-mono ctv:text-white/50">{{ selectedLight.color.toUpperCase() }}</span>
        </span>
        <input
          type="color"
          :value="selectedLight.color"
          class="ctv:block ctv:h-6 ctv:w-full ctv:cursor-pointer ctv:rounded ctv:border ctv:border-white/15 ctv:bg-transparent ctv:p-0"
          @input="updateLight({ color: ($event.target as HTMLInputElement).value })"
        />
      </label>

      <label class="ctv:mt-2 ctv:block ctv:text-[10px] ctv:text-white/70">
        <span class="ctv:mb-0.5 ctv:flex ctv:justify-between">
          <span>{{ $t('lightBall.intensity') }}</span>
          <span aria-hidden="true" class="ctv:font-mono ctv:text-white/50">{{ selectedLight.intensity.toFixed(2) }}</span>
        </span>
        <input
          type="range"
          min="0"
          :max="MAX_PREVIEW_LIGHT_INTENSITY"
          step="0.01"
          :value="selectedLight.intensity"
          class="ctv:block ctv:h-3 ctv:w-full ctv:cursor-pointer ctv:accent-[#b8ef45]"
          @input="updateLight({ intensity: ($event.target as HTMLInputElement).valueAsNumber })"
        />
      </label>
    </template>
    <p v-else class="ctv:mt-2 ctv:mb-0 ctv:text-[10px] ctv:text-white/65">{{ $t('lightBall.noLights') }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import IconPlus from '~icons/lucide/plus'
import IconX from '~icons/lucide/x'

import { MAX_PREVIEW_LIGHT_INTENSITY, type CustomPreviewLight } from '@/widgets/three/previewShading'

const props = defineProps<{ lights: CustomPreviewLight[] }>()
const emit = defineEmits<{ 'update:lights': [lights: CustomPreviewLight[]] }>()

const axes = ['X', 'Y', 'Z'] as const
const selectedIndex = ref(0)
const selectedLight = computed(() => props.lights[selectedIndex.value])
const rotationAngles = computed(() => selectedLight.value?.rotation.map((angle) => {
  // Older workflows can store angles outside the slider's full turn.
  const wrapped = angle % 360
  return Math.round(Math.abs(wrapped) <= 180 ? wrapped : wrapped - Math.sign(wrapped) * 360)
}) ?? [])
const chipClass = 'ctv:flex ctv:h-7 ctv:min-w-8 ctv:cursor-pointer ctv:items-center ctv:justify-center'
  + ' ctv:gap-1 ctv:rounded ctv:border ctv:px-1.5 ctv:font-mono ctv:text-[10px]'

function addLight(): void {
  const index = props.lights.length
  emit('update:lights', [...props.lights, { rotation: [0, (index * 60) % 360, 0], color: '#ffffff', intensity: 1 }])
  selectedIndex.value = index
}

function removeLight(index: number): void {
  const lights = props.lights.filter((_, lightIndex) => lightIndex !== index)
  const selection = selectedIndex.value - Number(index < selectedIndex.value)
  selectedIndex.value = Math.max(0, Math.min(selection, lights.length - 1))
  emit('update:lights', lights)
}

function updateLight(patch: Partial<CustomPreviewLight>): void {
  emit('update:lights', props.lights.map((light, index) =>
    index === selectedIndex.value ? { ...light, ...patch } : light))
}

function onRotationInput(axis: number, event: Event): void {
  const value = (event.target as HTMLInputElement).valueAsNumber
  if (!selectedLight.value || !Number.isFinite(value)) return
  const rotation: CustomPreviewLight['rotation'] = [...selectedLight.value.rotation]
  rotation[axis] = value
  updateLight({ rotation })
}
</script>
