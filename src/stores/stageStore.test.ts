import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { app } from '@/lib/comfyApp'
import { bindWorkflowPath, claimStageUid } from '@/composables/stages/stageIdentity'

const autoProxyOutput = vi.fn(async () => {})
vi.mock('@/composables/widgets/useProxiedVideoUrl', () => ({
  autoProxyOutput: (...a: unknown[]) => (autoProxyOutput as (...x: unknown[]) => unknown)(...a),
}))

import { useStageStore, computePickedImageUrl, computePickedFromBatch, imagePoolCount, mergeImagePool, nextPickerPool, toImagePoolJson, removeImageFromPool, type StageState } from './stageStore'

function freshState(overrides: Partial<StageState> = {}): StageState {
  return {
    kind: 'image',
    variant: 'generator',
    outputType: 'COMFYTV_IMAGE',
    output: null,
    outputs: [null],
    running: false,
    inputs: [],
    mainPrompt: '',
    ...overrides,
  } as StageState
}

describe('stageStore.registerStage', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('publishes fixed four-view direction slots on execution, restore and clear', () => {
    const store = useStageStore()
    const node = { comfyClass: 'ComfyTV.FourViewStage' }
    const state = store.registerStage(node, 'image-batch')
    const payload = JSON.stringify({ images: ['right', 'back', 'left', 'front'].map(role => ({ role, image_url: `/${role}.png` })) })
    store.applyExecutedPayload(state, { output: [payload], picked: ['/right.png'] })
    expect(state.outputs).toEqual([payload, '/front.png', '/left.png', '/back.png', '/right.png'])
    store.setOutputSlot(state, 0, null)
    expect(state.outputs).toEqual([null, null, null, null, null])
    store.setOutputSlot(state, 0, payload)
    expect(state.outputs).toEqual([payload, '/front.png', '/left.png', '/back.png', '/right.png'])
    store.setOutputSlot(state, 0, JSON.stringify({ images: [{ role: 'front', image_url: '/new-front.png' }] }))
    expect(state.outputs.slice(1)).toEqual(['/new-front.png', null, null, null])
    const consumer = { inputs: [{ name: 'images.image3', type: 'COMFYTV_IMAGE', link: 1 }] }
    store.setOutputSlot(state, 0, payload)
    store.refreshStageInputs(consumer, store.registerStage(consumer, 'model'), {
      graph: { links: { 1: { origin_id: 42, origin_slot: 4 } }, getNodeById: () => node },
    })
    expect(store.getStage(consumer)?.inputs[0].content).toBe('/right.png')
  })

  it('creates state keyed on node object', () => {
    const store = useStageStore()
    const node = {}
    const state = store.registerStage(node, 'image', 'generator')
    expect(state.kind).toBe('image')
    expect(state.outputType).toBe('COMFYTV_IMAGE')
    expect(state.variant).toBe('generator')
    expect(store.getStage(node)).toBe(state)
  })

  it('maps kind→outputType correctly for all kinds', () => {
    const store = useStageStore()
    const cases: Array<[any, any]> = [
      ['text', 'COMFYTV_TEXT'],
      ['image', 'COMFYTV_IMAGE'],
      ['video', 'COMFYTV_VIDEO'],
      ['audio', 'COMFYTV_AUDIO'],
      ['panorama', 'COMFYTV_PANORAMA'],
      ['storyboard', 'COMFYTV_STORYBOARD'],
      ['image-batch', 'COMFYTV_IMAGES'],
      ['image-picker', 'COMFYTV_IMAGE'],
      ['timeline', 'COMFYTV_TIMELINE'],
    ]
    for (const [kind, expected] of cases) {
      const node = {}
      const state = store.registerStage(node, kind)
      expect(state.outputType).toBe(expected)
    }
  })

  it('defaults variant to generator', () => {
    const store = useStageStore()
    const node = {}
    const state = store.registerStage(node, 'image')
    expect(state.variant).toBe('generator')
  })

  it('unregisters via node ref', () => {
    const store = useStageStore()
    const node = {}
    store.registerStage(node, 'image')
    store.unregisterStage(node)
    expect(store.getStage(node)).toBeUndefined()
  })

  it('restores session state when the same workflow node is remounted', () => {
    ;(app as any).extensionManager = { workflow: { activeWorkflow: { path: 'workflows/state-a.json' } } }
    const store = useStageStore()
    const first: any = { id: 5, properties: { comfytv_stage_uid: 'state-uid' } }
    const state = store.registerStage(first, 'video')
    state.running = true
    state.progress = { value: 4, max: 10, text: 'working' }
    state.runStageRunId = 'job-5'
    store.unregisterStage(first)

    const remounted: any = { id: 5, properties: { comfytv_stage_uid: 'state-uid' } }
    const restored = store.registerStage(remounted, 'video')
    expect(restored).toBe(state)
    expect(restored.running).toBe(true)
    expect(restored.progress).toEqual({ value: 4, max: 10, text: 'working' })
    expect(restored.runStageRunId).toBe('job-5')
  })

  it('does not share state between workflows with the same node uid', () => {
    const store = useStageStore()
    ;(app as any).extensionManager = { workflow: { activeWorkflow: { path: 'workflows/state-one.json' } } }
    const first = store.registerStage(
      { id: 1, properties: { comfytv_stage_uid: 'same-uid' } },
      'image',
    )
    first.mainPrompt = 'first workflow'

    ;(app as any).extensionManager = { workflow: { activeWorkflow: { path: 'workflows/state-two.json' } } }
    const second = store.registerStage(
      { id: 1, properties: { comfytv_stage_uid: 'same-uid' } },
      'image',
    )
    expect(second).not.toBe(first)
    expect(second.mainPrompt).toBe('')
  })

  it('isolates a copied node before binding its widgets and run state', () => {
    ;(app as any).extensionManager = { workflow: { activeWorkflow: { path: 'workflows/state-copy.json' } } }
    const store = useStageStore()
    const original: any = { id: 1 }
    const state = store.registerStage(original, 'image-picker')
    claimStageUid(original)
    state.mainPrompt = 'original prompt'
    state.pool = JSON.stringify({ images: [{ image_url: '/view?filename=original.png' }] })
    state.pickedIndex = 1
    store.setOutputSlot(state, 0, '/view?filename=original.png')

    const copy: any = { id: 2, properties: structuredClone(original.properties) }
    const copiedState = store.registerStage(copy, 'image-picker')
    claimStageUid(copy)
    expect(copiedState).not.toBe(state)
    expect(copy.properties.comfytv_stage_uid).not.toBe(original.properties.comfytv_stage_uid)

    copiedState.mainPrompt = 'copy prompt'
    copiedState.pool = JSON.stringify({ images: [{ image_url: '/view?filename=copy.png' }] })
    copiedState.pickedIndex = 2
    copiedState.running = true
    copiedState.progress = { value: 1, max: 10 }
    store.setOutputSlot(copiedState, 0, '/view?filename=copy.png')

    expect(state.mainPrompt).toBe('original prompt')
    expect(state.pool).toContain('original.png')
    expect(state.pickedIndex).toBe(1)
    expect(state.output).toBe('/view?filename=original.png')
    expect(state.outputs).toEqual(['/view?filename=original.png'])
    expect(state.running).toBe(false)
    expect(state.progress).toBeUndefined()

    store.unregisterStage(copy)
    expect(store.getStage(original)).toBe(state)
  })
})

