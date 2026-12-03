import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'

import type { LGraphNode } from '@/lib/comfyApp'
import { useStageStore } from '@/stores/stageStore'
import { uploadCanvas } from '@/utils/uploadCanvas'
import { useImageCut } from './useImageCut'

vi.mock('@/utils/uploadCanvas', () => ({ uploadCanvas: vi.fn() }))
const spawnModel = vi.hoisted(() => vi.fn())
vi.mock('@/composables/stages/spawnFollowUp', () => ({ spawnModel3DFromCustomSplit: spawnModel }))

class SourceImage {
  naturalWidth = 600
  naturalHeight = 400
  onload: (() => void) | null = null
  set src(_url: string) { queueMicrotask(() => this.onload?.()) }
}

const upload = vi.mocked(uploadCanvas)
let scope: ReturnType<typeof effectScope>
beforeEach(() => {
  setActivePinia(createPinia())
  scope = effectScope()
  vi.useFakeTimers()
  vi.stubGlobal('Image', SourceImage)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never)
  upload.mockImplementation(async (_, opts) => `/view?filename=${opts.filename}`)
})
afterEach(() => {
  scope.stop()
  upload.mockReset()
  spawnModel.mockClear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function setupCut(widgets: Record<string, unknown> = {}, properties = {}) {
  const node = {
    id: 8,
    properties,
    widgets: Object.entries({
      cut_mode: 'crop', selected_index: 1, rows: 2, cols: 3, border: 2,
      crop_face_labels: '{}', grid_face_labels: '{}',
      v_splits: '[0.5]', h_splits: '[]', cell_labels: '[]',
      ...widgets,
    })
      .map(([name, value]) => ({ name, value })),
    outputs: [{ name: 'images', type: 'COMFYTV_IMAGES' }, { name: 'image', type: 'COMFYTV_IMAGE' }],
  } as unknown as LGraphNode
  const state = useStageStore().registerStage(node, 'image-batch', 'transform')
  state.inputs = [{ slot: 'image', type: 'COMFYTV_IMAGE', source: 'upstream', content: '/source.png' }]
  const cut = scope.run(() => useImageCut(node, state))!
  return { cut, state, node }
}

it('drags preset dividers without changing tile gaps, then restores the rule on reapplying the preset', async () => {
  const { cut, node } = setupCut()
  cut.setEditorMode('split')
  cut.applyGridPreset(2, 3)
  await vi.advanceTimersByTimeAsync(300)
  expect(cut.gridPresetActive.value).toBe(true)
  const firstRow = () => cut.tiles.value.slice(0, 3).map(tile => [tile.x, tile.width])
  expect(firstRow()).toEqual([[0, 198], [200, 198], [400, 198]])

  expect(cut.split.beginLineDrag('v', 0, 199, 80, { left: 0, top: 0, width: 600, height: 400 })).toBe(true)
  cut.split.moveLineDrag(249, 80)
  cut.split.endLineDrag()
  expect(cut.gridPresetActive.value).toBe(false)
  expect(firstRow()).toEqual([[0, 248], [250, 148], [400, 198]])

  const saved = JSON.parse(JSON.stringify(node.properties))
  const reopened = setupCut({ cut_mode: 'grid' }, saved).cut
  await vi.advanceTimersByTimeAsync(300)
  expect(reopened.tiles.value.slice(0, 3).map(tile => [tile.x, tile.width])).toEqual(firstRow())
  cut.setEditorMode('crop')
  cut.setEditorMode('split')
  expect(firstRow()).toEqual([[0, 248], [250, 148], [400, 198]])

  cut.applyGridPreset(2, 3)
  expect(cut.gridPresetActive.value).toBe(true)
  expect(firstRow()).toEqual([[0, 198], [200, 198], [400, 198]])
})

it('keeps saved custom annotations and individual tile sockets when applying a preset', async () => {
  const { cut, node } = setupCut({ cut_mode: 'custom', v_splits: '[0.3]', cell_labels: '["正","左"]' })
  await vi.advanceTimersByTimeAsync(300)
  expect(cut.editorMode.value).toBe('split')
  expect(cut.split.vSplits.value).toEqual([0.3])
  cut.applyGridPreset(2, 2)
  await vi.advanceTimersByTimeAsync(300)
  expect(cut.mode.value).toBe('custom')
  expect(cut.split.vSplits.value).toEqual([0.5])
  expect(cut.split.hSplits.value).toEqual([0.5])
  expect(node.outputs?.map(slot => slot.name)).toEqual(['images', 'image', '正', '左', 'R2C1', 'R2C2'])
})

it('previews all grid cells in row order and updates the picked output without rendering again', async () => {
  const { cut, state } = setupCut()
  cut.setMode('grid')
  await vi.advanceTimersByTimeAsync(300)
  expect(cut.tiles.value.map(({ x, y, width, height }) => [x, y, width, height])).toEqual([
    [0, 0, 198, 199], [200, 0, 198, 199], [400, 0, 198, 199],
    [0, 201, 198, 199], [200, 201, 198, 199], [400, 201, 198, 199],
  ])
  const images = JSON.parse(state.output!).images
  expect(images.map((tile: { label: string }) => tile.label)).toEqual(['R1C1', 'R1C2', 'R1C3', 'R2C1', 'R2C2', 'R2C3'])
  cut.select(5)
  await nextTick()
  expect(state.outputs[1]).toBe(images[5].image_url)
  expect(upload).toHaveBeenCalledTimes(6)
})

it('discards an upload completed after switching modes and keeps both fixed outputs', async () => {
  const { cut, state, node } = setupCut()
  let finishCrop!: (url: string) => void
  upload.mockImplementationOnce(() => new Promise(resolve => { finishCrop = resolve }))
  await vi.advanceTimersByTimeAsync(300)
  cut.setMode('custom')
  await vi.advanceTimersByTimeAsync(300)
  finishCrop('/old-crop.png')
  await nextTick()
  expect(JSON.parse(state.output!).images).toHaveLength(2)
  expect(state.outputs[1]).toContain('comfytv-custom')
  expect(node.outputs?.map(slot => slot.name)).toEqual(['images', 'image', 'R1C1', 'R1C2'])
  cut.setMode('crop')
  await vi.advanceTimersByTimeAsync(300)
  expect(node.outputs?.map(slot => slot.name)).toEqual(['images', 'image'])
  expect(state.outputs.slice(2)).toEqual([null, null])
})

it('keeps crop annotations on their boxes through deletion and separate from grid annotations', async () => {
  const { cut, node } = setupCut()
  await vi.advanceTimersByTimeAsync(300)
  const first = cut.crop.boxes.value[0]!.id
  cut.crop.addBox(600, 400)
  const second = cut.crop.boxes.value[1]!.id
  cut.toggleAnnotating()
  cut.selectedFace.value = '背'
  cut.stampTile(1)
  cut.crop.selectBox(first)
  cut.crop.removeSelected()
  await nextTick()
  expect(cut.tiles.value.map(tile => tile.faceLabel)).toEqual(['背'])
  const widget = node.widgets?.find(widget => widget.name === 'crop_face_labels')
  expect(JSON.parse(String(widget?.value))).toEqual({ [second]: '背' })

  cut.setMode('grid')
  expect(cut.tiles.value.every(tile => !tile.faceLabel)).toBe(true)
  cut.stampTile(4)
  expect(cut.tiles.value[4]?.faceLabel).toBe('背')
  cut.setMode('crop')
  expect(cut.tiles.value[0]?.faceLabel).toBe('背')
})

it('generates from crop and grid tiles while keeping linked face sockets on the correct view', async () => {
  const { cut, node, state } = setupCut()
  spawnModel.mockReturnValue({})
  await vi.advanceTimersByTimeAsync(300)
  expect(await cut.generateModel()).toBe(true)
  expect(spawnModel).toHaveBeenLastCalledWith(node, ['正'])
  const front = node.outputs![2]!
  expect(front.name).toBe('正')
  front.links = [1] as typeof front.links

  cut.setMode('grid')
  cut.toggleAnnotating()
  cut.selectedFace.value = '左'
  cut.stampTile(4)
  expect(await cut.generateModel()).toBe(true)
  expect(spawnModel).toHaveBeenLastCalledWith(node, ['左'])
  expect(node.outputs?.map(slot => slot.name)).toEqual(['images', 'image', '正', '左'])
  const images = JSON.parse(state.output!).images
  expect(images[4].label).toBe('左')
  expect(state.outputs.slice(2)).toEqual([null, images[4].image_url])
  spawnModel.mockReturnValue(null)
  expect(await cut.generateModel()).toBe(false)
})
