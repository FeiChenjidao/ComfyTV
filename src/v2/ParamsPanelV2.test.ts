import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { makeI18n } from '@/__tests__/renderHelpers'
import ComfyTVSelect from '@/components/widgets/ComfyTVSelect.vue'
import ParamsPanelV2 from './ParamsPanelV2.vue'

const mocks = vi.hoisted(() => ({ config: vi.fn(), info: vi.fn() }))
vi.mock('@/api', () => ({ fetchWorkflowConfig: mocks.config }))
vi.mock('@/composables/stages/useWorkflowValidator', () => ({ loadWorkflowInfo: mocks.info }))

describe('provider model parameters', () => {
  it.each([
    ['text', 'gpt-6.2-sol', ['gpt-6.2-sol', 'gpt-6.2-astra']],
    ['cutout', 'RMBG3', ['RMBG2', 'RMBG3']],
  ])('uses %s workflow enums/defaults and persists edits without a native widget', async (kind, model, options) => {
    mocks.config.mockResolvedValue({ exposed_widgets: [{
      node_id: '1', widget_name: 'model', widget_type: 'COMBO',
      widget_props: { values: options }, stage_binding: 'option:model',
      override_value: model, current_value: model,
    }] })
    mocks.info.mockResolvedValue({ [kind]: { Test: { uses_options: { model: true } } } })
    const node: any = {
      widgets: [
        { name: 'workflow', value: 'Test' },
        { name: 'custom_params', type: 'string', value: '{"items":[{"key":"unrelated","value":123}]}', callback: vi.fn() },
      ], setDirtyCanvas: vi.fn(),
    }
    const wrapper = mount(ParamsPanelV2, {
      props: { getNode: () => node, workflowKind: kind, boundOnly: true },
      global: { plugins: [makeI18n()] },
    })
    try {
      await flushPromises()
      await wrapper.get('.v2-params__toggle').trigger('click')
      expect(wrapper.get('.v2-params__label').text()).toBe('Model')
      const select = wrapper.getComponent(ComfyTVSelect)
      expect(select.props('options')).toEqual(options)
      expect(select.props('modelValue')).toBe(model)
      select.vm.$emit('update:model-value', options[0])
      await flushPromises()
      expect(JSON.parse(node.widgets[1].value).items).toEqual([
        { key: 'unrelated', value: 123 }, { key: 'model', value: options[0] },
      ])
      // A stale saved selection must be repaired before it reaches the runner.
      node.widgets[1].value = '{"items":[{"key":"model","value":"obsolete"}]}'
      await flushPromises()
      expect(JSON.parse(node.widgets[1].value).items).toEqual([{ key: 'model', value: model }])
    } finally { wrapper.unmount() }
  })
})