describe('stageStore.bumpStateTick + notifyDownstream', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('increments stateTick', () => {
    const store = useStageStore()
    const before = store.stateTick
    store.bumpStateTick()
    expect(store.stateTick).toBe(before + 1)
  })

  it('notifyDownstream bumps the tick', () => {
    const store = useStageStore()
    const before = store.stateTick
    store.notifyDownstream()
    expect(store.stateTick).toBe(before + 1)
  })
})

describe('stageStore.refreshStageInputs', () => {
  it('uses the picker’s own canvas when the active canvas has the same link and node IDs', () => {
    setActivePinia(createPinia())
    const store = useStageStore()
    const makeCanvas = (name: string) => {
      const graph = { id: 'same-canvas', links: { 10: { origin_id: 1, origin_slot: 1 } }, getNodeById: vi.fn() }
      bindWorkflowPath(graph, `workflows/${name}.json`)
      const image = { graph, id: 1, properties: { comfytv_stage_uid: 'same-image' } }
      const picker = { graph, id: 2, properties: { comfytv_stage_uid: 'same-picker' },
        inputs: [{ name: 'image', type: 'COMFYTV_IMAGE', link: 10 }] }
      graph.getNodeById.mockReturnValue(image)
      const imageState = store.registerStage(image, 'image-batch')
      const pickerState = store.registerStage(picker, 'image-picker')
      store.setOutputSlot(imageState, 1, `/${name}-1.png`)
      return { graph, imageState, picker, pickerState }
    }
    const original = makeCanvas('original')
    const copy = makeCanvas('copy')
    original.imageState.pickedIndex = 2
    store.setOutputSlot(original.imageState, 1, '/original-2.png')

    store.refreshStageInputs(copy.picker, copy.pickerState, { graph: original.graph })
    expect(copy.pickerState.inputs[0].content).toBe('/copy-1.png')
    expect(copy.imageState.pickedIndex).toBeUndefined()
    expect(copy.imageState.outputs[1]).toBe('/copy-1.png')
    store.refreshStageInputs(original.picker, original.pickerState, { graph: copy.graph })
    expect(original.pickerState.inputs[0].content).toBe('/original-2.png')
  })

  beforeEach(() => setActivePinia(createPinia()))

  it('marks unconnected inputs as empty', () => {
    const store = useStageStore()
    const node: any = { inputs: [{ name: 'image', type: 'COMFYTV_IMAGE', link: null }] }
    const state = freshState()
    store.refreshStageInputs(node, state, { graph: { links: new Map() } })
    expect(state.inputs).toEqual([
      { slot: 'image', type: 'COMFYTV_IMAGE', source: 'empty', content: null },
    ])
  })

  it('resolves upstream from another stage output', () => {
    const store = useStageStore()
    const upstreamNode = {}
    const upstreamState = store.registerStage(upstreamNode, 'image')
    upstreamState.output = '/view?filename=a.png'

    const links = new Map([[1, { origin_id: 'u1' }]])
    const downNode: any = { inputs: [{ name: 'image', type: 'COMFYTV_IMAGE', link: 1 }] }
    const state = freshState()
    store.refreshStageInputs(downNode, state, {
      graph: {
        links,
        getNodeById: (id: string) => (id === 'u1' ? upstreamNode : null),
      },
    })
    expect(state.inputs[0]).toEqual({
      slot: 'image', type: 'COMFYTV_IMAGE', source: 'upstream',
      content: '/view?filename=a.png',
    })
  })

  it('marks upstream-pending when source has empty output', () => {
    const store = useStageStore()
    const upstreamNode = {}
    store.registerStage(upstreamNode, 'image')

    const links = new Map([[1, { origin_id: 'u1' }]])
    const downNode: any = { inputs: [{ name: 'image', type: 'COMFYTV_IMAGE', link: 1 }] }
    const state = freshState()
    store.refreshStageInputs(downNode, state, {
      graph: { links, getNodeById: () => upstreamNode },
    })
    expect(state.inputs[0].source).toBe('upstream-pending')
    expect(state.inputs[0].content).toBeNull()
  })

  it('falls back to object link map when not a Map', () => {
    const store = useStageStore()
    const upstreamNode = {}
    const upstreamState = store.registerStage(upstreamNode, 'image')
    upstreamState.output = 'url'

    const downNode: any = { inputs: [{ name: 'image', type: 'COMFYTV_IMAGE', link: 2 }] }
    const state = freshState()
    store.refreshStageInputs(downNode, state, {
      graph: {
        links: { 2: { origin_id: 'u2' } },
        getNodeById: () => upstreamNode,
      },
    })
    expect(state.inputs[0].source).toBe('upstream')
  })

  it('defaults type to COMFYTV_TEXT when missing', () => {
    const store = useStageStore()
    const node: any = { inputs: [{ name: 'x', link: null }] }
    const state = freshState()
    store.refreshStageInputs(node, state, { graph: { links: new Map() } })
    expect(state.inputs[0].type).toBe('COMFYTV_TEXT')
  })
})

