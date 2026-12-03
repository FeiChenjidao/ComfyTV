import { createTestingPinia } from '@pinia/testing'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import { makeI18n } from '@/__tests__/renderHelpers'

const mocks = vi.hoisted(() => ({
  fetchWorkflowConfig: vi.fn(),
  loadWorkflowInfo: vi.fn(),
  table: { image: [] as unknown[], video: [], audio: [] },
}))
vi.mock('@/api', () => ({ fetchWorkflowConfig: mocks.fetchWorkflowConfig }))
vi.mock('@/composables/stages/useWorkflowValidator', () => ({
  loadWorkflowInfo: mocks.loadWorkflowInfo,
}))
vi.mock('@/composables/stages/mediaOrder', () => ({
  currentMediaTable: () => mocks.table,
  subscribeMediaTable: () => () => {},
}))
vi.mock('@/composables/stages/mediaOrderSync', () => ({ mediaEntryUrl: () => '/image.png' }))

import { boundOptionMetaFromConfig, inactiveImageBranchNodes } from '@/composables/stages/useBoundOptionMeta'
import ComfyTVNumber from '@/components/widgets/ComfyTVNumber.vue'
import ComfyTVSelect from '@/components/widgets/ComfyTVSelect.vue'

import TripoOptionsV2 from './TripoOptionsV2.vue'

function row(
  name: string, key: string | null, type: string, props: Record<string, unknown> = {},
  current: unknown = null, node = '1',
) {
  return {
    node_id: node, widget_name: name, widget_type: type, widget_props: props,
    stage_binding: key?.startsWith('literal:') ? key : key ? `option:${key}` : null,
    current_value: current,
  }
}

const rodin = [
  row('mode', 'mode', 'COMBO', { values: ['Regular', 'Fast', 'Extreme-High'] }, 'Extreme-High'),
  row('mode.tier', 'tier', 'COMBO', {
    values: ['Gen-2.5-Low', 'Gen-2.5-High', 'Gen-2.5-Extreme-Low'],
    dynamic_parent: 'mode', dynamic_when: ['Regular', 'Fast'],
    dynamic_options: {
      Regular: { type: 'COMBO', values: ['Gen-2.5-Low', 'Gen-2.5-High'], default: 'Gen-2.5-High' },
      Fast: { type: 'COMBO', values: ['Gen-2.5-Extreme-Low', 'Gen-2.5-Low'], default: 'Gen-2.5-Low' },
    },
  }),
  row('mode.mesh_faces', 'mesh_faces', 'INT', {
    min: 1_000, max: 2_000_000, dynamic_parent: 'mode', dynamic_when: ['Fast', 'Extreme-High'],
    dynamic_options: {
      Fast: { type: 'INT', min: 1_000, max: 20_000, default: 20_000 },
      'Extreme-High': { type: 'INT', min: 20_000, max: 2_000_000, default: 1_000_000 },
    },
  }, 2_000_000),
  row('mode.is_micro', 'is_micro', 'BOOLEAN', {
    default: false, dynamic_parent: 'mode', dynamic_when: ['Extreme-High'],
  }, true),
  row('seed', 'seed', 'INT', { min: 0, max: 65535 }, 0),
]

const meshy = [
  row('should_texture', 'texture', 'COMBO', { values: ['true', 'false'] }, 'true'),
  row('should_texture.enable_pbr', 'pbr', 'BOOLEAN', {
    dynamic_parent: 'should_texture', dynamic_when: ['true'],
  }, true),
  row('pose_mode', 'pose_mode', 'COMBO', { values: ['', 'A-pose', 'T-pose'] }, ''),
]

function keysOf(rows: ReturnType<typeof row>[]) {
  return new Set(rows.flatMap(w => w.stage_binding?.startsWith('option:') ? [w.stage_binding.slice(7)] : []))
}

