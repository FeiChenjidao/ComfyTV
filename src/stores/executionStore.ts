import { defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'

import { listRemoteJobs } from '@/api'
import { t } from '@/i18n'

export interface ExecutionEvent {
  ts: number
  kind: string
  promptId?: string
  label?: string
}

export interface NodeProgress {
  value: number
  max: number
  text?: string
}

export interface NodeRunHandlers {
  getNodeId: () => string
  getStageUid?: () => string
  getOutputUid?: () => string
  onProgress?: (detail: any) => void
  onProgressText?: (detail: any) => void
  onError?: (detail: any) => void
  onInterrupted?: (detail: any) => void
  onSuccess?: (detail: any) => void
  onStatus?: (detail: any) => void
  onRemoteJob?: (detail: any) => void
  onStageRun?: (detail: any) => void

  onPreview?: (blob: Blob) => void
}

const HISTORY_LIMIT = 30

export const useExecutionStore = defineStore('comfytv-execution', () => {
  const currentNodeId = ref<string | null>(null)
  const queueRemaining = ref(0)
  const currentPromptId = ref<string | null>(null)
  const recentEvents = ref<ExecutionEvent[]>([])

  const nodeProgress = reactive(new Map<string, NodeProgress>())
  const nodeHandlers = new Set<NodeRunHandlers>()
  const stageRunEvents = new Map<string, any>()
  const remoteJobEvents = new Map<string, any>()

  const remoteJobs = reactive(new Map<string, string>())
  let remoteHydration: Promise<void> | null = null

  const isBusy = computed(() => currentNodeId.value != null || queueRemaining.value > 0)

  function pushEvent(ev: Omit<ExecutionEvent, 'ts'>) {
    recentEvents.value = [
      { ...ev, ts: Date.now() },
      ...recentEvents.value,
    ].slice(0, HISTORY_LIMIT)
  }

  function progressForNode(id: string | number): NodeProgress | undefined {
    return nodeProgress.get(String(id))
  }

  function handlersForId(id: string): NodeRunHandlers | undefined {
    for (const h of nodeHandlers) {
      if (h.getNodeId() === id) return h
    }
    return undefined
  }

  function handlersForDetail(detail: any, nodeId: string): NodeRunHandlers | undefined {
    const uid = detail?.stage_uid != null ? String(detail.stage_uid) : ''
    if (uid) {
      for (const handler of nodeHandlers) {
        const handlerUid = detail.external ? handler.getOutputUid?.() : handler.getStageUid?.()
        if (handlerUid === uid) return handler
      }
      return undefined
    }
    return handlersForId(nodeId)
  }

  function registerNodeHandlers(handlers: NodeRunHandlers): void {
    nodeHandlers.add(handlers)
    const uid = handlers.getStageUid?.()
    const latestStage = uid ? stageRunEvents.get(uid) : undefined
    const latestRemote = uid ? remoteJobEvents.get(uid) : undefined
    if (latestStage || latestRemote) queueMicrotask(() => {
      if (!nodeHandlers.has(handlers)) return
      if (latestStage) handlers.onStageRun?.(latestStage)
      if (latestRemote) handlers.onRemoteJob?.(latestRemote)
    })
  }

  function unregisterNodeHandlers(handlers: NodeRunHandlers): void {
    nodeHandlers.delete(handlers)
    const id = handlers.getNodeId()
    if (![...nodeHandlers].some(handler => handler.getNodeId() === id)) {
      nodeProgress.delete(id)
    }
  }

  function registerRemoteJob(stageKey: string, jobId: string): void {
    remoteJobs.set(String(stageKey), jobId)
  }

  function hydrateRemoteJobs(): Promise<void> {
    if (!remoteHydration) {
      remoteHydration = listRemoteJobs('running')
        .then(({ jobs }) => {
          for (const j of jobs) {
            remoteJobs.set(String(j.stage_uid || j.stage_node_id), j.id)
          }
        })
        .catch((e) => {
          console.warn('[ComfyTV/execution] remote job hydrate failed', e)
        })
    }
    return remoteHydration
  }

  async function remoteJobForNode(stageKey: string): Promise<string | undefined> {
    await hydrateRemoteJobs()
    return remoteJobs.get(String(stageKey))
  }

  function bindToApi(api: any): () => void {
    const onStatus = (e: any) => {
      const info = e?.detail?.status?.exec_info ?? e?.detail?.exec_info
      if (info && typeof info.queue_remaining === 'number') {
        queueRemaining.value = info.queue_remaining
      }
      for (const h of nodeHandlers) h.onStatus?.(e?.detail)
    }
    const onProgress = (e: any) => {
      const d = e?.detail
      if (!d) return
      const id = String(d.node)
      const h = handlersForDetail(d, id)
      if (!h) return
      const prev = nodeProgress.get(id)
      const next: NodeProgress = {
        value: Number(d.value) || 0,
        max: Math.max(1, Number(d.max) || 1),
        text: prev?.text,
      }
      nodeProgress.set(id, next)
      h.onProgress?.(d)
    }
    const onProgressText = (e: any) => {
      const d = e?.detail
      if (!d) return
      const id = String(d.nodeId ?? d.node)
      const h = handlersForDetail(d, id)
      if (!h) return
      const prev = nodeProgress.get(id) ?? { value: 0, max: 1 }
      const next: NodeProgress = { ...prev, text: String(d.text || '') }
      nodeProgress.set(id, next)
      h.onProgressText?.(d)
    }
    const onExecutionStart = (e: any) => {
      const d = e?.detail
      currentPromptId.value = d?.prompt_id ?? null
      pushEvent({ kind: 'started', promptId: d?.prompt_id })
    }
    const onExecuting = (e: any) => {
      const d = e?.detail
      const nodeId = d?.display_node ?? d?.node ?? null
      currentNodeId.value = nodeId ? String(nodeId) : null
    }
    const onExecutionSuccess = (e: any) => {
      const d = e?.detail
      currentNodeId.value = null
      pushEvent({ kind: 'finished', promptId: d?.prompt_id })
      for (const h of nodeHandlers) h.onSuccess?.(d)
    }
    const onExecutionError = (e: any) => {
      const d = e?.detail
      currentNodeId.value = null
      pushEvent({
        kind: 'error',
        promptId: d?.prompt_id,
        label: d?.exception_message || 'execution failed',
      })
      const h = d?.node_id != null ? handlersForId(String(d.node_id)) : undefined
      h?.onError?.(d)
    }
    const onExecutionInterrupted = (e: any) => {
      const d = e?.detail
      currentNodeId.value = null
      pushEvent({
        kind: 'cancelled',
        promptId: d?.prompt_id,
        label: t('error.cancelled'),
      })
      const h = d?.node_id != null ? handlersForId(String(d.node_id)) : undefined
      h?.onInterrupted?.(d)
    }
    const onExecutionCached = (e: any) => {
      const d = e?.detail
      const n = Array.isArray(d?.nodes) ? d.nodes.length : 0
      if (n > 0) pushEvent({ kind: 'cached', promptId: d?.prompt_id, label: `${n} cached` })
    }
    const onRemoteProgress = (e: any) => {
      const d = e?.detail
      if (!d) return
      const id = String(d.node)
      const h = handlersForDetail(d, id)
      if (!h) return
      const prev = nodeProgress.get(id)
      const next: NodeProgress = {
        value: Number(d.value) || 0,
        max: Math.max(1, Number(d.max) || 1),
        text: d.text != null && d.text !== '' ? String(d.text) : prev?.text,
      }
      nodeProgress.set(id, next)
      h.onProgress?.(d)
      if (d.text != null && d.text !== '') {
        h.onProgressText?.({
          node: id,
          nodeId: id,
          text: String(d.text),
          ...(d.stage_uid != null ? { stage_uid: d.stage_uid } : {}),
        })
      }
    }
    const onRemoteJob = (e: any) => {
      const d = e?.detail
      if (!d?.node_id) return
      const nodeId = String(d.node_id)
      const stageUid = d.stage_uid != null ? String(d.stage_uid) : ''
      if (stageUid) remoteJobEvents.set(stageUid, d)
      const status = String(d.status || '')
      if (status === 'done' || status === 'error' || status === 'cancelled') {
        if (stageUid) remoteJobs.delete(stageUid)
        remoteJobs.delete(nodeId)
        nodeProgress.delete(nodeId)
      }
      pushEvent({
        kind: `remote-${status}`,
        label: status === 'error' ? String(d.error || 'remote run failed') : undefined,
      })
      handlersForDetail(d, nodeId)?.onRemoteJob?.(d)
    }
    const onStageRun = (e: any) => {
      const d = e?.detail
      if (!d?.node_id) return
      const nodeId = String(d.node_id)
      const stageUid = d.stage_uid != null ? String(d.stage_uid) : ''
      if (stageUid) stageRunEvents.set(stageUid, d)
      const status = String(d.status || '')
      if (status === 'done' || status === 'error' || status === 'cancelled') {
        nodeProgress.delete(nodeId)
      }
      pushEvent({
        kind: `stage-${status}`,
        label: status === 'error' ? String(d.error || 'stage run failed') : undefined,
      })
      handlersForDetail(d, nodeId)?.onStageRun?.(d)
    }
    const onPreview = (e: any) => {
      const d = e?.detail
      if (!(d?.blob instanceof Blob)) return
      handlersForId(String(d.displayNodeId ?? d.nodeId))?.onPreview?.(d.blob)
    }

    api.addEventListener('status', onStatus)
    api.addEventListener('comfytv-stage-run', onStageRun)
    api.addEventListener('comfytv-remote-job', onRemoteJob)
    api.addEventListener('comfytv-remote-progress', onRemoteProgress)
    api.addEventListener('execution_start', onExecutionStart)
    api.addEventListener('executing', onExecuting)
    api.addEventListener('execution_success', onExecutionSuccess)
    api.addEventListener('execution_error', onExecutionError)
    api.addEventListener('execution_interrupted', onExecutionInterrupted)
    api.addEventListener('execution_cached', onExecutionCached)
    api.addEventListener('progress', onProgress)
    api.addEventListener('progress_text', onProgressText)
    api.addEventListener('b_preview_with_metadata', onPreview)

    return () => {
      api.removeEventListener('status', onStatus)
      api.removeEventListener('comfytv-stage-run', onStageRun)
      api.removeEventListener('comfytv-remote-job', onRemoteJob)
      api.removeEventListener('comfytv-remote-progress', onRemoteProgress)
      api.removeEventListener('execution_start', onExecutionStart)
      api.removeEventListener('executing', onExecuting)
      api.removeEventListener('execution_success', onExecutionSuccess)
      api.removeEventListener('execution_error', onExecutionError)
      api.removeEventListener('execution_interrupted', onExecutionInterrupted)
      api.removeEventListener('execution_cached', onExecutionCached)
      api.removeEventListener('progress', onProgress)
      api.removeEventListener('progress_text', onProgressText)
      api.removeEventListener('b_preview_with_metadata', onPreview)
    }
  }

  return {
    currentNodeId,
    queueRemaining,
    currentPromptId,
    recentEvents,
    nodeProgress,
    remoteJobs,
    isBusy,
    bindToApi,
    progressForNode,
    registerNodeHandlers,
    unregisterNodeHandlers,
    registerRemoteJob,
    hydrateRemoteJobs,
    remoteJobForNode,
  }
})
