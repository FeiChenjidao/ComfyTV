import { watch } from 'vue'

import { getStageUid, getStageUidClaimedAt, stageClassName, stageOutputUid } from '@/composables/stages/stageIdentity'
import { outputTypeForKind } from '@/composables/stages/stageOutputType'
import { readWidgetStr } from '@/utils/widget'
import { useProjectStore } from '@/stores/projectStore'
import { IMAGES_SPLIT_CLASS } from '@/composables/stages/imagesSplit'
import { isFourViewNode } from '@/composables/stages/fourView'
import {
  computePickedFromBatch,
  imagePoolCount,
  isPoolPickerKind,
  toImagePoolJson,
  type StageKind,
  type StageState,
  type StageVariant,
  useStageStore,
} from '@/stores/stageStore'

type Store = ReturnType<typeof useStageStore>

export function bindOutputRestore(opts: {
  node: any
  state: StageState
  store: Store
  kind: StageKind
  variant: StageVariant
}): () => void {
  const { node, state, store, kind, variant } = opts
  const projectStore = useProjectStore()
  const projectIdWidget = node.widgets?.find((w: any) => w.name === 'project_id')
  let restoreVersion = 0

  if (projectIdWidget) {
    projectIdWidget.value = projectStore.currentProjectId
  }

  const stopProjectWatch = watch(
    () => projectStore.currentProjectId,
    (newId) => {
      if (projectIdWidget) projectIdWidget.value = newId
      void restoreLatestOutput(newId)
    },
  )

  const stopTagWatch = watch(
    () => state.outputId,
    (oid) => {
      if (oid && oid > 0) {
        const uid = stageOutputUid(node)
        if (uid === getStageUid(node)) void projectStore.tagOutputStageUid(Number(oid), uid)
      }
    },
  )

  function applyRestoredOutput(latest: any) {
    const pj = latest.payload_json
    const restored = latest.payload_url
      ? String(latest.payload_url)
      : typeof pj === 'string'
        ? pj
        : (pj != null ? JSON.stringify(pj) : '')
    if (latest.id != null && state.outputId !== latest.id) {
      state.outputId = Number(latest.id)
    }
    state.durationMs = latest.duration_ms != null ? Number(latest.duration_ms) : null
    state.textEdited = !!latest.params_json?.edited
    if (restored && restored !== state.output) {
      store.setOutputSlot(state, 0, restored)
    }
    if (kind === 'custom' && pj && typeof pj === 'object' && (pj as any).multi) {
      store.applyCustomOutputs(state, (pj as any).multi)
      store.notifyConsumers(state)
    }
    if (kind === 'image-batch' && restored && !isFourViewNode(node)) {
      const widget = node.widgets?.find((wi: any) => wi.name === 'selected_index')
      const fromDb = Number(latest.picked_index)
      const fromWidget = Number(widget?.value)
      const idx = Number.isFinite(fromDb) && fromDb >= 1 ? Math.floor(fromDb)
                : Number.isFinite(fromWidget) && fromWidget >= 1 ? Math.floor(fromWidget)
                : 1
      state.pickedIndex = idx
      if (widget && widget.value !== idx) widget.value = idx
      const picked = computePickedFromBatch(toImagePoolJson(restored), idx)
      store.setOutputSlot(state, 1, picked ?? null)
    }
    if (String(node.comfyClass) === 'ComfyTV.ModelSmartUVStage') {
      const atlas = latest.params_json?.uv_atlas
      store.setOutputSlot(state, 1, typeof atlas === 'string' && atlas ? atlas : null)
    }
    if (kind === 'model' && restored && imagePoolCount(state.pool) === 0) {
      store.setPickerPool(node, state, toImagePoolJson(restored))
      state.pickedIndex = 1
      const idxW = node.widgets?.find((wi: any) => wi.name === 'selected_index')
      if (idxW) idxW.value = 1
    }
  }

  function outputMatchesWorkflow(latest: any): boolean {
    const ran = (latest?.params_json as { workflow?: unknown } | null)?.workflow
    if (typeof ran !== 'string' || !ran) return true
    return ran === readWidgetStr(node, 'workflow', '')
  }

  let adoptionTried = false
  async function restoreLatestOutput(projectId: string) {
    if (variant === 'loader') return
    if (String(node.comfyClass) === IMAGES_SPLIT_CLASS) return
    // Material is widget-backed (material_state). Project restore must not wipe the
    // live slot-0 JSON we publish on mount — that caused bound previews to flash
    // then fall back to the mesh's original materials.
    if (kind === 'material') return
    if (isPoolPickerKind(kind)) return
    if (!node.id || node.id < 0) return
    const uid = stageOutputUid(node)
    const version = ++restoreVersion
    const outputAtStart = state.outputId
    try {
      let latest = await projectStore.fetchLatestOutput(projectId, uid, outputTypeForKind(kind) || undefined)
      if (version !== restoreVersion) return

      // Legacy rows identified by canvas node number have no workflow owner.
      if (uid === getStageUid(node) && node.__comfytvFromSave && !adoptionTried) {
        adoptionTried = true
        const adopted = await projectStore.adoptOutputs(
          projectId, String(node.id), stageClassName(node), uid, outputTypeForKind(kind) || undefined,
          getStageUidClaimedAt(node),
        )
        if (adopted && (!latest || Number(adopted.id) > Number(latest.id))) latest = adopted
      }
      if (version !== restoreVersion || state.outputId !== outputAtStart) return
      if (latest && kind === 'custom' && !outputMatchesWorkflow(latest)) latest = null
      if (!latest) {
        state.outputId = null
        if (state.output != null) {
          store.setOutputSlot(state, 0, null)
          if (state.outputs.length > 1) state.outputs[1] = null
        }
        return
      }

      applyRestoredOutput(latest)
    } catch (e) {
      console.warn(`[ComfyTV/stage] restoreLatestOutput failed for node ${node.id}`, e)
    }
  }

  let restoreAttempts = 0
  let stopped = false
  const attemptRestore = () => {
    if (stopped) return
    if (node.id != null && node.id >= 0) {
      void restoreLatestOutput(projectStore.currentProjectId)
      return
    }
    if (++restoreAttempts < 20) {
      setTimeout(attemptRestore, 80)
    }
  }
  queueMicrotask(attemptRestore)

  return () => {
    stopped = true
    restoreVersion++
    stopProjectWatch()
    stopTagWatch()
  }
}