const wrappers: VueWrapper[] = []
async function panel(rows: ReturnType<typeof row>[], widgets: any[] = []) {
  const keys = keysOf(rows)
  mocks.fetchWorkflowConfig.mockResolvedValue({ exposed_widgets: rows })
  mocks.loadWorkflowInfo.mockResolvedValue({
    model: { Test: { uses_options: Object.fromEntries([...keys].map(key => [key, true])) } },
  })
  const node: any = {
    widgets: [
      { name: 'workflow', value: 'Test' },
      { name: 'custom_params', type: 'string', value: '{"items":[]}', callback: vi.fn() },
      ...widgets,
    ],
    setDirtyCanvas: vi.fn(),
  }
  const wrapper = mount(TripoOptionsV2, {
    props: { getNode: () => node },
    global: {
      plugins: [makeI18n(), createTestingPinia()],
      stubs: {
        ComfyTVPopover: { template: '<div><slot name="trigger" /><slot /></div>' },
      },
    },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return { wrapper, node, widget: (name: string) => node.widgets.find((w: any) => w.name === name) }
}

const customValues = (node: any) => Object.fromEntries(
  JSON.parse(node.widgets.find((w: any) => w.name === 'custom_params').value).items
    .map((it: any) => [it.key, it.value]),
)

describe('model workflow metadata', () => {
  it('resolves P2 children through the pinned unbound parent', () => {
    const config = { exposed_widgets: [
      row('model', 'literal:P2', 'COMBO', { values: ['P2'] }, 'P2'),
      row('model.texture', 'texture_quality', 'COMBO', {
        values: ['standard', 'detailed', 'extreme', 'none'],
        dynamic_parent: 'model', dynamic_when: ['P2'],
      }, 'extreme'),
    ] }
    const meta = boundOptionMetaFromConfig(config, new Set(['texture_quality']))
    expect(meta.get('texture_quality')?.options).toContain('none')
    expect(meta.has('model_version')).toBe(false)
  })

  it('uses each Rodin branch range and enum without unioning inactive values', () => {
    const state: Record<string, unknown> = { mode: 'Fast' }
    const get = () => boundOptionMetaFromConfig({ exposed_widgets: rodin }, keysOf(rodin), key => state[key])
    expect(get().get('mesh_faces')).toMatchObject({ min: 1_000, max: 20_000, precision: 0 })
    expect(get().has('is_micro')).toBe(false)
    state.mode = 'Extreme-High'
    expect(get().get('mesh_faces')).toMatchObject({ min: 20_000, max: 2_000_000 })
    expect(get().has('tier')).toBe(false)
    state.mode = 'Regular'
    expect(get().get('tier')?.options).toEqual(['Gen-2.5-Low', 'Gen-2.5-High'])
    expect(get().has('mesh_faces')).toBe(false)
  })

  it('maps DynamicCombo parents using node id and binding aliases', () => {
    const state = { texture: false }
    const meta = boundOptionMetaFromConfig({ exposed_widgets: meshy }, keysOf(meshy), key => (state as any)[key])
    expect(meta.has('texture')).toBe(true)
    expect(meta.has('pbr')).toBe(false)
  })

  it('filters single-only controls when side images select the multiview node', () => {
    const config = {
      exposed_widgets: [
        row('ultra_resolution', 'ultra_resolution', 'COMBO', { values: ['2k', '4k'] }, '4k', 'single'),
        row('model', 'model_version', 'COMBO', { values: ['meshy-7.1'] }, 'meshy-7.1', 'multi'),
      ],
      prune_when_missing: [
        { when: 'upstream_image:none[1,2,3]', drop_nodes: ['multi'] },
        { when: 'upstream_image:any[1,2,3]', drop_nodes: ['single'] },
      ],
    }
    const keys = new Set(['ultra_resolution', 'model_version'])
    expect(boundOptionMetaFromConfig(config, keys, undefined, new Set([0, 4])).has('ultra_resolution')).toBe(true)
    expect(boundOptionMetaFromConfig(config, keys, undefined, new Set([0, 3])).has('ultra_resolution')).toBe(false)
    expect(inactiveImageBranchNodes(config, new Set([0, 4]))).toEqual(new Set(['multi']))
  })

  it('supports nested dynamic parents and preserves float controls', () => {
    const rows = [
      row('model', 'literal:P2', 'COMBO', { values: ['P2'] }, 'P2'),
      row('model.texture', 'texture', 'COMBO', {
        values: ['true', 'false'], dynamic_parent: 'model', dynamic_when: ['P2'],
      }, 'true'),
      row('model.texture.strength', 'strength', 'FLOAT', {
        default: 0.25, min: 0, max: 1, step: 0.01,
        dynamic_parent: 'model.texture', dynamic_when: ['true'],
      }),
    ]
    const meta = boundOptionMetaFromConfig({ exposed_widgets: rows }, keysOf(rows))
    expect(meta.get('strength')).toMatchObject({ control: 'number', defaultValue: '0.25', step: 0.01 })
    expect(meta.get('strength')?.precision).toBeUndefined()
  })
})

describe('TripoOptionsV2', () => {
  beforeEach(() => { vi.clearAllMocks() })
  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
    vi.restoreAllMocks()
  })

  it('shows Hunyuan 3.6 parameters and hides texture children in Geometry mode', async () => {
    const rows = [
      row('face_count', 'face_count', 'INT', { min: 1000, max: 2000000 }, 500000),
      row('generate_type', 'generate_type', 'COMBO', { values: ['Normal', 'Geometry'] }, 'Normal'),
      row('generate_type.texture_resolution', 'texture_resolution', 'COMBO', {
        values: ['2k', '4k', '8k'], dynamic_parent: 'generate_type', dynamic_when: ['Normal'],
      }, '8k'),
      row('generate_type.pbr', 'pbr', 'BOOLEAN', {
        dynamic_parent: 'generate_type', dynamic_when: ['Normal'],
      }, true),
      row('generate_type.bake_lighting', 'bake_lighting', 'BOOLEAN', {
        dynamic_parent: 'generate_type', dynamic_when: ['Normal'],
      }, false),
      row('style', 'style', 'COMBO', { values: ['none', 'cartoon', 'cyberpunk'] }, 'none'),
    ]
    const { wrapper, node } = await panel(rows, [
      { name: 'pbr', type: 'toggle', value: true },
      { name: 'face_limit', type: 'number', value: -1 },
      { name: 'model_version', type: 'combo', value: 'v3.5-20261108' },
    ])
    expect(wrapper.find('[data-option="model_version"]').exists()).toBe(false)
    expect(wrapper.find('[data-option="face_limit"]').exists()).toBe(false)
    const faces = wrapper.get('[data-option="face_count"]').getComponent(ComfyTVNumber)
    expect(faces.props()).toMatchObject({ min: 1000, max: 2000000, modelValue: 500000 })
    faces.vm.$emit('update:model-value', 9000000)
    expect(customValues(node).face_count).toBe(2000000)
    expect(wrapper.get('[data-option="bake_lighting"] .v2-tripo__label').text()).toBe('Bake lighting')
    await wrapper.get('[data-option="bake_lighting"] input').setValue(true)
    expect(customValues(node).bake_lighting).toBe(true)
    wrapper.get('[data-option="generate_type"]').getComponent(ComfyTVSelect).vm.$emit('update:model-value', 'Geometry')
    await flushPromises()
    for (const name of ['texture_resolution', 'pbr', 'bake_lighting']) {
      expect(wrapper.find(`[data-option="${name}"]`).exists()).toBe(false)
    }
    expect(customValues(node).generate_type).toBe('Geometry')
    expect(wrapper.find('[data-option="style"]').exists()).toBe(true)
  })

  it('exposes 3.5 input upscale, clears it on older models, and allows 5M faces', async () => {
    const rows = [
      row('model_version', 'model_version', 'COMBO', {
        values: ['v3.5-20261108', 'v3.1-20260211', 'v3.0-20250812'],
      }, 'v3.5-20261108'),
      row('upscale', 'upscale', 'BOOLEAN', { default: false }, false),
      row('face_limit', 'face_limit', 'INT', { min: -1, max: 5_000_000 }, -1),
    ]
    const { wrapper, node } = await panel(rows)
    expect(wrapper.get('[data-option="upscale"] .v2-tripo__label').text()).toBe('Upscale input image')
    await wrapper.get('[data-option="upscale"] input').setValue(true)
    expect(customValues(node).upscale).toBe(true)
    const faces = wrapper.get('[data-option="face_limit"]').getComponent(ComfyTVNumber)
    expect(faces.props('max')).toBe(5_000_000)
    faces.vm.$emit('update:model-value', 4_700_000)
    expect(customValues(node).face_limit).toBe(4_700_000)
    wrapper.get('[data-option="model_version"]').getComponent(ComfyTVSelect)
      .vm.$emit('update:model-value', 'v3.1-20260211')
    await flushPromises()
    expect(wrapper.find('[data-option="upscale"]').exists()).toBe(false)
    expect(customValues(node).upscale).toBe(false)
  })

  it.each([false, true])('clears incompatible 3.5 topology values (native widgets: %s)', async native => {
    const rows = [
      row('model_version', 'model_version', 'COMBO', {
        values: ['v3.5-20261108', 'v3.1-20260211'],
      }, 'v3.5-20261108'),
      row('quad', 'quad', 'BOOLEAN', { default: true }, true),
      row('smart_low_poly', 'smart_low_poly', 'BOOLEAN', { default: true }, true),
      row('pbr', 'pbr', 'BOOLEAN', { default: true }, true),
    ]
    const topology = ['quad', 'smart_low_poly']
    const { wrapper, node, widget } = await panel(rows, native
      ? topology.map(name => ({ name, type: 'toggle', value: true })) : [])
    const valueOf = (name: string) => native ? widget(name).value : customValues(node)[name]
    expect(wrapper.get('[role="note"]').text()).toContain('does not support quad or smart low-poly')
    for (const name of topology) {
      expect(wrapper.find(`[data-option="${name}"]`).exists()).toBe(false)
      expect(valueOf(name)).toBe(false)
    }
    expect(wrapper.find('[data-option="pbr"]').exists()).toBe(true)
    wrapper.get('[data-option="model_version"]').getComponent(ComfyTVSelect)
      .vm.$emit('update:model-value', 'v3.1-20260211')
    await flushPromises()
    expect(wrapper.find('[role="note"]').exists()).toBe(false)
    for (const name of topology) {
      await wrapper.get(`[data-option="${name}"] input`).setValue(true)
      expect(valueOf(name)).toBe(true)
    }
    wrapper.get('[data-option="model_version"]').getComponent(ComfyTVSelect)
      .vm.$emit('update:model-value', 'v3.5-20261108')
    await flushPromises()
    for (const name of topology) expect(valueOf(name)).toBe(false)
  })

  it('keeps P2 quad available despite an unused Stage model_version of 3.5', async () => {
    const { wrapper, widget } = await panel([
      row('model', 'literal:P2', 'COMBO', { values: ['P2'] }, 'P2'),
      row('model.quad', 'quad', 'BOOLEAN', {
        dynamic_parent: 'model', dynamic_when: ['P2'],
      }, true),
    ], [
      { name: 'model_version', type: 'combo', value: 'v3.5-20261108' },
      { name: 'quad', type: 'toggle', value: true },
    ])
    expect(wrapper.find('[data-option="quad"]').exists()).toBe(true)
    expect(widget('quad').value).toBe(true)
    expect(wrapper.find('[role="note"]').exists()).toBe(false)
  })

  it('keeps pinned Meshy symmetry out of the panel and labels the empty pose', async () => {
    const rows = [...meshy, row('symmetry_mode', 'literal:auto', 'COMBO', {
      values: ['auto', 'on', 'off'],
    }, 'auto')]
    const { wrapper, node } = await panel(rows)
    expect(wrapper.find('[data-option="symmetry_mode"]').exists()).toBe(false)
    const pose = wrapper.get('[data-option="pose_mode"]').getComponent(ComfyTVSelect)
    expect(pose.props('placeholder')).toBe('No specified pose')
    expect(pose.props('options')).toContainEqual({ value: '', label: 'No specified pose' })
    expect(customValues(node).pose_mode).toBe('')
    pose.vm.$emit('update:model-value', 'A-pose')
    await flushPromises()
    expect(customValues(node).pose_mode).toBe('A-pose')
  })

  it('renders P2 controls and writes no-texture to the Stage combo', async () => {
    const rows = [
      row('model', 'literal:P2', 'COMBO', { values: ['P2'] }, 'P2'),
      row('model.texture', 'texture_quality', 'COMBO', {
        values: ['standard', 'detailed', 'extreme', 'none'], dynamic_parent: 'model', dynamic_when: ['P2'],
      }, 'extreme'),
    ]
    const { wrapper, widget } = await panel(rows, [
      { name: 'texture_quality', type: 'combo', value: 'extreme' },
    ])
    const control = wrapper.get('[data-option="texture_quality"]').getComponent(ComfyTVSelect)
    expect(control.props('options')).toContain('none')
    control.vm.$emit('update:model-value', 'none')
    await flushPromises()
    expect(widget('texture_quality').value).toBe('none')
  })

  it('writes Meshy false as a boolean and hides the PBR branch', async () => {
    const { wrapper, widget } = await panel(meshy, [
      { name: 'texture', type: 'toggle', value: true },
      { name: 'pbr', type: 'toggle', value: true },
    ])
    expect(wrapper.find('[data-option="pbr"]').exists()).toBe(true)
    wrapper.get('[data-option="texture"]').getComponent(ComfyTVSelect).vm.$emit('update:model-value', 'false')
    await flushPromises()
    expect(widget('texture').value).toBe(false)
    expect(wrapper.find('[data-option="pbr"]').exists()).toBe(false)
    expect(customValues({ widgets: [widget('custom_params')] }).pose_mode).toBe('')
  })

  it('constrains saved Rodin face counts when switching to Fast', async () => {
    const { wrapper, node, widget } = await panel(rodin, [
      { name: 'mode', type: 'combo', value: 'Extreme-High' },
      { name: 'seed', type: 'number', value: 0 },
    ])
    expect(customValues(node).mesh_faces).toBe(2_000_000)
    wrapper.get('[data-option="mode"]').getComponent(ComfyTVSelect).vm.$emit('update:model-value', 'Fast')
    await flushPromises()
    expect(widget('mode').value).toBe('Fast')
    expect(customValues(node).mesh_faces).toBe(20_000)
    expect(wrapper.get('[data-option="mesh_faces"]').getComponent(ComfyTVNumber).props('max')).toBe(20_000)
    expect(wrapper.find('[data-option="is_micro"]').exists()).toBe(false)
  })

  it('generates Rodin seeds within 0..65535 including the upper bound', async () => {
    const { wrapper, widget } = await panel(rodin, [
      { name: 'mode', type: 'combo', value: 'Extreme-High' },
      { name: 'seed', type: 'number', value: 0, options: { max: 2 ** 64 - 1 } },
    ])
    vi.spyOn(Math, 'random').mockReturnValue(0.999999999)
    await wrapper.get('[data-option="seed"] .v2-tripo__seed-rand').trigger('click')
    expect(widget('seed').value).toBe(65535)
  })

  it('updates the texture seed independently and retains fractional values', async () => {
    const rows = [
      row('model_seed', 'seed', 'INT', { min: 0, max: 2147483647 }, 42),
      row('texture_seed', 'texture_seed', 'INT', { min: 0, max: 2147483647 }, 42),
      row('strength', 'strength', 'FLOAT', { min: 0, max: 1, step: 0.01 }, 0.25),
    ]
    const { wrapper, node, widget } = await panel(rows, [
      { name: 'seed', type: 'number', value: 123 },
    ])
    const strength = wrapper.get('[data-option="strength"]').getComponent(ComfyTVNumber)
    expect(strength.props('precision')).toBeUndefined()
    strength.vm.$emit('update:model-value', 0.375)
    wrapper.get('[data-option="texture_seed"]').getComponent(ComfyTVNumber).vm.$emit('update:model-value', 456)
    await flushPromises()
    expect(customValues(node)).toMatchObject({ texture_seed: 456, strength: 0.375 })
    expect(widget('seed').value).toBe(123)
    expect(wrapper.get('[data-option="texture_seed"] .v2-tripo__label').text()).toBe('Texture seed')
  })

  it('updates metadata when the current parent changes without refetching config', async () => {
    const state = reactive({ mode: 'Fast' })
    mocks.fetchWorkflowConfig.mockResolvedValue({ exposed_widgets: rodin })
    const meta = boundOptionMetaFromConfig({ exposed_widgets: rodin }, keysOf(rodin), key => (state as any)[key])
    expect(meta.get('mesh_faces')?.max).toBe(20_000)
  })
})
