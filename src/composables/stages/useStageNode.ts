import { watch } from 'vue'


import { useChainCallback } from '@/composables/functional/useChainCallback'
import { isFourViewNode } from '@/composables/stages/fourView'
import {
  applyModelImageInputProfile,
  fetchModelImageInputProfileCached,
} from '@/composables/stages/modelImageInputs'
import { setWidget } from '@/composables/stages/spawnFollowUp'
import {
  useStageStore,
  computePickedImageUrl,
  computePickedFromBatch,
  imagePoolCount,
  nextPickerPool,
  toImagePoolJson,
  isPoolPickerKind,
  type StageKind,
  type StageVariant,
  type ImagePickContext,
} from '@/stores/stageStore'
import { useAssetStore } from '@/stores/assetStore'
import {
  validateNode as validateWorkflowInputs,
  applySlotWarnings,
  loadWorkflowInfo,
  type SlotWarningMap,
} from '@/composables/stages/useWorkflowValidator'
import {
  prepareWorkflow,
  subscribePrepState,
} from '@/composables/stages/useWorkflowPrep'
import { getStageMeta } from '@/composables/stages/stageMeta'
import {
  IMAGES_SPLIT_CLASS,
  syncImagesSplitStage,
} from '@/composables/stages/imagesSplit'
import { addWorkflowUploadButton } from '@/composables/stages/workflowUpload'
import { releaseStageUid, stageOutputUid } from '@/composables/stages/stageIdentity'
import { createStageNodeActions } from '@/composables/stages/stageNodeActions'
import { bindOutputRestore } from '@/composables/stages/stageRestore'
import { createStageRun } from '@/composables/stages/stageRun'
import { bindStageWidgets } from '@/composables/stages/stageWidgetSync'
import { postPickedIndex } from '@/composables/stages/stageApi'
import { pickModelPoolIndex } from '@/composables/stages/modelPool'
import { syncMediaTable } from '@/composables/stages/mediaOrderSync'
import {
  clearBoundOptionEnumsCache,
  syncBoundOptionEnums,
  type ApplyDefaultsMode,
} from '@/composables/stages/boundOptionEnums'
import { t } from '@/i18n'
import { useSelectionStore } from '@/stores/selectionStore'
import { app } from '@/lib/comfyApp'
import { onNodeConfigure } from '@/utils/widget'
import { migrateWorkflowLabel } from '@/composables/stages/workflowLabelAliases'

export interface UseStageNodeResult {
  state: ReturnType<ReturnType<typeof useStageStore>['registerStage']>
  onRunRequest: () => Promise<void>
  onCancelRequest: () => Promise<void>
  onDisconnect: (slotName: string) => void
  onAction: (actionId: string, context?: ImagePickContext) => void
  registerPreRun: (fn: () => unknown) => () => void
}