describe('stageStore.refreshStageInputs (output-slot resolution)', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('reads upstream from the outputs[] slot when populated', () => {
    const store = useStageStore()
    const up = {}
    const upState = store.registerStage(up, 'image')
    upState.outputs = ['slot0url']

    const links = new Map([[1, { origin_id: 'u1', origin_slot: 0 }]])
    const down: any = { inputs: [{ name: 'image', type: 'COMFYTV_IMAGE', link: 1 }] }
    const state = freshState()
    store.refreshStageInputs(down, state, {
      graph: { links, getNodeById: () => up },
    })
    expect(state.inputs[0]).toEqual({
      slot: 'image', type: 'COMFYTV_IMAGE', source: 'upstream', content: 'slot0url',
    })
  })

  it('derives the picked still when a batch stage only filled slot 0', () => {
    const store = useStageStore()
    const up = {}
    const upState = store.registerStage(up, 'image-batch')
    const batch = JSON.stringify({
      images: [
        { index: '1', image_url: '/view?filename=one.png&type=output' },
        { index: '2', image_url: '/view?filename=two.png&type=output' },
      ],
    })
    // Executed payload carried the batch but no picked URL: outputs stays [batch].
    upState.outputs = [batch]
    upState.output = batch
    upState.pickedIndex = 2

    const links = new Map([[1, { origin_id: 'u1', origin_slot: 1 }]])
    const down: any = { inputs: [{ name: 'image', type: 'COMFYTV_IMAGE', link: 1 }] }
    const state = freshState()
    store.refreshStageInputs(down, state, {
      graph: { links, getNodeById: () => up },
    })
    expect(state.inputs[0]).toEqual({
      slot: 'image',
      type: 'COMFYTV_IMAGE',
      source: 'upstream',
      content: '/view?filename=two.png&type=output',
    })
  })

  it('derives the picked still for a single-item batch', () => {
    const store = useStageStore()
    const up = {}
    const upState = store.registerStage(up, 'image-batch')
    const batch = JSON.stringify({
      images: [{ index: '1', image_url: '/view?filename=only.png&type=output' }],
    })
    upState.outputs = [batch]

    const links = new Map([[1, { origin_id: 'u1', origin_slot: 1 }]])
    const down: any = { inputs: [{ name: 'image', type: 'COMFYTV_IMAGE', link: 1 }] }
    const state = freshState()
    store.refreshStageInputs(down, state, {
      graph: { links, getNodeById: () => up },
    })
    expect(state.inputs[0].content).toBe('/view?filename=only.png&type=output')
  })

  it('keeps the slot empty while the batch stage has produced nothing', () => {
    const store = useStageStore()
    const up = {}
    store.registerStage(up, 'image-batch')

    const links = new Map([[1, { origin_id: 'u1', origin_slot: 1 }]])
    const down: any = { inputs: [{ name: 'image', type: 'COMFYTV_IMAGE', link: 1 }] }
    const state = freshState()
    store.refreshStageInputs(down, state, {
      graph: { links, getNodeById: () => up },
    })
    expect(state.inputs[0]).toEqual({
      slot: 'image', type: 'COMFYTV_IMAGE', source: 'upstream-pending', content: null,
    })
  })
})

