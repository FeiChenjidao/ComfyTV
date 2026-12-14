import { watch } from 'vue'

import { useChainCallback } from '@/composables/functional/useChainCallback'
import { claimStageUid, workflowKeyForNode } from '@/composables/stages/stageIdentity'
import {
  isPoolPickerKind,
  type StageKind,
  type StageState,
  type StageVariant,
  useStageStore,
} from '@/stores/stageStore'

type Store = ReturnType<typeof useStageStore>

function inputFileUrl(value: string): string {
  if (!value) return ''
  const slash = value.lastIndexOf('/')
  const subfolder = slash >= 0 ? value.slice(0, slash) : ''
  const filename = slash >= 0 ? value.slice(slash + 1) : value
  const params = new URLSearchParams({ filename, type: 'input' })
  if (subfolder) params.set('subfolder', subfolder)
  return `/view?${params.toString()}`
}

export function bindStageWidgets(opts: {
  node: any
  state: StageState
  store: Store
  kind: StageKind
  variant: StageVariant
  applyPickedIndex: (idx: number) => void
}): void {
  const { node, state, store, kind, variant, applyPickedIndex } = opts

  claimStageUid(node)
  node.onConfigure = useChainCallback(node.onConfigure, () => {
    claimStageUid(node)
  })

  if (variant === 'generator') {
    const promptWidget = node.widgets?.find((w: any) => w.name === 'main_prompt')
    if (promptWidget) {
      const syncPrompt = () => {
        state.mainPrompt = String(promptWidget.value ?? '')
      }
      syncPrompt()
      promptWidget.callback = useChainCallback(promptWidget.callback, () => {
        syncPrompt()
      })
      node.onConfigure = useChainCallback(node.onConfigure, syncPrompt)
    }

    if (isPoolPickerKind(kind) || kind === 'image-batch' || kind === 'model') {
      const idxWidget = node.widgets?.find((w: any) => w.name === 'selected_index')
      if (idxWidget) {
        const syncPickedIndex = () => {
          const value = Number(idxWidget.value)
          const safe = Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1
          if (idxWidget.value !== safe) idxWidget.value = safe
          state.pickedIndex = safe
        }
        syncPickedIndex()
        idxWidget.callback = useChainCallback(idxWidget.callback, () => {
          const idx = Number(idxWidget.value) || 1
          if (idx === state.pickedIndex) return
          applyPickedIndex(idx)
        })
        node.onConfigure = useChainCallback(node.onConfigure, syncPickedIndex)
      }
    }

    if (isPoolPickerKind(kind) || kind === 'model') {
      const poolWidget = node.widgets?.find((w: any) => w.name === 'pool')
      const syncPool = () => {
        const pool = poolWidget ? String(poolWidget.value ?? '') : ''
        if (!pool) {
          state.pool = null
          return
        }
        const workflowKey = workflowKeyForNode(node)
        const owner = node.properties.comfytv_pool_workflow
        if (typeof owner === 'string' && owner && owner !== workflowKey) {
          store.clearPickerPool(node, state)
        } else {
          state.pool = pool
        }
        node.properties.comfytv_pool_workflow = workflowKey
      }
      syncPool()
      node.onConfigure = useChainCallback(node.onConfigure, syncPool)
    }
    return
  }

  if (variant !== 'loader') return

  const recipeWidget = node.widgets?.find((w: any) => w.name === 'recipe')
  if (recipeWidget) {
    const kindWidget = node.widgets?.find((w: any) => w.name === 'kind')
    const sync = () => {
      const raw = String(recipeWidget.value ?? '').trim()
      if (!raw) {
        store.setOutputSlot(state, 0, null)
        return
      }
      let params: Record<string, unknown> = {}
      try {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object') params = parsed as Record<string, unknown>
      } catch {
        params = {}
      }
      const primKind = String(kindWidget?.value ?? 'cube')
      store.setOutputSlot(state, 0, JSON.stringify({ __prim__: { kind: primKind, ...params } }))
    }
    sync()
    recipeWidget.callback = useChainCallback(recipeWidget.callback, sync)
    if (kindWidget) kindWidget.callback = useChainCallback(kindWidget.callback, sync)
  } else if (kind === 'text') {
    const textWidget = node.widgets?.find((w: any) => w.name === 'text')
    const promptWidget = node.widgets?.find((w: any) => w.name === 'main_prompt')
    const sync = () => {
      const v = String(promptWidget?.value ?? '').trim() || String(textWidget?.value ?? '')
      store.setOutputSlot(state, 0, v ? v : null)
    }
    sync()
    if (textWidget) textWidget.callback = useChainCallback(textWidget.callback, sync)
    if (promptWidget) promptWidget.callback = useChainCallback(promptWidget.callback, sync)
    watch(() => state.mainPrompt, sync)
  } else {
    const widgetName = kind === 'image' ? 'image'
                     : kind === 'video' ? 'video'
                     : kind === 'audio' ? 'audio'
                     : kind === 'model' ? 'model'
                     : null
    const uploadWidget = widgetName
      ? node.widgets?.find((w: any) => w.name === widgetName)
      : null
    if (uploadWidget) {
      const sync = () => {
        const v = String(uploadWidget.value ?? '')
        if (!v) {
          store.setOutputSlot(state, 0, null)
          return
        }
        // Built-in mesh primitives are stored as {"__prim__":{...}} JSON, not file paths.
        if (v.trim().startsWith('{') && v.includes('__prim__')) {
          store.setOutputSlot(state, 0, v)
          return
        }
        store.setOutputSlot(state, 0, inputFileUrl(v))
      }
      sync()
      uploadWidget.callback = useChainCallback(uploadWidget.callback, sync)
    }
  }
}
