import { createApp } from 'vue'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'

import ComfyTVSidebar from '@/components/sidebar/ComfyTVSidebar.vue'
import { installAgentPanel } from '@/agent/mount'
import { installBottomBar } from '@/bottomBar/mount'
import { refreshAgentStatus } from '@/agent/status'
import StageCard from '@/components/stages/StageCard.vue'
import {
  RICH_STAGE_CARDS,
  FLEX_FILL_STAGES,
  RICH_STAGE_MIN_HEIGHTS,
  RICH_STAGE_MIN_WIDTHS,
  STAGE_CARD_PROPS,
} from '@/composables/stages/stageRegistry'
import ProjectCard from '@/components/stages/ProjectCard.vue'
import ComfyTVMountHost from '@/components/ComfyTVMountHost.vue'
import { registerMount, unregisterMount } from '@/composables/stages/widgetMounts'
import { useStageNode } from '@/composables/stages/useStageNode'
import { bindWorkflowPath, getStageUid, stageOutputUid } from '@/composables/stages/stageIdentity'
import { mergeModelOutputIntoPool } from '@/composables/stages/modelPool'
import { useChainCallback } from '@/composables/functional/useChainCallback'
import {
  loadStageMeta,
  getStageMeta,
  isStageKind,
} from '@/composables/stages/stageMeta'
import { useStageStore, type StageKind, type StageVariant } from '@/stores/stageStore'
import { useProjectStore } from '@/stores/projectStore'
import { useEntryStore } from '@/stores/entryStore'
import { useDialogStore } from '@/stores/dialogStore'
import EntryManagerPanel from '@/components/dialog/EntryManagerPanel.vue'
import { useExecutionStore } from '@/stores/executionStore'
import { useSelectionStore } from '@/stores/selectionStore'
import { installAssetCanvasDrop } from '@/composables/sidebar/assetCanvasDrop'
import { i18n } from '@/i18n'

import './tailwind.css'
import './style.css'

import { app, type ComfyNode } from '@/lib/comfyApp'
import type { ComfyExtension, ComfyNodeDef } from '@comfyorg/comfyui-frontend-types'
import { applyHiddenWidgetFlags, getWidget } from '@/utils/widget'
import { checkThemeTokens } from '@/utils/devTokenCheck'
import { attachComfyOrgAuth } from '@/utils/comfyOrgAuth'
import { installUxpAuthPersistence } from '@/utils/uxpAuthPersistence'
import { installAutoBridge } from '@/composables/stages/autoBridge'
import { installGlobalRunBridge } from '@/utils/globalRunBridge'
import { installCanvasMirror } from '@/composables/stages/useCanvasMirror'
import { installCollabPresence } from '@/collab/useCollabPresence'
import { collabTopbarBadge } from '@/collab/topbarBadge'
import { usePresenceStore } from '@/collab/presenceStore'
import { execTopbarBadge, installExecBadge } from '@/composables/execBadge'
import { installMcpCommandBus } from '@/composables/stages/useMcpCommandBus'
import { installPhotoshopBridge } from '@/composables/stages/photoshopBridge'
import { installClipboardImagePaste } from '@/composables/stages/clipboardImagePaste'
import { installClipboardImageCopy } from '@/composables/stages/clipboardImageCopy'
import { installAppModeHint } from '@/composables/appModeHint'
import { installPluginUpdateCheck } from '@/composables/pluginUpdateCheck'
import { installWorkflowAutoSave } from '@/composables/workflowAutoSave'
import { guardGhostPlacement } from '@/composables/ghostPlacementInert'
import { installWorkflowRegistrySync } from '@/composables/stages/workflowRegistrySync'
import { migrateWorkflowLabel } from '@/composables/stages/workflowLabelAliases'
import {
  migrateVideoStageConfigureInfo,
  normalizeVideoStageWidgets,
} from '@/composables/stages/videoStageMigration'
import '@/v2/imageBatchShell'
import '@/v2/layerSeparationShell'
import '@/v2/poolPickersV2'
import '@/v2/cropV2'
import '@/v2/transformV2'
import '@/v2/videoFxChainConfigs'
import '@/v2/videoFxToolConfigs'
import '@/v2/audioFxV2'
import '@/v2/richV2'
import '@/v2/scene3dV2'
import '@/v2/relightV2'
import '@/v2/loadersV2'
import '@/v2/generatorV2'
import '@/v2/customStageV2'
import { V2_SHELLS } from '@/v2/registry'
import { installDeleteKeyFix } from '@/v2/deleteKeyFix'
import { hydrateV2Flag, isV2Enabled } from '@/v2/flagV2'
import { installCameraMotionLod } from '@/composables/widgets/cameraMotionLod'
import { migrateModelStageConfigureInfo, normalizeModelStageWidgets } from '@/composables/stages/modelStageMigration'
import { installV2Lod } from '@/v2/lodV2'