describe('stageStore.refreshStageInputs (fx passthrough resolution)', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('walks through a chainable fx node even when it has a stale echo output', () => {
    const store = useStageStore()
    const loader = {}
    const loaderState = store.registerStage(loader, 'video', 'loader')
    loaderState.output = '/view?filename=new.mp4'

    const fx: any = {
      comfyClass: 'ComfyTV.VideoColorStage',
      inputs: [{ name: 'video', type: 'COMFYTV_VIDEO', link: 1 }],
    }
    const fxState = store.registerStage(fx, 'video')
    fxState.output = '/view?filename=old-echo.mp4'
    fxState.outputs = ['/view?filename=old-echo.mp4']

    const links = new Map([
      [1, { origin_id: 'loader', origin_slot: 0 }],
      [2, { origin_id: 'fx', origin_slot: 0 }],
    ])
    const byId: Record<string, unknown> = { loader, fx }
    const down: any = { inputs: [{ name: 'video', type: 'COMFYTV_VIDEO', link: 2 }] }
    const state = freshState()
    store.refreshStageInputs(down, state, {
      graph: { links, getNodeById: (id: string) => byId[id] ?? null },
    })
    expect(state.inputs[0].content).toBe('/view?filename=new.mp4')
  })

  it('uses the recorded output of a keyer whose side inputs are wired (baked)', () => {
    const store = useStageStore()
    const keyer: any = {
      comfyClass: 'ComfyTV.KeyerStage',
      inputs: [
        { name: 'video', type: 'COMFYTV_VIDEO', link: 1 },
        { name: 'in_mask', type: 'COMFYTV_IMAGE', link: 7 },
      ],
    }
    const keyerState = store.registerStage(keyer, 'video')
    keyerState.output = '/view?filename=rendered.mp4'
    keyerState.outputs = ['/view?filename=rendered.mp4']

    const links = new Map([[2, { origin_id: 'keyer', origin_slot: 0 }]])
    const down: any = { inputs: [{ name: 'video', type: 'COMFYTV_VIDEO', link: 2 }] }
    const state = freshState()
    store.refreshStageInputs(down, state, {
      graph: { links, getNodeById: () => keyer },
    })
    expect(state.inputs[0].content).toBe('/view?filename=rendered.mp4')
  })

  it('marks pending when a chainable fx node has no upstream video', () => {
    const store = useStageStore()
    const fx: any = {
      comfyClass: 'ComfyTV.VideoColorStage',
      inputs: [{ name: 'video', type: 'COMFYTV_VIDEO', link: null }],
    }
    const fxState = store.registerStage(fx, 'video')
    fxState.output = '/view?filename=old-echo.mp4'

    const links = new Map([[2, { origin_id: 'fx', origin_slot: 0 }]])
    const down: any = { inputs: [{ name: 'video', type: 'COMFYTV_VIDEO', link: 2 }] }
    const state = freshState()
    store.refreshStageInputs(down, state, {
      graph: { links, getNodeById: () => fx },
    })
    expect(state.inputs[0].source).toBe('upstream-pending')
  })
})

describe('stageStore.applyExecutedPayload after a text edit', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('ignores a cached replay of the output the edit replaced', () => {
    const store = useStageStore()
    const state = freshState({ running: true, output: 'edited', outputs: ['edited'], outputId: 8, textEdited: true })
    store.applyExecutedPayload(state, { output: ['generated'], output_id: [7] })
    expect(state.output).toBe('edited')
    expect(state.outputId).toBe(8)
    expect(state.textEdited).toBe(true)
    expect(state.running).toBe(false)
  })

  it('takes a real regeneration and clears the edited mark', () => {
    const store = useStageStore()
    const state = freshState({ output: 'edited', outputs: ['edited'], outputId: 8, textEdited: true })
    store.applyExecutedPayload(state, { output: ['fresh'], output_id: [9] })
    expect(state.output).toBe('fresh')
    expect(state.outputId).toBe(9)
    expect(state.textEdited).toBe(false)
  })
})

