<template>
  <div class="image-cut v2-theme" @pointerdown.stop @pointerup.stop>
    <DialogRoot v-model:open="open">
      <div ref="nodePreview" class="image-cut__preview v2-ed__canvas" @dblclick.stop="open = true">
        <ImageCutPreview
          v-if="image && tiles.length"
          :image="image" :tiles="tiles" :columns="nodeColumns"
          :selected-index="selectedTile?.index" compact @select="select"
        />
        <span v-else class="image-cut__empty">{{ status }}</span>
      </div>
      <footer class="image-cut__footer">
        <span>{{ $t(`imageCut.mode.${mode}`) }}</span>
        <DialogTrigger as-child>
          <button class="image-cut__button" type="button">{{ $t('imageCut.edit') }}</button>
        </DialogTrigger>
      </footer>

      <DialogPortal>
        <DialogOverlay class="image-cut__overlay" />
        <DialogContent class="image-cut__dialog v2-theme" data-comfytv-modal :aria-describedby="undefined"
          @pointerdown.stop @dblclick.stop>
          <header class="image-cut__header">
            <DialogTitle>{{ $t('imageCut.title') }}</DialogTitle>
            <DialogClose as-child>
              <button class="image-cut__button" type="button" :aria-label="$t('imageCut.close')">×</button>
            </DialogClose>
          </header>
          <div class="image-cut__modes" role="group" :aria-label="$t('imageCut.modeLabel')">
            <button v-for="item in IMAGE_CUT_MODES" :key="item" class="image-cut__button" type="button"
              :aria-pressed="item === mode" @click="setMode(item)">{{ $t(`imageCut.mode.${item}`) }}</button>
          </div>
          <div class="image-cut__workspace">
            <div class="image-cut__edit-pane">
              <div class="image-cut__editor">
                <CropEditorV2 v-if="mode === 'crop'" :node="node" :state="state" :controller="crop">
                  <template #annotations="imageRect">
                    <ImageCutFaceOverlay v-bind="imageRect" :tiles="tiles" :annotating="annotating"
                      :selected-index="selectedTile?.index" @stamp="stampTile" />
                  </template>
                </CropEditorV2>
                <GridSplitEditorV2 v-else-if="mode === 'grid'" :node="node" :state="state"
                  :controller="grid" :image-url="sourceImageUrl">
                  <template #annotations="imageRect">
                    <ImageCutFaceOverlay v-bind="imageRect" :tiles="tiles" :annotating="annotating"
                      :selected-index="selectedTile?.index" @stamp="stampTile" />
                  </template>
                </GridSplitEditorV2>
                <CustomSplitEditorV2 v-else :node="node" :state="state"
                  :controller="custom" :image-url="sourceImageUrl" />
              </div>
              <div class="image-cut__faces v2-ed__panel">
                <div v-if="annotating" class="v2-ed__chips" role="group" :aria-label="$t('customSplit.annotateHint')">
                  <button v-for="face in FACE_LABELS" :key="face" type="button" class="v2-ed__chip"
                    :data-on="selectedFace === face ? '1' : ''" :aria-pressed="selectedFace === face"
                    @click="selectedFace = face">{{ face }}</button>
                </div>
                <div class="v2-ed__chips">
                  <button type="button" class="v2-ed__chip" :data-on="annotating ? '1' : ''"
                    :aria-pressed="annotating" @click="toggleAnnotating">{{ $t('customSplit.annotate') }}</button>
                  <button type="button" class="v2-ed__chip" :disabled="!tiles.length || busy || generatingModel"
                    @click="generateModel">{{ $t('customSplit.generateModel') }}</button>
                </div>
              </div>
            </div>
            <section class="image-cut__results">
              <div class="image-cut__results-header">
                <h3>{{ $t('imageCut.preview') }}</h3>
                <span aria-live="polite">{{ status }}</span>
              </div>
              <div class="image-cut__tiles">
                <ImageCutPreview v-if="image && tiles.length" :image="image" :tiles="tiles"
                  :columns="1" :selected-index="selectedTile?.index" @select="onPreviewSelect" />
              </div>
            </section>
          </div>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useElementSize, useEventListener } from '@vueuse/core'