;(window as any).__comfytv_host_pinia = getActivePinia()

const pinia = createPinia()
setActivePinia(pinia)

loadStageMeta()

const v2Ready = hydrateV2Flag()

installCameraMotionLod()
installV2Lod()

useExecutionStore().bindToApi(app.api)

let mountKeySeq = 0

;(function mountHost() {
  const host = document.createElement('div')
  host.className = 'comfytv-status-host'
  document.body.appendChild(host)
  const hostApp = createApp(ComfyTVMountHost)
  hostApp.use(pinia)
  hostApp.use(i18n)
  hostApp.mount(host)
  guardGhostPlacement(app, host)
})()

const GENERIC_STAGE_MIN_HEIGHT = 380
const SEEDED_HEIGHT_STAGES = new Set(['ComfyTV.LayerEditorStage'])
const TEXT_PREVIEW_WIDGET_NAME = '$$node-text-preview'
const TEXT_PREVIEW_MAX_HEIGHT = 120

function capTextPreviewWidget(w: any) {
  if (w?.name !== TEXT_PREVIEW_WIDGET_NAME) return
  if (w.options && !w.options.getMaxHeight) {
    w.options.getMaxHeight = () => TEXT_PREVIEW_MAX_HEIGHT
  }
}

function installTextPreviewCap(node: ComfyNode) {
  node.widgets?.forEach(capTextPreviewWidget)
  const anyNode = node as any
  const orig = anyNode.addCustomWidget?.bind(node)
  if (!orig) return
  anyNode.addCustomWidget = (w: any) => {
    const added = orig(w)
    capTextPreviewWidget(added ?? w)
    return added
  }
}

function mountStage(node: ComfyNode, kind: StageKind, variant: StageVariant = 'generator') {
  const container = document.createElement('div')
  container.className = 'comfytv-root'
  const richMinHeight = RICH_STAGE_MIN_HEIGHTS[node.comfyClass]
  const floor = richMinHeight ?? 80
  const lgMinHeight = richMinHeight ?? GENERIC_STAGE_MIN_HEIGHT
  Object.assign(container.style, {
    width: '100%', height: '100%',
    minHeight: `${floor}px`,
    overflow: 'auto',
    background: 'var(--comfy-input-bg, #1e1e1e)',
    color: 'var(--input-text, #e0e0e0)',
    fontSize: '12px',
  })
  if (FLEX_FILL_STAGES.has(node.comfyClass)) {
    Object.assign(container.style, {
      display: 'flex', flexDirection: 'column', alignItems: 'stretch',
      minHeight: '0', overflow: 'hidden',
    })
  }
  if (SEEDED_HEIGHT_STAGES.has(node.comfyClass)) {
    Object.assign(container.style, {
      flex: 'none', height: `${floor}px`, resize: 'vertical', overflow: 'hidden',
    })
  }

  node.addDOMWidget('comfytv_stage', 'stage', container, {
    getMinHeight: () => lgMinHeight,
    hideOnZoom: false,
    serialize: false,
  })

  installTextPreviewCap(node)

  const { state, onRunRequest, onCancelRequest, onDisconnect, onAction, registerPreRun } = useStageNode(node, kind, variant)
  ;(node as any).__comfytvStageApi = { state, onRunRequest, onCancelRequest, registerPreRun, variant }

  const Card = RICH_STAGE_CARDS[node.comfyClass] ?? StageCard
  const props: any = {
    state, node, onRunRequest, onCancelRequest, onDisconnect, onAction,
    ...STAGE_CARD_PROPS[node.comfyClass],
  }

  const mountKey = `stage-${mountKeySeq++}`
  registerMount(mountKey, container, Card, props)

  node.onRemoved = useChainCallback(node.onRemoved, () => {
    delete (node as any).__comfytvStageApi
    unregisterMount(mountKey)
  })
}