describe('stageStore.applyExecutedPayload', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    autoProxyOutput.mockClear()
  })

  it('auto-requests a proxy for video outputs', () => {
    const store = useStageStore()
    const state = freshState({ kind: 'video', outputType: 'COMFYTV_VIDEO' })
    store.applyExecutedPayload(state, { output: ['/view?filename=out.mp4'] })
    expect(autoProxyOutput).toHaveBeenCalledWith('/view?filename=out.mp4')
  })

  it('does not auto-proxy pickers, loaders or non-video outputs', () => {
    const store = useStageStore()
    store.applyExecutedPayload(
      freshState({ kind: 'video-picker', outputType: 'COMFYTV_VIDEO' }),
      { output: ['/view?filename=out.mp4'] })
    store.applyExecutedPayload(
      freshState({ kind: 'video', outputType: 'COMFYTV_VIDEO', variant: 'loader' }),
      { output: ['/view?filename=out.mp4'] })
    store.applyExecutedPayload(
      freshState(),
      { output: ['/view?filename=out.png'] })
    expect(autoProxyOutput).not.toHaveBeenCalled()
  })

  it('stores picked into slot 1 and picked_index (grows an empty outputs array)', () => {
    const store = useStageStore()
    const state = freshState({ outputs: [] })
    store.applyExecutedPayload(state, {
      output: ['main'], picked: ['pickedurl'], picked_index: ['3'],
    })
    expect(state.outputs[0]).toBe('main')
    expect(state.outputs[1]).toBe('pickedurl')
    expect(state.pickedIndex).toBe(3)
  })

  it('coerces scalar picked to string and numeric picked_index', () => {
    const store = useStageStore()
    const state = freshState()
    store.applyExecutedPayload(state, { output: 'm', picked: 42, picked_index: 2 })
    expect(state.outputs[1]).toBe('42')
    expect(state.pickedIndex).toBe(2)
  })

  it('derives the selected image when a batch event omits picked', () => {
    const store = useStageStore()
    const state = freshState({ kind: 'image-batch', outputType: 'COMFYTV_IMAGES' })
    const batch = JSON.stringify({
      images: [
        { index: 1, image_url: '/view?filename=one.png' },
        { index: 2, image_url: '/view?filename=two.png' },
      ],
    })
    store.applyExecutedPayload(state, { output: [batch], picked_index: [2] })
    expect(state.outputs[0]).toBe(batch)
    expect(state.outputs[1]).toBe('/view?filename=two.png')
  })

  it('ignores picked_index below 1', () => {
    const store = useStageStore()
    const state = freshState({ pickedIndex: 5 })
    store.applyExecutedPayload(state, { output: ['m'], picked_index: ['0'] })
    expect(state.pickedIndex).toBe(5)
  })

  it('copies payload string into state.output', () => {
    const store = useStageStore()
    const state = freshState({ running: true })
    store.applyExecutedPayload(state, { output: ['/view?filename=a.png'] })
    expect(state.output).toBe('/view?filename=a.png')
    expect(state.running).toBe(false)
    expect(state.progress).toBeNull()
  })

  it('clears prior error on success', () => {
    const store = useStageStore()
    const state = freshState({ error: { message: 'old' } })
    store.applyExecutedPayload(state, { output: ['ok'] })
    expect(state.error).toBeNull()
  })

  it('stamps outputId from msg', () => {
    const store = useStageStore()
    const state = freshState()
    store.applyExecutedPayload(state, { output: ['ok'], output_id: [42] })
    expect(state.outputId).toBe(42)
  })

  it('handles scalar (non-array) output/output_id', () => {
    const store = useStageStore()
    const state = freshState()
    store.applyExecutedPayload(state, { output: 'x', output_id: 7 })
    expect(state.output).toBe('x')
    expect(state.outputId).toBe(7)
  })

  it('skips output when payload is null', () => {
    const store = useStageStore()
    const state = freshState({ output: 'previous' })
    store.applyExecutedPayload(state, { output: [null] })
    expect(state.output).toBe('previous')
    expect(state.running).toBe(false)
  })

  it('converts non-string payload to string', () => {
    const store = useStageStore()
    const state = freshState()
    store.applyExecutedPayload(state, { output: [123] })
    expect(state.output).toBe('123')
  })

  it('outputId nulls out when missing', () => {
    const store = useStageStore()
    const state = freshState({ outputId: 5 })
    store.applyExecutedPayload(state, { output: ['ok'] })
    expect(state.outputId).toBeNull()
  })

  it('outputId nulls out when empty string', () => {
    const store = useStageStore()
    const state = freshState({ outputId: 5 })
    store.applyExecutedPayload(state, { output: ['ok'], output_id: [''] })
    expect(state.outputId).toBeNull()
  })

  it('stamps durationMs from msg', () => {
    const store = useStageStore()
    const state = freshState()
    store.applyExecutedPayload(state, { output: ['ok'], duration_ms: [12345] })
    expect(state.durationMs).toBe(12345)
  })

  it('durationMs nulls out when missing or invalid', () => {
    const store = useStageStore()
    const state = freshState({ durationMs: 999 })
    store.applyExecutedPayload(state, { output: ['ok'] })
    expect(state.durationMs).toBeNull()
    store.applyExecutedPayload(state, { output: ['ok'], duration_ms: ['nan'] })
    expect(state.durationMs).toBeNull()
  })

  it('bumps stateTick for downstream propagation', () => {
    const store = useStageStore()
    const state = freshState()
    const before = store.stateTick
    store.applyExecutedPayload(state, { output: ['ok'] })
    expect(store.stateTick).toBe(before + 1)
  })
})

describe('stageStore.applyExecutionError + clearError', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('attaches error and clears running', () => {
    const store = useStageStore()
    const state = freshState({ running: true, progress: { value: 0, max: 1 } })
    store.applyExecutionError(state, { message: 'oops' })
    expect(state.running).toBe(false)
    expect(state.progress).toBeNull()
    expect(state.error).toEqual({ message: 'oops' })
  })

  it('clearError nulls the error', () => {
    const store = useStageStore()
    const state = freshState({ error: { message: 'old' } })
    store.clearError(state)
    expect(state.error).toBeNull()
  })
})

