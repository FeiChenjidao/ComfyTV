import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { makeI18n } from '@/__tests__/renderHelpers'
import { app } from '@/lib/comfyApp'
import type { LGraphNode } from '@/lib/comfyApp'
import type { StageState } from '@/stores/stageStore'
import PainterStageCard from './PainterStageCard.vue'

const commitMask = vi.fn(async () => 'mask.png [input]')
const createPreview = vi.fn(async () => null)
const painter = defineComponent({
  setup(_, { expose }) {
    expose({ commitMask, createPreview })
    return () => h('canvas', { 'data-testid': 'mask-canvas' })
  },
})

function renderPainter(output: string | null = null) {
  const unregister = vi.fn()
  const registerPreRun = vi.fn(() => unregister)
  const selectNode = vi.fn()
  ;(app as any).canvas.selectNode = selectNode
  const state = {
    output,
    inputs: [{ slot: 'image', type: 'COMFYTV_IMAGE', source: 'upstream', content: '/source.png' }],
  } as StageState
  const node = { __comfytvStageApi: { registerPreRun } } as unknown as LGraphNode
  const wrapper = mount(PainterStageCard, {
    props: {
      node, state, compact: true,
      onRunRequest: vi.fn(), onCancelRequest: vi.fn(), onDisconnect: vi.fn(), onAction: vi.fn(),
    },
    global: {
      plugins: [makeI18n()],
      stubs: {
        PainterCanvas: painter,
        StageCard: { template: '<div data-testid="stage-controls" />' },
        ImageCompare: {
          props: ['beforeImage', 'afterImage'],
          template: '<div class="compare" :data-before="beforeImage" :data-after="afterImage" />',
        },
      },
    },
  })
  return { wrapper, registerPreRun, unregister, selectNode }
}

afterEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
})

describe('PainterStageCard compact editing', () => {
  it('shows the source first and unwraps the output batch for comparison', async () => {
    const { wrapper } = renderPainter()
    expect(wrapper.find('.compare').attributes('data-before')).toBe('/source.png')
    expect(wrapper.find('.compare').attributes('data-after')).toBeUndefined()
    expect(wrapper.find('[data-testid="stage-controls"]').exists()).toBe(false)
    await wrapper.setProps({ state: {
      ...wrapper.props('state'), output: JSON.stringify({ images: [{ image_url: '/result.png' }] }),
    } })
    expect(wrapper.find('.compare').attributes('data-after')).toBe('/result.png')
    wrapper.unmount()
  })

  it('selects on a single click and opens the full-window editor only on double-click', async () => {
    const { wrapper, selectNode } = renderPainter()
    await wrapper.find('.painter-stage__preview').trigger('pointerdown', { button: 0 })
    expect(selectNode).toHaveBeenCalledOnce()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    await wrapper.find('.painter-stage__preview').trigger('dblclick')
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="mask-canvas"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('saves on close, keeps the canvas for reopening, and unregisters the pre-run commit', async () => {
    const { wrapper, registerPreRun, unregister } = renderPainter()
    await wrapper.find('.painter-stage__preview').trigger('dblclick')
    const canvas = document.querySelector('canvas')
    ;(document.querySelector('.painter-mask-dialog__close') as HTMLButtonElement).click()
    await flushPromises()
    expect(commitMask).toHaveBeenCalledOnce()
    expect((document.querySelector('[role="dialog"]') as HTMLElement).style.display).toBe('none')
    await wrapper.find('.painter-stage__preview').trigger('dblclick')
    expect(document.querySelector('canvas')).toBe(canvas)
    await (registerPreRun.mock.calls[0] as unknown as [() => Promise<void>])[0]()
    expect(commitMask).toHaveBeenCalledTimes(2)
    wrapper.unmount()
    expect(unregister).toHaveBeenCalledOnce()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('keeps the editor and unsaved canvas open when saving fails', async () => {
    const { wrapper } = renderPainter()
    await wrapper.find('.painter-stage__preview').trigger('dblclick')
    commitMask.mockRejectedValueOnce(new Error('upload failed'))
    ;(document.querySelector('.painter-mask-dialog__close') as HTMLButtonElement).click()
    await flushPromises()
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Could not save')
    expect((document.querySelector('[role="dialog"]') as HTMLElement).style.display).not.toBe('none')
    wrapper.unmount()
  })
})
