<template>
  <div class="v2-uv-preview ctv-hover-host">
    <MediaPreviewV2 v-if="!showAtlas" kind="model" :url="modelUrl" :node="node" :hint="hint" />
    <div v-else class="v2-uv-preview__atlas">
      <img :src="atlasUrl" :alt="t('smartUV.atlas')" draggable="false" />
      <div class="v2-uv-preview__actions" @pointerdown.stop>
        <ViewFullButton :url="atlasUrl" :label="t('smartUV.atlas')" />
        <a :href="atlasUrl" download="uv-atlas.png" :title="t('smartUV.downloadAtlas')" :aria-label="t('smartUV.downloadAtlas')"
          @click.stop>
          <i class="pi pi-download" />
        </a>
      </div>
    </div>
    <div v-if="modelUrl || atlasUrl" class="v2-uv-preview__tabs" role="group" :aria-label="t('smartUV.preview')"
      @pointerdown.stop>
      <button type="button" :aria-pressed="!showAtlas" @click.stop="view = 'model'">{{ t('smartUV.model') }}</button>
      <button type="button" :aria-pressed="showAtlas" :disabled="!atlasUrl"
        @click.stop="view = 'atlas'">{{ t('smartUV.atlas') }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import ViewFullButton from '@/components/ViewFullButton.vue'
import { app, type LGraphNode } from '@/lib/comfyApp'
import type { StageState } from '@/stores/stageStore'
import MediaPreviewV2 from '@/v2/MediaPreviewV2.vue'

const props = defineProps<{ node: LGraphNode; state: StageState; hint: string }>()
const { t } = useI18n()
const view = ref<'model' | 'atlas'>('model')
const modelUrl = computed(() => props.state.output ||
  props.state.inputs.find(input => input.slot === 'model' && input.source === 'upstream')?.content)
const atlasUrl = computed(() => {
  const url = props.state.outputs[1]
  if (!url) return ''
  const api = (app as { api?: { fileURL?: (path: string) => string } }).api
  return api?.fileURL?.(url) ?? url
})
const showAtlas = computed(() => view.value === 'atlas' && !!atlasUrl.value)
</script>

<style scoped>
.v2-uv-preview {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: 12px;
}
.v2-uv-preview__tabs {
  position: absolute;
  top: 8px;
  left: 8px;
  display: flex;
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--v2-chip-border);
  border-radius: 9px;
  background: var(--v2-card-bg);
}
.v2-uv-preview__tabs button {
  border: 0;
  border-radius: 6px;
  padding: 5px 9px;
  background: transparent;
  color: var(--v2-text-muted);
  font: 500 11px/1.2 system-ui, sans-serif;
  cursor: pointer;
}
.v2-uv-preview__tabs button[aria-pressed='true'] {
  background: var(--v2-accent-soft);
  color: var(--v2-accent-text);
}
.v2-uv-preview__tabs button:disabled { opacity: .4; cursor: default; }
.v2-uv-preview__atlas {
  position: absolute;
  inset: 0;
  background: var(--v2-checker);
  background-size: 18px 18px;
}
.v2-uv-preview__atlas img { width: 100%; height: 100%; object-fit: contain; }
.v2-uv-preview__actions { position: absolute; top: 8px; right: 8px; display: flex; gap: 5px; }
.v2-uv-preview__actions :deep([role='button']),
.v2-uv-preview__actions a {
  position: static;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 24px;
  height: 24px;
  border: 1px solid var(--v2-chip-border);
  border-radius: 6px;
  background: var(--v2-card-bg);
  color: var(--v2-text-strong);
  font-size: 11px;
  text-decoration: none;
}
</style>