function mountProjectStage(node: ComfyNode) {
  const container = document.createElement('div')
  container.className = 'comfytv-root'
  Object.assign(container.style, {
    width: '100%', height: '100%', minHeight: '120px',
    background: 'var(--comfy-input-bg, #1e1e1e)',
    color: 'var(--input-text, #e0e0e0)',
    fontSize: '12px',
  })

  node.addDOMWidget('comfytv_project', 'project', container, {
    getMinHeight: () => 140,
    hideOnZoom: false,
    serialize: false,
  })

  const mountKey = `project-${mountKeySeq++}`
  registerMount(mountKey, container, ProjectCard, {})

  const store = useProjectStore()
  const idWidget   = getWidget(node, 'project_id')
  const nameWidget = getWidget(node, 'project_name')

  if (idWidget?.value && typeof idWidget.value === 'string') {
    store.setCurrent(idWidget.value)
  }

  const stopProjectSync = (function () {
    return store.$subscribe(() => {
      if (idWidget)   idWidget.value   = store.currentProjectId
      if (nameWidget) nameWidget.value = store.current?.name ?? ''
    })
  })()

  if (idWidget) {
    idWidget.callback = useChainCallback(idWidget.callback, () => {
      if (idWidget.value) store.setCurrent(String(idWidget.value))
    })
  }

  node.onRemoved = useChainCallback(node.onRemoved, () => {
    stopProjectSync()
    unregisterMount(mountKey)
  })
}

type WorkflowConfigureContext = { graph?: object; workflow?: { path?: string } }
const configuringWorkflows = new WeakSet<object>()

