import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import { makeI18n } from '@/__tests__/renderHelpers'
import type { LGraphNode } from '@/lib/comfyApp'
import { app } from '@/lib/comfyApp'
import type { StageState } from '@/stores/stageStore'
import ModelUVPreviewV2 from './ModelUVPreviewV2.vue'

vi.mock('@/composables/useLightbox', () => ({ openLightbox: vi.fn() }))
enableAutoUnmount(afterEach)

function fixture() {
  const state = reactive<StageState>({
    kind: 'model', variant: 'generator', outputType: 'COMFYTV_MODEL',
    output: null, outputs: [null, null], running: false, mainPrompt: '',
    inputs: [{ slot: 'model', type: 'COMFYTV_MODEL', source: 'upstream', content: '/source.glb' }],
  })
  const wrapper = mount(ModelUVPreviewV2, {
    props: { node: { id: 7 } as LGraphNode, state, hint: 'Connect a model' },
    global: {
      plugins: [makeI18n()],
      stubs: {
        MediaPreviewV2: { props: ['url'], template: '<div class="model-stub" :data-url="url" />' },
      },
    },
  })
  return { state, wrapper }
}

it('previews the input model, switches to the output atlas, and releases the model viewer', async () => {
  const { state, wrapper } = fixture()
  expect(wrapper.get('.model-stub').attributes('data-url')).toBe('/source.glb')
  expect(wrapper.get('button:disabled').text()).toBe('UV atlas')
  state.output = '/result.fbx'
  state.outputs = ['/result.fbx', '/atlas.png']
  await wrapper.vm.$nextTick()
  expect(wrapper.get('.model-stub').attributes('data-url')).toBe('/result.fbx')
  await wrapper.findAll('button').find(button => button.text() === 'UV atlas')!.trigger('click')
  expect(wrapper.find('.model-stub').exists()).toBe(false)
  expect(wrapper.get('img').attributes('src')).toBe('/atlas.png')
  expect(wrapper.get('a[download]').attributes('href')).toBe('/atlas.png')
  await wrapper.findAll('button').find(button => button.text() === 'Model')!.trigger('click')
  expect(wrapper.get('.model-stub').attributes('data-url')).toBe('/result.fbx')
})

it('resolves atlas URLs through the active server and falls back when outputs are cleared', async () => {
  const api = (app as any).api
  const previous = api.fileURL
  api.fileURL = (url: string) => '/server' + url
  try {
    const { state, wrapper } = fixture()
    state.output = '/result.glb'
    state.outputs = ['/result.glb', '/atlas.png']
    await wrapper.vm.$nextTick()
    await wrapper.findAll('button').find(button => button.text() === 'UV atlas')!.trigger('click')
    expect(wrapper.get('img').attributes('src')).toBe('/server/atlas.png')
    state.output = null
    state.outputs = [null, null]
    await wrapper.vm.$nextTick()
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('.model-stub').attributes('data-url')).toBe('/source.glb')
  } finally {
    api.fileURL = previous
  }
})
