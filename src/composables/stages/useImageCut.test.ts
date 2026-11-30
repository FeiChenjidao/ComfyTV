import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'

import type { LGraphNode } from '@/lib/comfyApp'
import { useStageStore } from '@/stores/stageStore'
import { uploadCanvas } from '@/utils/uploadCanvas'
import { useImageCut } from './useImageCut'

vi.mock('@/utils/uploadCanvas', () => ({ uploadCanvas: vi.fn() }))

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
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function setupCut() {
  const node = {
    id: 8,
    widgets: Object.entries({ cut_mode: 'crop', selected_index: 1, rows: 2, cols: 3, border: 2 })
      .map(([name, value]) => ({ name, value })),
    outputs: [{ name: 'images', type: 'COMFYTV_IMAGES' }, { name: 'image', type: 'COMFYTV_IMAGE' }],
  } as unknown as LGraphNode
  const state = useStageStore().registerStage(node, 'image-batch', 'transform')
  state.inputs = [{ slot: 'image', type: 'COMFYTV_IMAGE', source: 'upstream', content: '/source.png' }]
  const cut = scope.run(() => useImageCut(node, state))!
  return { cut, state, node }
}

it('previews all grid cells in row order and updates the picked output without rendering again', async () => {
  const { cut, state } = setupCut()
  cut.setMode('grid')
  await vi.advanceTimersByTimeAsync(300)
  expect(cut.columns.value).toBe(3)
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
