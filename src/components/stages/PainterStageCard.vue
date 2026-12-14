<template>
  <div class="painter-stage">
    <div class="painter-stage__preview" @pointerdown.capture="selectNode" @dblclick.stop="openEditor"
         :title="sourceImageUrl ? $t('painter.openEditor') : undefined"
         :tabindex="sourceImageUrl ? 0 : undefined" @keydown.enter.stop.prevent="openEditor">
      <ImageCompare :before-image="markedPreview || sourceImageUrl" :after-image="outputUrl" compare-on-hover
                    :comparison-enabled="selected"
                    :before-label="markedPreview ? $t('painter.editor') : undefined" transparent-preview />
    </div>
    <p v-if="error" class="painter-stage__error" role="alert">{{ error }}</p>
    <StageCard v-if="!compact" :state="state" :node="node" hide-output :on-run-request="onRunWithMaskCommit"
               :on-cancel-request="onCancelRequest" :on-disconnect="onDisconnect" :on-action="onAction" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { app, type LGraphNode } from '@/lib/comfyApp'
import { t } from '@/i18n'
import type { StageState } from '@/stores/stageStore'
import StageCard from '@/components/stages/StageCard.vue'
import { type MediaTable, readMediaTable, subscribeMediaTable } from '@/composables/stages/mediaOrder'
import { mediaEntryUrl } from '@/composables/stages/mediaOrderSync'
import { coerceImageUrl, pickSourceImageUrl } from '@/composables/stages/stageInputs'
import { painterMaskForSource, painterSourceKey, storePainterMask, syncPainterMask } from '@/composables/widgets/painterMaskState'
import ImageCompare from '@/components/widgets/ImageCompare.vue'
import { openNativeMaskEditor, saveNativeMask, type NativeMaskSave, type PainterMode } from '@/composables/widgets/nativeMaskEditor'
import { onNodeConfigure } from '@/utils/widget'
import { observeNodeSelection } from '@/v2/observeProps'

const props = defineProps<{
  state: StageState
  onRunRequest: () => void
  onCancelRequest: () => void
  onDisconnect: (slot: string) => void
  onAction: (id: string) => void
  node: LGraphNode
  compact?: boolean
  registerPreRun?: (hook: () => unknown) => () => void
}>()

const error = ref('')
const opening = ref(false)
const previewRevision = ref(0)
const selected = ref(Boolean(props.node.selected))
const stopSelectionObserver = observeNodeSelection(props.node, () => { selected.value = Boolean(props.node.selected) })
const mode: PainterMode = props.node.comfyClass === 'ComfyTV.EraseStage' ? 'erase' : 'inpaint'
let pendingSave: Promise<void> | undefined
let disposed = false

const media = ref<MediaTable>(readMediaTable(props.node))
const unsubMedia = subscribeMediaTable(props.node, () => { media.value = readMediaTable(props.node) })

const sourceImageUrl = computed(() => {
  const first = media.value.image[0]
  if (first) return mediaEntryUrl(props.node, first)
  const wired = pickSourceImageUrl(props.state.inputs)
  if (wired) return wired
  const firstSlot = props.state.inputs.find(input => input.slot.startsWith('images.') && input.source === 'upstream')
  return coerceImageUrl(firstSlot?.content ?? null)
})
const outputUrl = computed(() => coerceImageUrl(props.state.output))
const markedPreview = computed(() => {
  void previewRevision.value
  const source = sourceImageUrl.value
  const url = source && painterMaskForSource(props.node, source)?.preview
  return url ? app.api.apiURL(url) : null
})

function refreshSavedMask() {
  const source = sourceImageUrl.value
  if (source) syncPainterMask(props.node, source)
  previewRevision.value++
}
watch(sourceImageUrl, refreshSavedMask, { immediate: true })
onNodeConfigure(props.node, refreshSavedMask)

function selectNode(event: PointerEvent) {
  if (event.button !== 0) return
  event.stopPropagation()
  ;(app as any).canvas?.selectNode?.(props.node)
}

function saveEditorMask(source: string, save: Promise<NativeMaskSave>) {
  const pending = save.then(result => {
    const current = sourceImageUrl.value
    if (disposed || !current || painterSourceKey(source) !== painterSourceKey(current)) return
    storePainterMask(props.node, source, 'mask_data', result.mask, { editor: result.editor, preview: result.preview, mode })
    previewRevision.value++
    error.value = ''
  }).catch(reason => {
    error.value = reason instanceof Error ? reason.message : t('painter.saveFailed')
  }).finally(() => {
    if (pendingSave === pending) pendingSave = undefined
  })
  pendingSave = pending
  return pending
}

async function refreshLegacyEditor(source: string) {
  await pendingSave
  const saved = painterMaskForSource(props.node, source)
  if (saved?.editor && !saved.mode) {
    await saveEditorMask(source, saveNativeMask(source, saved.editor, mode))
  }
}

async function openEditor() {
  const source = sourceImageUrl.value
  if (!source || opening.value) return
  error.value = ''
  opening.value = true
  try {
    await refreshLegacyEditor(source)
    const mask = syncPainterMask(props.node, source)
    const saved = painterMaskForSource(props.node, source)
    if (error.value) throw new Error(error.value)
    await openNativeMaskEditor(source, mask, saved?.editor, save => saveEditorMask(source, save), mode)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : t('painter.imageLoadFailed')
  } finally {
    opening.value = false
  }
}

async function commitForRun() {
  const source = sourceImageUrl.value
  if (!source) throw new Error(t('painter.sourceRequired'))
  await refreshLegacyEditor(source)
  if (error.value) throw new Error(error.value)
  if (!syncPainterMask(props.node, source)) throw new Error(t('painter.maskRequired'))
}

let unregisterPreRun: (() => void) | null = null
onMounted(() => {
  const register = props.registerPreRun ?? (props.node as any).__comfytvStageApi?.registerPreRun
  unregisterPreRun = register?.(commitForRun) ?? null
})
onUnmounted(() => {
  disposed = true
  stopSelectionObserver()
  unregisterPreRun?.()
  unsubMedia()
})

async function onRunWithMaskCommit() {
  if (!unregisterPreRun) {
    try { await commitForRun() }
    catch (error) {
      ;(app as any).extensionManager?.toast?.add?.({ severity: 'warn', summary: (error as Error).message, life: 5000 })
      return
    }
  }
  props.onRunRequest()
}
</script>

<style scoped>
.painter-stage { display: flex; flex-direction: column; }
.painter-stage, .painter-stage__preview { flex: 1; min-height: 0; width: 100%; }
.painter-stage__preview { position: relative; }
.painter-stage__error { margin: 3px 0; color: #ffb3b3; }
:global([data-comfytv-mask-only] [data-tool="rgbPaint"]),
:global([data-comfytv-mask-only] div:has(> [data-testid="paint-layer-row"])) { display: none; }
</style>
