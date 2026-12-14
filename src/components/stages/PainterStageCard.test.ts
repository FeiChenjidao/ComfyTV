import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { makeI18n } from '@/__tests__/renderHelpers'
import { app, type LGraphNode } from '@/lib/comfyApp'
import { openNativeMaskEditor, saveNativeMask } from '@/composables/widgets/nativeMaskEditor'
import type { StageState } from '@/stores/stageStore'
import PainterStageCard from './PainterStageCard.vue'

vi.mock('@/composables/widgets/nativeMaskEditor', () => ({
  openNativeMaskEditor: vi.fn(async () => {}),
  saveNativeMask: vi.fn(),
}))
const open = vi.mocked(openNativeMaskEditor)

function renderPainter(comfyClass = 'ComfyTV.InpaintStage') {
  const unregister = vi.fn()
  const registerPreRun = vi.fn((_hook: () => Promise<void>) => unregister)
  const selectNode = vi.fn()
  ;(app as any).canvas.selectNode = selectNode
  ;(app.api as any).apiURL = (url: string) => url
  const state = {
    output: null,
    inputs: [{ slot: 'image', type: 'COMFYTV_IMAGE', source: 'upstream', content: '/view?filename=source.png' }],
  } as StageState
  const node = { comfyClass, selected: false, properties: {}, widgets: [{ name: 'mask_data', value: '' }],
    __comfytvStageApi: { registerPreRun } } as unknown as LGraphNode
  const wrapper = mount(PainterStageCard, {
    props: { node, state, compact: true, onRunRequest: vi.fn(), onCancelRequest: vi.fn(), onDisconnect: vi.fn(), onAction: vi.fn() },
    global: { plugins: [makeI18n()], stubs: {
      ImageCompare: { props: ['beforeImage', 'afterImage', 'comparisonEnabled'], template: '<div class="compare" :data-before="beforeImage" :data-after="afterImage" :data-enabled="comparisonEnabled" />' },
    } },
  })
  return { wrapper, registerPreRun, unregister, selectNode, node }
}

beforeEach(() => { vi.clearAllMocks() })

describe('PainterStageCard native mask editor', () => {
  it('selects on click and delegates double-click to the host editor', async () => {
    const { wrapper, selectNode } = renderPainter()
    const preview = wrapper.find('.painter-stage__preview')
    await preview.trigger('pointerdown', { button: 0 })
    expect(selectNode).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()
    await preview.trigger('dblclick')
    await flushPromises()
    expect(open).toHaveBeenCalledWith('/view?filename=source.png', '', undefined, expect.any(Function), 'inpaint')
    wrapper.unmount()
  })

  it('stores the stage mask separately from the editor image and compares it with the result', async () => {
    const { wrapper, registerPreRun, unregister, node } = renderPainter()
    const beforeRun = registerPreRun.mock.calls[0][0]
    await expect(beforeRun()).rejects.toThrow('Paint the editing area')
    await wrapper.find('.painter-stage__preview').trigger('dblclick')
    await flushPromises()
    const [, , , save] = open.mock.calls[0]
    save(Promise.resolve({ mask: 'cut.png [input]', editor: 'editor.png [input]', preview: '/view?filename=marked.png' }))
    await expect(beforeRun()).resolves.toBeUndefined()
    expect(node.widgets?.[0].value).toBe('cut.png [input]')
    await wrapper.setProps({ state: { ...wrapper.props('state'), output: JSON.stringify({ images: [{ image_url: '/result.png' }] }) } })
    expect(wrapper.find('.compare').attributes('data-before')).toBe('/view?filename=marked.png')
    expect(wrapper.find('.compare').attributes('data-after')).toBe('/result.png')
    await wrapper.find('.painter-stage__preview').trigger('dblclick')
    await flushPromises()
    expect(open).toHaveBeenLastCalledWith('/view?filename=source.png', 'cut.png [input]', 'editor.png [input]', expect.any(Function), 'inpaint')
    wrapper.unmount()
    expect(unregister).toHaveBeenCalledOnce()
  })

  it('keeps the stage mask when the editor save fails', async () => {
    const { wrapper, registerPreRun, node } = renderPainter()
    await wrapper.find('.painter-stage__preview').trigger('dblclick')
    await flushPromises()
    open.mock.calls[0][3](Promise.reject(new Error('upload failed')))
    await expect(registerPreRun.mock.calls[0][0]()).rejects.toThrow('upload failed')
    expect(node.widgets?.[0].value).toBe('')
    wrapper.unmount()
  })

  it('refreshes legacy erase coverage and enables comparison only on selection', async () => {
    const { wrapper, node, registerPreRun } = renderPainter('ComfyTV.EraseStage')
    node.properties.comfytv_painter_mask = {
      source: JSON.stringify(['output', '', 'source.png']), path: 'combined.png', editor: 'old.png',
    }
    vi.mocked(saveNativeMask).mockResolvedValue({ mask: 'mask-only.png', editor: 'old.png', preview: '' })
    await registerPreRun.mock.calls[0][0]()
    expect(saveNativeMask).toHaveBeenCalledWith('/view?filename=source.png', 'old.png', 'erase')
    expect(node.widgets?.[0].value).toBe('mask-only.png')
    expect(wrapper.find('.compare').attributes('data-enabled')).toBe('false')
    node.selected = true
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.compare').attributes('data-enabled')).toBe('true')
    wrapper.unmount()
  })
})