import { DialogClose, DialogContent, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, DialogTrigger } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import { IMAGE_CUT_MODES, useImageCut } from '@/composables/stages/useImageCut'
import { FACE_LABELS } from '@/composables/stages/useCustomSplit'
import type { LGraphNode } from '@/lib/comfyApp'
import type { StageState } from '@/stores/stageStore'
import CropEditorV2 from '@/v2/CropEditorV2.vue'
import CustomSplitEditorV2 from '@/v2/CustomSplitEditorV2.vue'
import GridSplitEditorV2 from '@/v2/GridSplitEditorV2.vue'
import ImageCutFaceOverlay from '@/v2/ImageCutFaceOverlay.vue'
import ImageCutPreview from '@/v2/ImageCutPreview.vue'
import { fitImagePreviewColumns } from '@/v2/imagePreviewLayout'
import { installTransformEditorCss } from '@/v2/transformV2'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ node: LGraphNode; state: StageState }>()
const { t } = useI18n()
const open = ref(false)
const clipboardTarget = computed(() => open.value ? window : null)
useEventListener(clipboardTarget, 'keydown', (event: KeyboardEvent) => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'c') return
  event.stopImmediatePropagation()
  if (event.shiftKey) event.preventDefault()
}, { capture: true })
// ComfyUI also listens to the native copy event on the document.
useEventListener(clipboardTarget, 'copy', event => event.stopImmediatePropagation(), { capture: true })

const { crop, grid, custom, sourceImageUrl, image, mode, setMode, tiles, selectedTile,
  select, busy, failed, annotating, selectedFace, toggleAnnotating, stampTile,
  generateModel, generatingModel } = useImageCut(props.node, props.state)
const nodePreview = ref<HTMLElement | null>(null)
const { width: previewWidth, height: previewHeight } = useElementSize(nodePreview)
const nodeColumns = computed(() =>
  fitImagePreviewColumns(tiles.value.length, previewWidth.value, previewHeight.value))

function onPreviewSelect(index: number) {
  if (annotating.value) stampTile(index)
  else select(index)
}

const status = computed(() => {
  if (!sourceImageUrl.value) return t('gridSplit.connectImage')
  if (failed.value) return t('imageCut.failed')
  if (!image.value) return t('imageCrop.loading')
  if (!tiles.value.length) return t('imageCut.noTiles')
  if (busy.value) return t('imageCut.updating')
  return t('imageCut.tileCount', { n: tiles.value.length })
})

onMounted(installTransformEditorCss)
</script>

<style scoped>
.image-cut {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--v2-text-strong);
  font: 500 12px/1.4 system-ui, sans-serif;
}
.image-cut__preview {
  container-type: size;
  min-height: 100px;
  padding: 5px;
  overflow: auto;
  scrollbar-gutter: stable;
  cursor: zoom-in;
}
.image-cut__empty {
  margin: auto;
  text-align: center;
  color: var(--v2-text-muted);
}
.image-cut__footer, .image-cut__header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.image-cut__footer { padding: 2px 4px; color: var(--v2-text-muted); }
.image-cut__button {
  border: 1px solid var(--v2-chip-border);
  border-radius: 7px;
  padding: 5px 10px;
  background: var(--v2-chip-bg);
  color: var(--v2-text-strong);
  white-space: nowrap;
  cursor: pointer;
}
.image-cut__button:hover, .image-cut__button[aria-pressed='true'] {
  border-color: var(--v2-accent-border);
  background: var(--v2-accent-soft);
  color: var(--v2-accent-text);
}
.image-cut__overlay {
  position: fixed;
  z-index: 2800;
  inset: 0;
  background: rgb(0 0 0 / .55);
}
.image-cut__dialog {
  position: fixed;
  z-index: 2801;
  inset: 2.5dvh 3vw 7.5dvh;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  overflow: hidden;
  border: 1px solid var(--v2-chip-border);
  border-radius: 14px;
  background: var(--v2-card-bg);
  color: var(--v2-text-strong);
  box-shadow: 0 18px 70px rgb(0 0 0 / .45);
  font: 500 13px/1.4 system-ui, sans-serif;
}
.image-cut__header h2 { margin: 0; font-size: 18px; }
.image-cut__modes { display: flex; gap: 6px; flex-wrap: wrap; }
.image-cut__workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(82px, 15vw, 106px);
  gap: 12px;
  flex: 1;
  min-height: 0;
}
.image-cut__edit-pane { display: flex; flex-direction: column; gap: 8px; min-width: 0; min-height: 0; }
.image-cut__editor { display: flex; flex: 1; min-width: 0; min-height: 0; overflow: auto; }
.image-cut__faces { padding: 8px; }
.image-cut__editor > * { min-height: 480px; min-width: 0; }
.image-cut__results {
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--v2-slab-bg);
  border: 1px solid var(--v2-slab-border);
  border-radius: 12px;
}
.image-cut__results-header { display: grid; gap: 3px; padding: 8px; text-align: center; }
.image-cut__results-header h3 { margin: 0; font-size: 13px; }
.image-cut__results-header span { color: var(--v2-text-muted); font-size: 11px; }
.image-cut__tiles {
  --cut-preview-width: min(76px, 100%);
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 6px 6px;
}
@media (max-width: 600px) {
  .image-cut__dialog { padding: 8px; }
  .image-cut__workspace { gap: 6px; }
}
</style>