const extension: ComfyExtension = {
  name: 'ComfyTV',

  topbarBadges: [execTopbarBadge, collabTopbarBadge],

  actionBarButtons: [{
    icon: 'icon-[lucide--at-sign]',
    label: 'ComfyTV',
    tooltip: i18n.global.t('menu.entriesButtonTooltip'),
    onClick: () => {
      useDialogStore().show({
        title: i18n.global.t('menu.entriesTitle'),
        component: EntryManagerPanel,
        width: '900px',
      })
    },
  }],

  commands: [
    {
      id: 'ComfyTV.openEntryManager',
      label: i18n.global.t('menu.openEntryManager'),
      function: () => {
        useDialogStore().show({
          title: i18n.global.t('menu.entriesTitle'),
          component: EntryManagerPanel,
          width: '480px',
        })
      },
    },
  ],

  setup() {
    checkThemeTokens()
    installUxpAuthPersistence()
    const selection = useSelectionStore()
    const a = app as any

    installAssetCanvasDrop(pinia)

    installGlobalRunBridge(a, {
      resolveStore: () => useStageStore(pinia),
      toast: (opts) => a.extensionManager?.toast?.add?.(opts),
      t: (key, params) => i18n.global.t(key, params ?? {}),
      attachAuth: attachComfyOrgAuth,
    })

    installAutoBridge(a)

    installCanvasMirror(a, {
      resolveApp: () => a,
      resolveProjectId: () => useProjectStore(pinia).currentProjectId,
      resolveStageState: (node) => useStageStore(pinia).getStage(node),
    })

    installMcpCommandBus(a, {
      resolveApp: () => a,
      resolveProjectId: () => useProjectStore(pinia).currentProjectId,
    })

    installPhotoshopBridge(a)
    installClipboardImagePaste(a)
    installClipboardImageCopy(a, {
      resolveStageState: node => useStageStore(pinia).getStage(node),
      resolveUrl: url => a.api.apiURL(url.replace(/^\/api/, '')),
      toast: (severity, summary, detail) => a.extensionManager?.toast?.add?.({
        severity,
        summary,
        detail: detail || '',
        life: 5000,
      }),
      successMessage: i18n.global.t('stage.action.copyImageDone'),
      failureMessage: i18n.global.t('stage.action.copyImageFailed'),
      unavailableMessage: i18n.global.t('stage.action.copyImageUnavailable'),
    })

    installCollabPresence(a, {
      resolveProjectId: () => useProjectStore(pinia).currentProjectId,
      resolveApp: () => a,
      resolveStageState: (node) => useStageStore(pinia).getStage(node),
    })

    installExecBadge()

    useEntryStore().installWebSocketSync()
    installWorkflowRegistrySync(a)
    installAppModeHint(a)

    try {
      a.api?.addEventListener?.('comfytv-toast', (event: any) => {
        const d = event?.detail ?? event ?? {}
        a.extensionManager?.toast?.add?.({
          severity: d.severity || 'warn',
          summary:  d.summary  || 'ComfyTV',
          detail:   d.detail   || '',
          life:     d.life     || 8000,
        })
      })
    } catch (e) {
      console.warn('[ComfyTV] toast listener install failed', e)
    }

    const hookSelection = () => {
      if (!a.canvas) { requestAnimationFrame(hookSelection); return }
      const prev = a.canvas.onSelectionChange
      a.canvas.onSelectionChange = function (this: any, ...args: unknown[]) {
        if (typeof prev === 'function') {
          try { prev.apply(this ?? a.canvas, args) } catch (e) {
            console.warn('[ComfyTV] prior onSelectionChange threw', e)
          }
        }
        selection.refreshFromCanvas()
      }
    }
    hookSelection()

    let sidebarApp: ReturnType<typeof createApp> | null = null
    a.extensionManager?.registerSidebarTab?.({
      id:      'comfytv-workflow-config',
      title:   'ComfyTV',
      icon:    'pi pi-sliders-h',
      iconBadge: () => {
        const count = usePresenceStore(pinia).peerCount
        return count > 0 ? String(count) : null
      },
      tooltip: i18n.global.t('menu.configSidebarTooltip'),
      type:    'custom',
      render: (container: HTMLElement) => {
        if (sidebarApp) { sidebarApp.unmount(); sidebarApp = null }
        Object.assign(container.style, {
          width: '100%', height: '100%',
          display: 'flex', flexDirection: 'column',
          overflow: 'hidden',
        })
        sidebarApp = createApp(ComfyTVSidebar)
        sidebarApp.use(pinia)
        sidebarApp.use(i18n)
        sidebarApp.mount(container)
      },
      destroy: () => {
        sidebarApp?.unmount()
        sidebarApp = null
      },
    })

    installAgentPanel(pinia)
    installBottomBar(pinia)
    installDeleteKeyFix()
    void refreshAgentStatus()
    installPluginUpdateCheck()
    installWorkflowAutoSave()
  },

  async beforeRegisterNodeDef(nodeType, nodeData: ComfyNodeDef) {
    const stages = await loadStageMeta()
    if (!stages.has(nodeData.name)) return  //
    if (nodeData.name === 'ComfyTV.ProjectStage') return
    const proto = nodeType.prototype as ComfyNode
    const configured = proto.onConfigure
    proto.onConfigure = function (this: ComfyNode, info: any) {
      const graph = this.graph?.rootGraph ?? this.graph
      if (graph && configuringWorkflows.has(graph)) (this as any).__comfytvFromSave = true
      if (nodeData.name === 'ComfyTV.Model3DStage') migrateModelStageConfigureInfo(this, info)
      const result = configured?.call(this, info)
      if (nodeData.name === 'ComfyTV.Model3DStage') normalizeModelStageWidgets(this)
      ;(this as any).__comfytvConfigured = true
      return result
    }
    proto.onExecuted = useChainCallback(
      proto.onExecuted,
      function (this: ComfyNode, msg: any) {
        const store = useStageStore()
        const state = store.getStage(this)
        if (!state) return
        const outputUid = msg?.stage_uid?.[0]
        const expectedUid = stageOutputUid(this)
        if (outputUid && outputUid !== expectedUid) return
        if (!outputUid && msg?.output_id != null && expectedUid !== getStageUid(this)) return
        store.applyExecutedPayload(state, msg)
        if (state.kind === 'model' && state.variant === 'generator') {
          mergeModelOutputIntoPool(this, state, store, state.output)
        }
      },
    )
    if (nodeData.name === 'ComfyTV.ImageMergeStage') {
      const { restoreMergeInputsFromSaved } = await import('@/composables/stages/imageMerge')
      const prevConfigure = proto.onConfigure
      proto.onConfigure = function (this: ComfyNode, info: any) {
        ;(this as any).__comfytvMergeConfigureInfo = info
        // Expand/restore AFTER the default configure so a short saved inputs[]
        // cannot wipe sockets before links are reattached.
        const ret = prevConfigure?.call(this, info)
        restoreMergeInputsFromSaved(this, info)
        return ret
      }
    }
    if (nodeData.name === 'ComfyTV.VideoStage') {
      const prevConfigure = proto.onConfigure
      proto.onConfigure = function (this: ComfyNode, info: any) {
        migrateVideoStageConfigureInfo(this, info)
        const ret = prevConfigure?.call(this, info)
        normalizeVideoStageWidgets(this)
        return ret
      }
    }
  },

  beforeConfigureGraph(_data, _missingNodes, context) {
    const load = context as unknown as WorkflowConfigureContext | undefined
    if (load?.graph) {
      configuringWorkflows.add(load.graph)
      bindWorkflowPath(load.graph, load.workflow?.path)
    }
  },

  async afterConfigureGraph(_missingNodes, context) {
    const load = context as unknown as WorkflowConfigureContext | undefined
    if (load?.graph) configuringWorkflows.delete(load.graph)
    const { restoreMergeInputsFromSaved, IMAGE_MERGE_CLASS } =
      await import('@/composables/stages/imageMerge')
    await loadStageMeta()
    const nodes = (app as any)?.graph?._nodes
    if (!Array.isArray(nodes)) return
    for (const node of nodes) {
      const workflowKind = getStageMeta(node?.comfyClass)?.workflow_kind
      if (workflowKind) migrateWorkflowLabel(node, workflowKind)
      if (String(node?.comfyClass || '') !== IMAGE_MERGE_CLASS) continue
      restoreMergeInputsFromSaved(
        node,
        (node as any).__comfytvMergeConfigureInfo ?? { inputs: node.inputs },
      )
    }
  },

  loadedGraphNode(node: ComfyNode) {
    ;(node as any).__comfytvFromSave = true
  },

  async nodeCreated(rawNode) {
    const node = rawNode as ComfyNode
    applyHiddenWidgetFlags(node)
    await loadStageMeta()
    const entry = getStageMeta(node.comfyClass)
    if (!entry) return
    if (entry.kind === 'project') {
      mountProjectStage(node)
      const [w, h] = node.size
      node.setSize([Math.max(w, 280), Math.max(h, 150)])
      return
    }

    if (!isStageKind(entry.kind)) {
      console.warn('[ComfyTV] unknown stage kind:', entry.kind, 'for', node.comfyClass)
      return
    }

    if (node.comfyClass === 'ComfyTV.TextLoaderStage') {
      const legacy = getWidget(node, 'text')
      const mainPrompt = getWidget(node, 'main_prompt')
      if (mainPrompt && !mainPrompt.value && typeof legacy?.value === 'string' && legacy.value) {
        mainPrompt.value = legacy.value
      }
    }

    // Fresh merge nodes (and any leftover fixed-schema strip) should start short.
    if (node.comfyClass === 'ComfyTV.ImageMergeStage' && !(node as any).__comfytvFromSave) {
      const { pruneMergeEmptyInputs } = await import('@/composables/stages/imageMerge')
      pruneMergeEmptyInputs(node, 1)
    }

    await v2Ready
    if (isV2Enabled()) {
      const shell = V2_SHELLS[node.comfyClass]
      if (shell) {
        const variant = (entry.variant ?? 'generator') as StageVariant
        const { state, onRunRequest, onCancelRequest, registerPreRun } =
          shell(node, entry.kind, variant)
        Object.assign(
          ((node as any).__comfytvStageApi ??= {}),
          { state, onRunRequest, onCancelRequest, registerPreRun, variant },
        )
        node.onRemoved = useChainCallback(node.onRemoved, () => {
          delete (node as any).__comfytvStageApi
        })
        return
      }
    }

    mountStage(node, entry.kind, (entry.variant ?? 'generator') as StageVariant)

    const richMin = RICH_STAGE_MIN_HEIGHTS[node.comfyClass]
    const minH = richMin ?? 140
    const minW = RICH_STAGE_MIN_WIDTHS[node.comfyClass] ?? 320
    const [w, h] = node.size
    const nextH = node.comfyClass === 'ComfyTV.PsdLayerTreeStage' && h >= 540
      ? minH
      : Math.max(h, minH)
    node.setSize([Math.max(w, minW), nextH])
  },
}

app.registerExtension(extension)
