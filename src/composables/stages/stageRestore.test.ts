import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

const project = vi.hoisted(() => ({
  currentProjectId: 'p1',
  fetchLatestOutput: vi.fn(),
  adoptOutputs: vi.fn(),
  tagOutputStageUid: vi.fn(),
}))
vi.mock('@/stores/projectStore', () => ({ useProjectStore: () => project }))
const store: any = {
  setPickerPool: (_node: any, state: any, pool: string) => { state.pool = pool },
  setOutputSlot: (state: any, slot: number, value: any) => {
    state.outputs[slot] = value
    if (slot === 0) state.output = value
  },
}

import { bindOutputRestore } from './stageRestore'
import { useStageStore } from '@/stores/stageStore'

function makeState(): any {
  return reactive({ outputId: null as number | null, output: null as string | null, outputs: [null, null] as any[], durationMs: null, pickedIndex: 1, inputs: [] })
}

function makeNode(fromSave = true) {
  return {
    id: 5,
    comfyClass: 'ComfyTV.ImageStage',
    widgets: [{ name: 'project_id', value: '' }],
    properties: { comfytv_stage_uid: 'uid-5' },
    __comfytvFromSave: fromSave,
  }
}

async function flush() {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0))
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

describe('restoreLatestOutput', () => {
  it('restores independently for Save As copies with the same canvas node ID and stage UID', async () => {
    const original = { ...makeNode(), graph: { id: 'original' } }
    const copy = { ...makeNode(), graph: { id: 'copy' } }
    const rows = new Map([
      ['uid-5', { id: 100, payload_url: '/legacy.png' }],
      ['workflow-id:original::uid-5', { id: 101, payload_url: '/original.png' }],
    ])
    project.fetchLatestOutput.mockImplementation(async (_projectId, uid) => rows.get(uid) ?? null)
    const originalState = makeState()
    const copyState = makeState()
    const stopOriginal = bindOutputRestore({ node: original, state: originalState, store, kind: 'image', variant: 'generator' })
    const stopCopy = bindOutputRestore({ node: copy, state: copyState, store, kind: 'image', variant: 'generator' })
    await flush()
    expect(originalState.output).toBe('/original.png')
    expect(copyState.output).toBeNull()
    stopCopy()

    rows.set('workflow-id:copy::uid-5', { id: 102, payload_url: '/copy.png' })
    const reopenedCopy = { ...makeNode(), graph: { id: 'copy' } }
    const reopenedState = makeState()
    const stopReopened = bindOutputRestore({ node: reopenedCopy, state: reopenedState, store, kind: 'image', variant: 'generator' })
    await flush()
    expect(reopenedState.output).toBe('/copy.png')
    expect(originalState.output).toBe('/original.png')
    expect(project.adoptOutputs).not.toHaveBeenCalled()
    stopOriginal()
    stopReopened()
  })

  it('restores all four direction sockets without applying a saved batch selection to front', async () => {
    const payload = { images: ['front', 'left', 'back', 'right'].map(role => ({ role, image_url: `/${role}.png` })) }
    project.fetchLatestOutput.mockResolvedValue({ id: 1900, payload_json: payload, picked_index: 4 })
    const node = makeNode(false)
    node.comfyClass = 'ComfyTV.FourViewStage'
    const realStore = useStageStore()
    const state = realStore.registerStage(node, 'image-batch')
    const stop = bindOutputRestore({ node, state, store: realStore, kind: 'image-batch', variant: 'generator' })
    await flush()
    expect(state.outputs.slice(1)).toEqual(['/front.png', '/left.png', '/back.png', '/right.png'])
    stop()
  })
  it('restores Smart UV model and atlas outputs together', async () => {
    project.fetchLatestOutput.mockResolvedValue({
      id: 1800, payload_url: '/result.fbx', params_json: { bake: false, uv_atlas: '/atlas.png' },
    })
    const state = makeState()
    const node = makeNode(false)
    node.comfyClass = 'ComfyTV.ModelSmartUVStage'
    const stop = bindOutputRestore({ node, state, store, kind: 'model', variant: 'generator' })
    await flush()
    expect(state.outputs).toEqual(['/result.fbx', '/atlas.png'])
    stop()
  })

  it('prefers a newer untagged run over the older uid-tagged output', async () => {
    project.fetchLatestOutput.mockResolvedValue({ id: 1745, payload_url: '/old' })
    project.adoptOutputs.mockResolvedValue({ id: 1750, payload_url: '/newest' })
    const state = makeState()
    bindOutputRestore({ node: makeNode(), state, store, kind: 'image', variant: 'generator' })
    await flush()
    expect(project.adoptOutputs.mock.calls[0].slice(0, 4)).toEqual(['p1', '5', 'ImageStage', 'uid-5'])
    expect(project.adoptOutputs.mock.calls[0][5]).toBeNull()
    expect(state.outputId).toBe(1750)
    expect(state.output).toBe('/newest')
  })

  it('keeps the uid-tagged output when the adoptable orphan is older', async () => {
    project.fetchLatestOutput.mockResolvedValue({ id: 1760, payload_url: '/tagged-latest' })
    project.adoptOutputs.mockResolvedValue({ id: 1750, payload_url: '/older-orphan' })
    const state = makeState()
    bindOutputRestore({ node: makeNode(), state, store, kind: 'image', variant: 'generator' })
    await flush()
    expect(state.outputId).toBe(1760)
  })

  it('passes the recorded claim time as since when the node has one', async () => {
    project.fetchLatestOutput.mockResolvedValue(null)
    project.adoptOutputs.mockResolvedValue(null)
    const node: any = makeNode()
    node.properties.comfytv_stage_uid_at = '2026-09-06T10:00:00.000Z'
    bindOutputRestore({ node, state: makeState(), store, kind: 'image', variant: 'generator' })
    await flush()
    expect(project.adoptOutputs.mock.calls[0][5]).toBe('2026-09-06T10:00:00.000Z')
  })

  it('does not adopt for freshly created stages', async () => {
    project.fetchLatestOutput.mockResolvedValue(null)
    bindOutputRestore({ node: makeNode(false), state: makeState(), store, kind: 'image', variant: 'generator' })
    await flush()
    expect(project.adoptOutputs).not.toHaveBeenCalled()
  })

  it('does not wipe live images-split snapshots when no db row exists', async () => {
    project.fetchLatestOutput.mockResolvedValue(null)
    const state = makeState()
    state.output = '/a.png'
    state.outputs = ['/a.png', '/b.png']
    const node: any = makeNode()
    node.comfyClass = 'ComfyTV.ImagesSplitStage'
    bindOutputRestore({ node, state, store, kind: 'image', variant: 'transform' })
    await flush()
    expect(project.fetchLatestOutput).not.toHaveBeenCalled()
    expect(state.outputs).toEqual(['/a.png', '/b.png'])
    expect(state.output).toBe('/a.png')
  })

  it('does not wipe widget-backed material JSON when no db row exists', async () => {
    project.fetchLatestOutput.mockResolvedValue(null)
    const state = makeState()
    const mat = '{"color":"#ff0000","metalness":0.5}'
    state.output = mat
    state.outputs = [mat, '/cap.png']
    const node: any = makeNode()
    node.comfyClass = 'ComfyTV.MaterialStage'
    bindOutputRestore({ node, state, store, kind: 'material', variant: 'generator' })
    await flush()
    expect(project.fetchLatestOutput).not.toHaveBeenCalled()
    expect(state.output).toBe(mat)
    expect(state.outputs).toEqual([mat, '/cap.png'])
  })
})