describe('computePickedImageUrl', () => {
  function makeState(batch: string | null, pickedIndex?: number): StageState {
    return freshState({
      kind: 'image-picker',
      outputType: 'COMFYTV_IMAGE',
      inputs: [{ slot: 'batch', type: 'COMFYTV_IMAGES', source: 'upstream', content: batch }],
      pickedIndex,
    })
  }

  it('returns null when no upstream', () => {
    expect(computePickedImageUrl(makeState(null))).toBeNull()
  })

  it('picks by exact index match', () => {
    const batch = JSON.stringify({ images: [
      { index: '1', image_url: 'url1' },
      { index: '5', image_url: 'url5' },
    ]})
    expect(computePickedImageUrl(makeState(batch, 5))).toBe('url5')
  })

  it('falls back to position when no index match', () => {
    const batch = JSON.stringify({ images: [
      { index: 'a', image_url: 'u1' },
      { index: 'b', image_url: 'u2' },
    ]})
    expect(computePickedImageUrl(makeState(batch, 2))).toBe('u2')
  })

  it('defaults pickedIndex to 1', () => {
    const batch = JSON.stringify({ images: [{ index: '1', image_url: 'u1' }]})
    expect(computePickedImageUrl(makeState(batch))).toBe('u1')
  })

  it('treats a non-JSON string as a single image url', () => {
    // A single COMFYTV_IMAGE input arrives as a plain url, not batch JSON.
    expect(computePickedImageUrl(makeState('/view?filename=a.png'))).toBe('/view?filename=a.png')
  })

  it('returns null when no batch slot', () => {
    const state = freshState({ inputs: [] })
    expect(computePickedImageUrl(state)).toBeNull()
  })

  it('handles missing images array', () => {
    expect(computePickedImageUrl(makeState('{}'))).toBeNull()
  })

  it('prefers the pool over the live upstream batch', () => {
    const pool = JSON.stringify({ images: [{ index: '1', image_url: 'pooled' }] })
    const batch = JSON.stringify({ images: [{ index: '1', image_url: 'live' }] })
    const state = freshState({
      kind: 'image-picker',
      pool,
      inputs: [{ slot: 'batch', type: 'COMFYTV_IMAGES', source: 'upstream', content: batch }],
      pickedIndex: 1,
    })
    expect(computePickedImageUrl(state)).toBe('pooled')
  })
})

describe('mergeImagePool', () => {
  const img = (url: string) => ({ index: '1', image_url: url, label: url })
  const pool = (...urls: string[]) => JSON.stringify({ images: urls.map(img) })
  const urls = (json: string) =>
    (JSON.parse(json).images as Array<{ image_url: string }>).map(i => i.image_url)
  const indices = (json: string) =>
    (JSON.parse(json).images as Array<{ index: string }>).map(i => i.index)

  it('prepends fresh images so the newest sit at the front', () => {
    const merged = mergeImagePool(pool('a', 'b'), pool('c'))
    expect(urls(merged)).toEqual(['c', 'a', 'b'])
  })

  it('dedupes by image_url, only fresh ones move to the front', () => {
    const merged = mergeImagePool(pool('a', 'b'), pool('b', 'c'))
    expect(urls(merged)).toEqual(['c', 'a', 'b'])
  })

  it('keeps incoming batch order within the prepended block', () => {
    const merged = mergeImagePool(pool('a', 'b'), pool('c', 'd'))
    expect(urls(merged)).toEqual(['c', 'd', 'a', 'b'])
    expect(indices(merged)).toEqual(['1', '2', '3', '4'])
  })

  it('seeds an empty pool from the incoming batch', () => {
    expect(urls(mergeImagePool(null, pool('a', 'b')))).toEqual(['a', 'b'])
    expect(urls(mergeImagePool('', pool('a')))).toEqual(['a'])
  })

  it('ignores entries without an image_url and bad JSON', () => {
    const incoming = JSON.stringify({ images: [{ index: '1' }, img('a')] })
    expect(urls(mergeImagePool('not json', incoming))).toEqual(['a'])
  })

  it('is idempotent when the same batch arrives twice', () => {
    const first = mergeImagePool(pool('a'), pool('b'))
    const second = mergeImagePool(first, pool('b'))
    expect(second).toBe(first)
  })

  it('merges a single image url (COMFYTV_IMAGE) into the pool', () => {
    const merged = mergeImagePool(pool('a', 'b'), toImagePoolJson('/view?filename=c.png'))
    expect(urls(merged)).toEqual(['/view?filename=c.png', 'a', 'b'])
  })
})

describe('nextPickerPool', () => {
  const img = (url: string) => ({ index: '1', image_url: url, label: url })
  const pool = (...urls: string[]) => JSON.stringify({ images: urls.map(img) })
  const urls = (json: string) =>
    (JSON.parse(json).images as Array<{ image_url: string }>).map(i => i.image_url)

  it('append mode merges the incoming batch into the pool', () => {
    expect(urls(nextPickerPool(pool('a', 'b'), pool('c'), true))).toEqual(['c', 'a', 'b'])
  })

  it('replace mode keeps only the incoming batch', () => {
    expect(urls(nextPickerPool(pool('a', 'b'), pool('c'), false))).toEqual(['c'])
  })
})

