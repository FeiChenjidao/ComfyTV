import { cancelRemoteJob, cancelStageRun, remoteRun, startStageRun } from '@/api'
import { isAutoPickerEnabled } from '@/composables/stages/autoPicker'
import { shouldApplyExternalRun } from '@/composables/stages/externalStageRun'
import { outputHasLinks, spawnConsumingNode } from '@/composables/stages/spawnFollowUp'
import { stageInstanceKey, stageOutputUid } from '@/composables/stages/stageIdentity'
import { mergeModelOutputIntoPool } from '@/composables/stages/modelPool'
import { buildRunPrompt } from '@/composables/stages/stagePromptBuild'
import { useRemotePreflight } from '@/composables/stages/useRemotePreflight'
import { cancelPrompt, promptInQueue } from '@/composables/stages/queueControl'
import { getStageMeta } from '@/composables/stages/stageMeta'
import { migrateWorkflowLabel } from '@/composables/stages/workflowLabelAliases'
import { t } from '@/i18n'
import { app } from '@/lib/comfyApp'
import { useExecutionStore } from '@/stores/executionStore'
import { useProjectStore } from '@/stores/projectStore'
import { useServerStore } from '@/stores/serverStore'
import {
  isPoolPickerKind,
  type StageKind,
  type StageState,
  type StageVariant,
  useStageStore,
} from '@/stores/stageStore'
import { extractRunError } from '@/utils/runError'
import { comfyOrgExecutionExtraData } from '@/utils/comfyOrgAuth'

type Store = ReturnType<typeof useStageStore>

export interface StageRunController {
  onRunRequest: () => Promise<void>
  onCancelRequest: () => Promise<void>
  registerPreRun: (fn: () => unknown) => () => void
  dispose: () => void
}