export function useStageNode(
  node: any,
  kind: StageKind,
  variant: StageVariant = 'generator',
): UseStageNodeResult {
  const store = useStageStore()
  const state = store.registerStage(node, kind, variant)

  const applyPickedIndex = (idx: number) => {
    // These outputs have fixed directions; selecting a batch item cannot remap front.
    if (isFourViewNode(node)) return
    if (kind === 'model') {
      pickModelPoolIndex(node, state, store, idx)
      return
    }
    state.pickedIndex = idx
    if (kind === 'image-batch') {
      const picked = computePickedFromBatch(toImagePoolJson(state.output), idx)
      store.setOutputSlot(state, 1, picked)
      if (state.outputId != null && state.outputId > 0) {
        void postPickedIndex(state.outputId, idx, stageOutputUid(node))
      }
    }
  }

  bindStageWidgets({ node, state, store, kind, variant, applyPickedIndex })

  const refresh = () => {
    store.refreshStageInputs(node, state, app as any)
    if (String(node.comfyClass) === IMAGES_SPLIT_CLASS) {
      const raw = state.inputs.find(i => i.slot === 'images')?.content ?? null
      syncImagesSplitStage(node, raw, urls => store.setOutputSlots(state, urls))
    }
  }

  const reValidate = () => {
    const assetStore = useAssetStore()
    assetStore.hydrate()
      .then(() => validateWorkflowInputs(node, kind, {
        assetExists: (id: number) => !!assetStore.byId(id),
      }))
      .then((map: SlotWarningMap) => {
        node._comfytvSlotWarnings = map
        applySlotWarnings(node)
        ;(app as any)?.graph?.setDirtyCanvas?.(true, true)
      })
  }

  const stopPromptWatch = watch(
    () => !!state.mainPrompt?.trim(),
    () => { if (variant === 'generator') queueMicrotask(reValidate) },
  )
  let _prepUnsub: (() => void) | null = null
  const meta = getStageMeta(node.comfyClass)
  const workflowKind = meta?.workflow_kind || null
  if (workflowKind) migrateWorkflowLabel(node, workflowKind)

  function syncMaskInput(): void {
    if (workflowKind !== 'image') return
    const input = node.inputs?.find((item: any) => item.name === 'mask')
    if (!input) return
    const wfWidget = node.widgets?.find((w: any) => w.name === 'workflow')
    const label = wfWidget ? String(wfWidget.value ?? '') : ''
    if (!label) {
      input.hidden = input.link == null
      node.setDirtyCanvas?.(true, true)
      return
    }
    void loadWorkflowInfo().then(info => {
      const entry = info[workflowKind]?.[label]
      if (!entry) {
        input.hidden = input.link == null
        node.setDirtyCanvas?.(true, true)
        return
      }
      const usesMask = Boolean(entry.uses_mask)
      if (!usesMask && input.link != null) {
        const inputIndex = node.inputs.indexOf(input)
        node.disconnectInput?.(inputIndex)
      }
      const hidden = usesMask ? false : true
      if (input.hidden !== hidden) {
        input.hidden = hidden
        node.setDirtyCanvas?.(true, true)
      }
    })
  }

  function syncModelImageInputs(): void {
    if (workflowKind !== 'model' && workflowKind !== 'model-refine' && workflowKind !== 'model-texture') return
    const wfWidget = node.widgets?.find((w: any) => w.name === 'workflow')
    const label = wfWidget ? String(wfWidget.value ?? '') : ''
    applyModelImageInputProfile(node, null, t)
    if (!label) return
    void fetchModelImageInputProfileCached(workflowKind, label)
      .then((profile) => {
        const current = node.widgets?.find((w: any) => w.name === 'workflow')
        if (String(current?.value ?? '') !== label) return
        applyModelImageInputProfile(node, profile, t)
      })
      .catch(() => { /* keep generic labels when workflow config is unavailable */ })
  }

  let _applyDefaults: ApplyDefaultsMode = node.__comfytvConfigured || node.__comfytvFromSave
    ? false
    : 'all'

  function syncOptionEnums(): void {
    if (!workflowKind) return
    const wfWidget = node.widgets?.find((w: any) => w.name === 'workflow')
    const label = wfWidget ? String(wfWidget.value ?? '') : ''
    const mode = _applyDefaults
    _applyDefaults = 'empty'
    void syncBoundOptionEnums(node, workflowKind, label, { applyDefaults: mode })
  }

  function triggerPrepForCurrentWorkflow(): void {
    if (!workflowKind) return
    const wfWidget = node.widgets?.find((w: any) => w.name === 'workflow')
    const label = wfWidget ? String(wfWidget.value ?? '') : ''
    if (!label) return
    _prepUnsub?.()
    _prepUnsub = subscribePrepState(workflowKind, label, (ps) => {
      state.preparingWorkflow = ps.busy
      if (!ps.busy) queueMicrotask(syncOptionEnums)
    })
    void prepareWorkflow(workflowKind, label)
      .then(() => { queueMicrotask(syncOptionEnums) })
      .catch(() => { /* error already on state */ })
  }

  const _selectionStore = useSelectionStore()
  const stopBindingsWatch = watch(
    () => _selectionStore.bindingsVersion,
    () => {
      if (workflowKind) {
        const wfWidget = node.widgets?.find((w: any) => w.name === 'workflow')
        const label = wfWidget ? String(wfWidget.value ?? '') : ''
        if (label) clearBoundOptionEnumsCache(workflowKind, label)
      }
      if (variant === 'generator') {
        queueMicrotask(syncMaskInput)
        queueMicrotask(syncModelImageInputs)
        queueMicrotask(reValidate)
        queueMicrotask(syncOptionEnums)
      }
    },
  )

  if (variant === 'generator') {
    const wfWidget = node.widgets?.find((w: any) => w.name === 'workflow')
    if (wfWidget) {
      const selectionStore = useSelectionStore()
      wfWidget.callback = useChainCallback(wfWidget.callback, () => {
        _applyDefaults = 'all'
        queueMicrotask(syncMaskInput)
        queueMicrotask(syncModelImageInputs)
        queueMicrotask(reValidate)
        queueMicrotask(triggerPrepForCurrentWorkflow)
        queueMicrotask(() => selectionStore.refreshFromCanvas())
        queueMicrotask(() => selectionStore.bumpBindings())
      })
      if (workflowKind) addWorkflowUploadButton(node, wfWidget, workflowKind)
    }
    queueMicrotask(triggerPrepForCurrentWorkflow)
  }

  store.setRefresher(node, refresh)
  const syncMedia = () => { syncMediaTable(node) }
  onNodeConfigure(node, () => {
    _applyDefaults = false
    if (workflowKind) migrateWorkflowLabel(node, workflowKind)
    queueMicrotask(syncMedia)
    if (variant === 'generator') {
      queueMicrotask(syncMaskInput)
      queueMicrotask(syncModelImageInputs)
    }
  })
  node.onConnectionsChange = useChainCallback(node.onConnectionsChange, () => {
    queueMicrotask(syncMedia)
    queueMicrotask(refresh)
    if (variant === 'generator') {
      queueMicrotask(syncMaskInput)
      queueMicrotask(syncModelImageInputs)
    }
    queueMicrotask(() => store.notifyConsumers(state))
    if (variant === 'generator') queueMicrotask(reValidate)
  })
  node.onConnectInput = useChainCallback(node.onConnectInput, () => {
    queueMicrotask(syncMedia)
    queueMicrotask(refresh)
    if (variant === 'generator') {
      queueMicrotask(syncMaskInput)
      queueMicrotask(syncModelImageInputs)
    }
  })

  queueMicrotask(syncMedia)
  queueMicrotask(refresh)
  if (variant === 'generator') {
    queueMicrotask(syncMaskInput)
    queueMicrotask(syncModelImageInputs)
  }
  if (variant === 'generator') queueMicrotask(reValidate)

  const stopTickWatch = watch(
    () => store.stateTick,
    () => { refresh() },
  )

  let lastMergedBatch = ''
  let pickerHydrated = false
  const stopPickerWatch = isPoolPickerKind(kind)
    ? watch(
        () => {
          const inp = state.inputs.find(i => i.slot === 'batch')
          return [inp?.source ?? '', inp?.content ?? '', state.pickedIndex ?? 0] as const
        },
        () => {
          const inp = state.inputs.find(i => i.slot === 'batch')

          if (inp && inp.source === 'upstream' && inp.content && inp.content !== lastMergedBatch) {
            const restoring = !pickerHydrated
            pickerHydrated = true
            lastMergedBatch = inp.content
            const appendW = node.widgets?.find((w: any) => w.name === 'append_results')
            const append = !appendW || appendW.value !== false
            const before = imagePoolCount(state.pool)
            const merged = nextPickerPool(state.pool, toImagePoolJson(inp.content), append)
            store.setPickerPool(node, state, merged)
            const added = imagePoolCount(merged) - before

            if (!restoring && (!append || added > 0)) {
              state.pickedIndex = 1
              setWidget(node, 'selected_index', 1)
            }
          }
          const after: string | null = state.pool
            ? computePickedImageUrl(state)
            : (inp && inp.source === 'empty' ? null : computePickedImageUrl(state))
          if (after !== state.output) {
            store.setOutputSlot(state, 0, after)
          }
        },
        { immediate: true },
      )
    : null

  const run = createStageRun({ node, state, store, kind, variant, refresh })
  const { onAction, onDisconnect } = createStageNodeActions({ node, state, store, kind, applyPickedIndex })
  const stopRestore = bindOutputRestore({ node, state, store, kind, variant })

  node.onRemoved = useChainCallback(node.onRemoved, () => {
    stopTickWatch()
    stopPickerWatch?.()
    stopRestore()
    stopBindingsWatch()
    stopPromptWatch()
    run.dispose()
    _prepUnsub?.()
    releaseStageUid(node)
    store.unregisterStage(node)
  })

  return {
    state,
    onRunRequest: run.onRunRequest,
    onCancelRequest: run.onCancelRequest,
    onDisconnect,
    onAction,
    registerPreRun: run.registerPreRun,
  }
}