describe('removeImageFromPool', () => {
  const img = (url: string) => ({ index: '1', image_url: url, label: url })
  const pool = (...urls: string[]) => JSON.stringify({ images: urls.map(img) })
  const urls = (json: string) =>
    (JSON.parse(json).images as Array<{ image_url: string }>).map(i => i.image_url)
  const indices = (json: string) =>
    (JSON.parse(json).images as Array<{ index: string }>).map(i => i.index)

  it('drops the matching image and re-indexes the survivors', () => {
    const next = removeImageFromPool(pool('a', 'b', 'c'), 'b')
    expect(urls(next)).toEqual(['a', 'c'])
    expect(indices(next)).toEqual(['1', '2'])
  })

  it('is a no-op when the url is not in the pool', () => {
    expect(urls(removeImageFromPool(pool('a', 'b'), 'z'))).toEqual(['a', 'b'])
  })

  it('yields an empty pool when the last image is removed', () => {
    expect(urls(removeImageFromPool(pool('a'), 'a'))).toEqual([])
  })

  it('tolerates empty / malformed pool json', () => {
    expect(urls(removeImageFromPool(null, 'a'))).toEqual([])
    expect(urls(removeImageFromPool('not json', 'a'))).toEqual([])
  })
})

describe('toImagePoolJson', () => {
  const parse = (json: string) => JSON.parse(json).images as Array<Record<string, any>>

  it('passes a batch through unchanged', () => {
    const batch = JSON.stringify({ images: [{ index: '1', image_url: 'a' }] })
    expect(toImagePoolJson(batch)).toBe(batch)
  })

  it('wraps a single image url as a one-item batch', () => {
    expect(parse(toImagePoolJson('/view?filename=a.png'))).toEqual([
      { index: '1', image_url: '/view?filename=a.png' },
    ])
  })

  it('returns an empty batch for nullish, blank, or non-batch JSON', () => {
    expect(parse(toImagePoolJson(null))).toEqual([])
    expect(parse(toImagePoolJson(''))).toEqual([])
    expect(parse(toImagePoolJson('   '))).toEqual([])
    expect(parse(toImagePoolJson('{}'))).toEqual([])
  })
})

describe('stageStore.setPickerPool', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('stores the pool, mirrors it onto the widget, and bumps the tick', () => {
    const store = useStageStore()
    const w = { name: 'pool', value: '' }
    const node = { widgets: [w] }
    const state = freshState()
    const before = store.stateTick
    store.setPickerPool(node, state, '{"images":[]}')
    expect(state.pool).toBe('{"images":[]}')
    expect(w.value).toBe('{"images":[]}')
    expect(store.stateTick).toBe(before + 1)
  })

  it('is a no-op when the pool is unchanged', () => {
    const store = useStageStore()
    const state = freshState({ pool: 'same' })
    const before = store.stateTick
    store.setPickerPool({}, state, 'same')
    expect(store.stateTick).toBe(before)
  })

  it('tolerates a node without a pool widget', () => {
    const store = useStageStore()
    const state = freshState()
    store.setPickerPool({ widgets: [] }, state, 'x')
    expect(state.pool).toBe('x')
  })
})

describe('stageStore.clearPickerPool', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('resets pool, pickedIndex, the selected_index widget, and slot 0', () => {
    const store = useStageStore()
    const poolW = { name: 'pool', value: 'stuff' }
    const idxW = { name: 'selected_index', value: 9 }
    const node = { widgets: [poolW, idxW] }
    const state = freshState({ pool: 'stuff', pickedIndex: 4, outputs: ['x'], output: 'x' })
    store.clearPickerPool(node, state)
    expect(state.pool).toBe('')
    expect(poolW.value).toBe('')
    expect(state.pickedIndex).toBe(1)
    expect(idxW.value).toBe(1)
    expect(state.outputs[0]).toBeNull()
    expect(state.output).toBeNull()
  })

  it('works without a selected_index widget', () => {
    const store = useStageStore()
    const state = freshState({ pickedIndex: 3 })
    store.clearPickerPool({ widgets: [] }, state)
    expect(state.pickedIndex).toBe(1)
  })
})

describe('stageStore.setOutputSlot', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('grows outputs, sets slot 0 mirror on output, and bumps the tick', () => {
    const store = useStageStore()
    const state = freshState({ outputs: [] })
    const before = store.stateTick
    store.setOutputSlot(state, 0, 'v0')
    expect(state.outputs[0]).toBe('v0')
    expect(state.output).toBe('v0')
    expect(store.stateTick).toBe(before + 1)
  })

  it('extends to a higher slot without touching output', () => {
    const store = useStageStore()
    const state = freshState()
    store.setOutputSlot(state, 2, 'v2')
    expect(state.outputs).toEqual([null, null, 'v2'])
    expect(state.output).toBeNull()
  })

  it('is a no-op when the value is unchanged', () => {
    const store = useStageStore()
    const state = freshState({ outputs: ['same'] })
    const before = store.stateTick
    store.setOutputSlot(state, 0, 'same')
    expect(store.stateTick).toBe(before)
  })
})