export function createStageRun(opts: {
  node: any
  state: StageState
  store: Store
  kind: StageKind
  variant: StageVariant
  refresh: () => void
}): StageRunController {
  const { node, state, store, kind, variant, refresh } = opts
  const executionStore = useExecutionStore()

  let watchdogTimer: ReturnType<typeof setTimeout> | null = null
  const clearWatchdog = () => {
    if (watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null }
  }

  const preRunHooks: Array<() => unknown> = []
  let preparingRun = false
  const registerPreRun = (fn: () => unknown) => {
    preRunHooks.push(fn)
    return () => {
      const i = preRunHooks.indexOf(fn)
      if (i >= 0) preRunHooks.splice(i, 1)
    }
  }

  const onRunRequest = async () => {
    if (state.running || preparingRun) return
    if (variant === 'loader') return
    const workflowKind = getStageMeta(node.comfyClass)?.workflow_kind ?? kind
    migrateWorkflowLabel(node, workflowKind)
    const wfWidget = node.widgets?.find((w: any) => w.name === 'workflow')
    const wfOptions = wfWidget?.options?.values
    if (wfWidget && Array.isArray(wfOptions) && wfOptions.length === 0) {
      const message = t('stage.noWorkflowInstalled', { kind: workflowKind })
      store.applyExecutionError(state, { message, type: 'no_workflow' })
      ;(app as any)?.extensionManager?.toast?.add?.({
        severity: 'warn', summary: message, life: 6000,
      })
      return
    }
    if (state.preparingWorkflow) {
      ;(app as any)?.extensionManager?.toast?.add?.({
        severity: 'warn',
        summary: t('stage.preparingWorkflow'),
        detail: t('stage.preparingWorkflowDetail'),
        life: 3000,
      })
      return
    }
    preparingRun = true
    try {
      for (const fn of [...preRunHooks]) await fn()
    } catch (e) {
      const error = extractRunError(e, node.id)
      store.applyExecutionError(state, error)
      ;(app as any)?.extensionManager?.toast?.add?.({ severity: 'warn', summary: error.message, life: 5000 })
      return
    } finally {
      preparingRun = false
    }
    refresh()

    const tokenWidget = node.widgets?.find((w: any) => w.name === 'force_run_token')
    if (tokenWidget) tokenWidget.value = Date.now() & 0x7fffffff

    const autoPicker = isAutoPickerEnabled()
    if (
      autoPicker
      && node.comfyClass === 'ComfyTV.ImageStage'
      && !outputHasLinks(node, 0)
      && !outputHasLinks(node, 1)
    ) {
      spawnConsumingNode(node, 'ComfyTV.ImagePickerStage', 'batch')
    }

    if (
      autoPicker
      && node.comfyClass === 'ComfyTV.ImageEditStage'
      && !outputHasLinks(node, 0)
    ) {
      spawnConsumingNode(node, 'ComfyTV.ImagePickerStage', 'batch')
    }

    if (
      autoPicker
      && node.comfyClass === 'ComfyTV.VideoStage'
      && !outputHasLinks(node, 0)
    ) {
      spawnConsumingNode(node, 'ComfyTV.VideoPickerStage', 'batch')
    }

    state.running = true
    try {
      const a = app as any
      const built = await buildRunPrompt(node, store)
      if (!built) {
        state.running = false
        return
      }
      const { pm, targetId, isBridgeIn, pid } = built

      const serverStore = useServerStore()
      const remoteServerId = serverStore.resolveSelection(
        (node as any).properties?.comfytv_server,
      )
      if (remoteServerId != null && !isBridgeIn) {
        const { ensureRemotePreflight } = useRemotePreflight()
        const cleared = await ensureRemotePreflight(
          remoteServerId,
          String(node.comfyClass || ''),
          (pm?.output?.[targetId]?.inputs ?? {}) as Record<string, unknown>,
        )
        if (!cleared) {
          state.running = false
          return
        }
        const resp = await remoteRun({
          server_id: remoteServerId,
          prompt: pm.output,
          workflow: pm.workflow,
          target_node_id: targetId,
          project_id: pid,
          stage_uid: stageInstanceKey(node),
        })
        state.runJobId = resp.job_id
        executionStore.registerRemoteJob(stageInstanceKey(node), resp.job_id)
        return
      }

      if (isBridgeIn) {
        ;(pm as any).__comfytvOwnRun = true
        const queueResp = await a.api.queuePrompt(0, pm, { partialExecutionTargets: [targetId], previewMethod: a.extensionManager?.setting?.get?.('Comfy.Execution.PreviewMethod') })
        state.runPromptId = queueResp?.prompt_id ? String(queueResp.prompt_id) : null
        return
      }

      const extraData = await comfyOrgExecutionExtraData(a.api)
      const localRun = await startStageRun({
        prompt: pm.output,
        target_node_id: targetId,
        workflow: pm.workflow,
        client_id: a.api?.clientId ? String(a.api.clientId) : undefined,
        stage_uid: stageInstanceKey(node),
        extra_data: extraData,
      })
      state.runStageRunId = localRun.job_id
    } catch (e) {
      console.error('[ComfyTV/stage] run failed', e)
      const err = extractRunError(e, node.id)
      store.applyExecutionError(state, err)
      state.runPromptId = null
      state.runJobId = null
      state.runStageRunId = null
    }
  }

  const onCancelRequest = async () => {
    if (!state.running) return
    if (state.runJobId) {
      try {
        await cancelRemoteJob(state.runJobId)
      } catch (e) {
        console.error('[ComfyTV/stage] remote cancel failed', e)
      }
      return
    }
    if (state.runStageRunId) {
      try {
        await cancelStageRun(state.runStageRunId)
      } catch (e) {
        console.error('[ComfyTV/stage] local cancel failed', e)
      }
      return
    }
    const pid = state.runPromptId
    if (!pid) {
      markDropped(t('error.cancelled'))
      return
    }
    try {
      const outcome = await cancelPrompt((app as any).api, pid)
      if (outcome !== 'interrupted' && outcome !== 'unknown') markDropped(t('error.cancelled'))
    } catch (e) {
      console.error('[ComfyTV/stage] cancel failed', e)
    }
  }

  const markDropped = (message: string) => {
    store.applyExecutionError(state, { message, type: 'Cancelled' })
    state.runPromptId = null
    clearWatchdog()
  }

  const onProgress = (d: any) => {
    if (!d) return
    if (String(d.node) !== String(node.id)) return
    const prev = state.progress
    state.progress = {
      value: Number(d.value) || 0,
      max: Math.max(1, Number(d.max) || 1),
      text: prev?.text,
    }
  }
  const onProgressText = (d: any) => {
    if (!d) return
    if (String(d.nodeId ?? d.node) !== String(node.id)) return
    const prev = state.progress ?? { value: 0, max: 1 }
    state.progress = { ...prev, text: String(d.text || '') }
  }

  const onExecError = (d: any) => {
    if (!d) return
    const rawType = d.exception_type ? String(d.exception_type) : undefined
    const rawMsg = String(d.exception_message || d.message || 'execution failed')
    const err = {
      message: rawMsg,
      type: rawType,
      traceback: Array.isArray(d.traceback) ? d.traceback.join('') : (d.traceback || undefined),
    }
    store.applyExecutionError(state, err)
    state.runPromptId = null
    clearWatchdog()
    console.warn(`[ComfyTV/stage] execution_error on node ${node.id}:`, err)
  }
  const onExecInterrupted = (d: any) => {
    if (!d) return
    store.applyExecutionError(state, {
      message: t('error.cancelled'),
      type: 'Cancelled',
    })
    state.runPromptId = null
    clearWatchdog()
    console.warn(`[ComfyTV/stage] execution_interrupted on node ${node.id}`)
  }

  const onExecSuccess = (d: any) => {
    if (!d) return
    if (!state.runPromptId || String(d.prompt_id) !== state.runPromptId) return
    state.runPromptId = null
    clearWatchdog()
    if (state.running) state.running = false
    store.setLivePreview(state, null)
  }

  const onStatus = async (d: any) => {
    const remaining = Number(d?.status?.exec_info?.queue_remaining ?? d?.exec_info?.queue_remaining)
    if (!Number.isFinite(remaining)) return
    if (!state.runPromptId || !state.running || state.runJobId) return
    if (watchdogTimer) return
    const pid = state.runPromptId
    const queued = remaining === 0 ? false : await promptInQueue((app as any).api, pid)
    if (queued !== false) return
    if (state.runPromptId !== pid || !state.running || watchdogTimer) return
    watchdogTimer = setTimeout(() => {
      watchdogTimer = null
      if (state.runPromptId !== pid || !state.running) return
      if (remaining === 0) {
        console.warn(`[ComfyTV/stage] watchdog firing on node ${node.id} — queue empty but no execution_success/error for prompt ${pid}`)
        store.applyExecutionError(state, { message: t('error.workerDied'), type: 'WorkerDied' })
        state.runPromptId = null
        return
      }
      console.warn(`[ComfyTV/stage] prompt ${pid} left the queue without running (node ${node.id})`)
      markDropped(t('error.droppedFromQueue'))
    }, 3000)
  }

  const onRemoteJob = (d: any) => {
    if (!d) return
    if (state.runJobId && d.job_id && d.job_id !== state.runJobId) return
    state.runJobId = null
    if (d.status === 'done') {
      store.applyExecutedPayload(state, d.ui || {})
      if (kind === 'model' && state.variant === 'generator') {
        mergeModelOutputIntoPool(node, state, store, state.output)
      }
    } else if (d.status === 'cancelled') {
      store.applyExecutionError(state, {
        message: t('error.cancelled'),
        type: 'Cancelled',
      })
    } else if (d.status === 'error') {
      store.applyExecutionError(state, {
        message: String(d.error || t('servers.job.failed')),
        type: 'RemoteError',
      })
    }
  }

  /**
   * A run that reached the plugin through ComfyUI's queue (the comfy CLI, a
   * script, an agent posting /prompt). The page never started it, so there is
   * no runStageRunId to match and the normal path would drop the event. Apply
   * it only while this card is idle, and skip the echo of a prompt this page
   * submitted itself (bridge runs).
   */
  const onExternalStageRun = (d: any) => {
    const currentProject = useProjectStore().currentProjectId || ''
    if (!shouldApplyExternalRun(d, {
      nodeId: node.id,
      projectId: currentProject,
      stageUid: stageOutputUid(node),
      runPromptId: state.runPromptId ?? null,
      running: state.running,
      runStageRunId: state.runStageRunId ?? null,
    })) return
    if (d.status === 'done') {
      store.applyExecutedPayload(state, d.ui || {})
      if (kind === 'model' && state.variant === 'generator') {
        mergeModelOutputIntoPool(node, state, store, state.output)
      }
    } else {
      store.applyExecutionError(state, {
        message: String(d.error || 'execution failed'),
        type: String(d.error_type || 'ExecutionError'),
        traceback: Array.isArray(d.traceback) ? d.traceback.join('') : d.traceback,
      })
    }
  }

  const onStageRun = (d: any) => {
    if (!d) return
    if (d.external) {
      onExternalStageRun(d)
      return
    }
    if (!state.runStageRunId && state.running && d.job_id) {
      state.runStageRunId = String(d.job_id)
    }
    if (!state.runStageRunId) return
    if (state.runStageRunId && d.job_id && d.job_id !== state.runStageRunId) return
    if (d.status === 'running') return
    state.runStageRunId = null
    if (d.status === 'done') {
      store.applyExecutedPayload(state, d.ui || {})
      if (kind === 'model' && state.variant === 'generator') {
        mergeModelOutputIntoPool(node, state, store, state.output)
      }
    } else if (d.status === 'cancelled') {
      store.applyExecutionError(state, {
        message: t('error.cancelled'),
        type: 'Cancelled',
      })
    } else if (d.status === 'error') {
      store.applyExecutionError(state, {
        message: String(d.error || 'execution failed'),
        type: String(d.error_type || 'ExecutionError'),
        traceback: Array.isArray(d.traceback) ? d.traceback.join('') : d.traceback,
      })
    }
  }

  const onPreview = (blob: Blob) => {
    if (!state.running || state.runJobId) return
    store.setLivePreview(state, URL.createObjectURL(blob))
  }

  const nodeRunHandlers = {
    getNodeId: () => String(node.id),
    getStageUid: () => stageInstanceKey(node),
    getOutputUid: () => stageOutputUid(node),
    onProgress,
    onProgressText,
    onError: onExecError,
    onInterrupted: onExecInterrupted,
    onSuccess: onExecSuccess,
    onStatus,
    onRemoteJob,
    onStageRun,
    onPreview,
  }
  executionStore.registerNodeHandlers(nodeRunHandlers)

  if (variant !== 'loader' && !isPoolPickerKind(kind)) {
    const attemptRemoteRestore = (tries = 0) => {
      if (node.id != null && node.id >= 0) {
        void executionStore.remoteJobForNode(stageInstanceKey(node)).then((jobId) => {
          if (jobId && !state.running) {
            state.runJobId = jobId
            state.running = true
          }
        })
      } else if (tries < 20) {
        setTimeout(() => attemptRemoteRestore(tries + 1), 80)
      }
    }
    queueMicrotask(() => attemptRemoteRestore())
  }

  const dispose = () => {
    executionStore.unregisterNodeHandlers(nodeRunHandlers)
    clearWatchdog()
    store.setLivePreview(state, null)
  }

  return { onRunRequest, onCancelRequest, registerPreRun, dispose }
}
