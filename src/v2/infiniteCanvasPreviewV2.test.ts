import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/stages/MainPromptInput.vue', () => ({ default: {} }))
vi.mock('@/v2/CustomParamsV2.vue', () => ({ default: {} }))
vi.mock('@/v2/FooterSelectsV2.vue', () => ({ default: {} }))
vi.mock('@/v2/MediaPreviewV2.vue', () => ({ default: {} }))
vi.mock('@/v2/MediaStripV2.vue', () => ({ default: {} }))
vi.mock('@/v2/ServerSelectV2.vue', () => ({ default: {} }))
vi.mock('@/v2/islands', () => ({ createIslandGroup: () => ({ mount: vi.fn(), unmountAll: vi.fn() }) }))
vi.mock('@/v2/shellChrome', () => ({ bindShellChrome: vi.fn() }))
vi.mock('@/composables/stages/useStageLoaderDrop', () => ({ uploadLoaderFiles: vi.fn() }))
vi.mock('@/composables/stages/useStageNode', () => ({
  useStageNode: () => ({ state: {}, onRunRequest: vi.fn(), onCancelRequest: vi.fn() }),
}))

import { app } from '@/lib/comfyApp'
import { V2_SHELLS } from '@/v2/registry'
import '@/v2/infiniteCanvasPreviewV2'

const nodes: any[] = []
const canvas = (app as any).canvas

function makeNode(loader: boolean) {
  let card: HTMLElement
  const node: any = {
    id: nodes.length + 1, pos: [100, 200], size: [280, 225], widgets: [],
    inputs: [], outputs: [], properties: {}, selected: false,
    setSize(size: number[]) { this.size = size },
    addDOMWidget(name: string, type: string, element: HTMLElement, options: object) {
      card = element
      document.body.appendChild(element)
      const widget = { name, type, element, options }
      this.widgets.push(widget)
      return widget
    },
  }
  const cls = loader ? 'ComfyTV.InfiniteCanvasImageLoaderStage' : 'ComfyTV.InfiniteCanvasImageStage'
  V2_SHELLS[cls](node, loader ? 'image' : 'image-batch', loader ? 'loader' : 'generator')
  nodes.push(node)
  return { node, card: card! }
}

function pointer(target: HTMLElement, type: string, x: number, y: number) {
  target.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerId: 1, button: 0,
    buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y,
  }))
}

afterEach(() => {
  for (const node of nodes.splice(0)) node.onRemoved?.()
  document.body.replaceChildren()
  delete canvas.ds
  delete canvas.processSelect
  delete canvas.selectedItems
  delete (app as any).graph.setDirtyCanvas
})

describe('Infinite Canvas preview drag coverage', () => {
  it.each([true, false])('drags the border, title and media on loader=%s at canvas zoom', (loader) => {
    const { node, card } = makeNode(loader)
    canvas.ds = { scale: 2 }
    canvas.processSelect = vi.fn(() => { node.selected = true })
    ;(app as any).graph.setDirtyCanvas = vi.fn()

    for (const target of [card, card.querySelector<HTMLElement>('.ic-preview-card__head')!, card.querySelector<HTMLElement>('.ic-preview-media')!]) {
      pointer(target, 'pointerdown', 10, 10)
      pointer(target, 'pointermove', 30, 20)
      pointer(target, 'pointerup', 30, 20)
    }
    expect(node.pos).toEqual([130, 215])
    expect(canvas.processSelect).toHaveBeenCalledTimes(1)
  })

  it('leaves action buttons and the detached inspector out of the drag surface', () => {
    const { node, card } = makeNode(true)
    const action = card.querySelector<HTMLElement>('.ic-preview-action')!
    const choose = document.querySelector<HTMLElement>('.ic-preview-loader-button')!
    for (const target of [action, choose]) {
      pointer(target, 'pointerdown', 10, 10)
      pointer(target, 'pointermove', 30, 20)
      pointer(target, 'pointerup', 30, 20)
    }
    expect(node.pos).toEqual([100, 200])
  })
})