describe('stageStore.setOutputSlots', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('writes many slots and notifies once', () => {
    const store = useStageStore()
    const state = freshState({ outputs: [null] })
    const before = store.stateTick
    store.setOutputSlots(state, ['/a', '/b', null])
    expect(state.outputs).toEqual(['/a', '/b', null])
    expect(state.output).toBe('/a')
    expect(store.stateTick).toBe(before + 1)
  })

  it('is a no-op when every slot already matches', () => {
    const store = useStageStore()
    const state = freshState({ output: '/a', outputs: ['/a', '/b'] })
    const before = store.stateTick
    store.setOutputSlots(state, ['/a', '/b'])
    expect(store.stateTick).toBe(before)
  })
})

describe('imagePoolCount', () => {
  it('counts the images in a batch', () => {
    expect(imagePoolCount(JSON.stringify({ images: [{}, {}] }))).toBe(2)
  })

  it('returns 0 for nullish or blank input', () => {
    expect(imagePoolCount(null)).toBe(0)
    expect(imagePoolCount(undefined)).toBe(0)
    expect(imagePoolCount('')).toBe(0)
  })

  it('returns 0 when there is no images array', () => {
    expect(imagePoolCount('{}')).toBe(0)
  })

  it('returns 0 on malformed JSON', () => {
    expect(imagePoolCount('not json')).toBe(0)
  })
})

describe('computePickedFromBatch', () => {
  it('returns null for an empty batch', () => {
    expect(computePickedFromBatch(null, 1)).toBeNull()
    expect(computePickedFromBatch('', 1)).toBeNull()
  })

  it('returns null on malformed JSON', () => {
    expect(computePickedFromBatch('not json', 1)).toBeNull()
  })

  it('matches by explicit index', () => {
    const batch = JSON.stringify({ images: [{ index: '2', image_url: 'u2' }] })
    expect(computePickedFromBatch(batch, 2)).toBe('u2')
  })

  it('prefers the clips list when present', () => {
    const batch = JSON.stringify({
      images: [{ index: 1, image_url: 'frame1.png' }, { index: 2, image_url: 'frame2.png' }],
      clips: [{ index: 1, image_url: 'clip1.mp4' }, { index: 2, image_url: 'clip2.mp4' }],
    })
    expect(computePickedFromBatch(batch, 2)).toBe('clip2.mp4')
  })

  it('picks a bare single-image URL once wrapped by toImagePoolJson', () => {
    const url = '/view?filename=ComfyUI_00414_.png&subfolder=&type=output'
    expect(computePickedFromBatch(toImagePoolJson(url), 1)).toBe(url)
  })
})

describe('stageStore.notifyConsumers', () => {
  beforeEach(() => setActivePinia(createPinia()))

  function graphWith(nodes: any[], links: Array<[number, number, number]>) {
    const map = new Map<number, any>()
    links.forEach(([id, from, to]) => map.set(id, { id, origin_id: from, origin_slot: 0, target_id: to }))
    const graph = { links: map, getNodeById: (id: number) => nodes.find(n => n.id === id) }
    for (const n of nodes) n.graph = graph
    return graph
  }

  it('refreshes only direct consumers, through chainable fx', () => {
    const store = useStageStore()
    const src: any = { id: 1, outputs: [{ links: [10] }] }
    const fx: any = { id: 2, type: 'ComfyTV.GlowStage', inputs: [], outputs: [{ links: [11] }] }
    const sink: any = { id: 3, outputs: [] }
    const other: any = { id: 4, outputs: [] }
    graphWith([src, fx, sink, other], [[10, 1, 2], [11, 2, 3]])
    const state = store.registerStage(src, 'video')
    const calls: number[] = []
    store.setRefresher(fx, () => calls.push(2))
    store.setRefresher(sink, () => calls.push(3))
    store.setRefresher(other, () => calls.push(4))
    const tick = store.stateTick
    store.setOutputSlot(state, 0, '/view?filename=a.mp4')
    expect(calls).toEqual([2, 3])
    expect(store.stateTick).toBe(tick)
  })

  it('falls back to the global tick without a graph', () => {
    const store = useStageStore()
    const state = store.registerStage({ id: 9 }, 'video')
    const tick = store.stateTick
    store.setOutputSlot(state, 0, 'x')
    expect(store.stateTick).toBe(tick + 1)
  })
})

describe('stageStore live sampling preview', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('revokes the previous frame and clears it when the run ends', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const store = useStageStore()
    const state = store.registerStage({}, 'image')
    state.running = true
    store.setLivePreview(state, 'blob:a')
    store.setLivePreview(state, 'blob:b')
    expect(revoke).toHaveBeenCalledWith('blob:a')
    expect(state.livePreview).toBe('blob:b')
    store.applyExecutedPayload(state, { output: ['/view?filename=x.png'] })
    expect(revoke).toHaveBeenCalledWith('blob:b')
    expect(state.livePreview).toBeNull()
    expect(state.output).toBe('/view?filename=x.png')
    store.setLivePreview(state, 'blob:c')
    store.applyExecutionError(state, { message: 'boom' })
    expect(state.livePreview).toBeNull()
    revoke.mockRestore()
  })
})
