import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiSend = vi.fn(async () => ({ ok: true }))
vi.mock('@/api', () => ({
  fetchWorkflowConfig: vi.fn(),
  apiSend: (...a: unknown[]) => (apiSend as any)(...a),
  OkSchema: {},
}))
vi.mock('@/composables/stages/useWorkflowPrep', () => ({
  prepareWorkflow: vi.fn(async () => {}),
}))
vi.mock('@/composables/stages/workflowCombo', () => ({
  comboOptionsVersion: { value: 0 },
}))

import { fetchWorkflowConfig } from '@/api'
import { comboOptionsVersion } from '@/composables/stages/workflowCombo'
import { ASPECT_RATIOS_DEFAULT, RESOLUTIONS } from '@/utils/sizing'
import {
  clearBoundOptionEnumsCache,
  defaultsFromExposedWidgets,
  enumsFromExposedWidgets,
  enumsFromWorkflowMeta,
  loadBoundOptionEnums,
  applyBoundOptionDefaults,
  syncBoundOptionEnums,
} from './boundOptionEnums'

describe('enumsFromExposedWidgets', () => {
  it('prefers option:* bindings over name matches', () => {
    const enums = enumsFromExposedWidgets([
      {
        widget_name: 'model.aspect_ratio',
        stage_binding: 'option:aspect_ratio',
        widget_type: 'COMBO',
        widget_props: { values: ['auto', '1:1'] },
      },
      {
        widget_name: 'other.aspect_ratio',
        stage_binding: null,
        widget_type: 'COMBO',
        widget_props: { values: ['21:9'] },
      },
      {
        widget_name: 'model.resolution',
        stage_binding: 'option:resolution',
        widget_type: 'COMBO',
        widget_props: { values: ['1K', '2K', '4K'] },
      },
    ])
    expect(enums).toEqual({
      aspect_ratio: ['auto', '1:1'],
      resolution: ['1K', '2K', '4K'],
    })
  })

  it('falls back to leaf widget names when unbound (Nano Banana model.*)', () => {
    const enums = enumsFromExposedWidgets([
      {
        widget_name: 'model.aspect_ratio',
        stage_binding: null,
        widget_type: 'COMBO',
        widget_props: { values: ['auto', '1:4', '16:9'] },
      },
      {
        widget_name: 'model.resolution',
        stage_binding: null,
        widget_type: 'COMBO',
        widget_props: { values: ['1K', '2K'] },
      },
    ])
    expect(enums.aspect_ratio).toEqual(['auto', '1:4', '16:9'])
    expect(enums.resolution).toEqual(['1K', '2K'])
  })

  it('picks Tripo / Rodin Gen-2.5 COMBO leaves for Model3D Stage', () => {
    const enums = enumsFromExposedWidgets([
      {
        widget_name: 'texture_quality',
        stage_binding: null,
        widget_type: 'COMBO',
        widget_props: { values: ['standard', 'detailed', 'extreme'] },
      },
      {
        widget_name: 'Material_Type',
        stage_binding: 'option:material',
        widget_type: 'COMBO',
        widget_props: { values: ['PBR', 'Shaded'] },
      },
      {
        widget_name: 'mode',
        stage_binding: null,
        widget_type: 'COMBO',
        widget_props: { values: ['Regular', 'Fast', 'Extreme-High'] },
      },
      {
        widget_name: 'mode.polygon_count',
        stage_binding: null,
        widget_type: 'COMBO',
        widget_props: { values: ['Default', '18K-Quad', '1M-Triangle'] },
      },
    ])
    expect(enums.texture_quality).toEqual(['standard', 'detailed', 'extreme'])
    expect(enums.material).toEqual(['PBR', 'Shaded'])
    expect(enums.mode).toEqual(['Regular', 'Fast', 'Extreme-High'])
    expect(enums.polygon_count).toEqual(['Default', '18K-Quad', '1M-Triangle'])
  })

  it('includes any bound option:* COMBO, not only the whitelist', () => {
    const enums = enumsFromExposedWidgets([
      {
        widget_name: 'foo.custom_quality',
        stage_binding: 'option:custom_quality',
        widget_type: 'COMBO',
        widget_props: { values: ['low', 'high'] },
      },
    ])
    expect(enums.custom_quality).toEqual(['low', 'high'])
  })

  it('maps aliased leaves (target_resolution / scale_factor) onto Stage scale', () => {
    const enums = enumsFromExposedWidgets(
      [{
        widget_name: 'target_resolution',
        stage_binding: null,
        widget_type: 'COMBO',
        widget_props: { values: ['2K', '4K', '8K'] },
      }],
      ['scale'],
    )
    expect(enums.scale).toEqual(['2K', '4K', '8K'])
  })
})

describe('enumsFromWorkflowMeta', () => {
  it('uses canonical Stage values declared by the shipped workflow', () => {
    expect(enumsFromWorkflowMeta({
      option_enums: {
        mode: ['\u6587\u751f\u89c6\u9891', '\u56fe\u751f\u89c6\u9891'],
        resolution: ['480P', '720P', '1080P', '4K'],
        aspect_ratio: ['auto', '16:9'],
        ignored: ['x'],
      },
    })).toEqual({
      mode: ['\u6587\u751f\u89c6\u9891', '\u56fe\u751f\u89c6\u9891'],
      resolution: ['480P', '720P', '1080P', '4K'],
      aspect_ratio: ['auto', '16:9'],
    })
  })
})

describe('syncBoundOptionEnums', () => {
  beforeEach(() => {
    clearBoundOptionEnumsCache()
    comboOptionsVersion.value = 0
    vi.mocked(fetchWorkflowConfig).mockReset()
    apiSend.mockClear()
  })

  it('preserves Meshy 7.5 through provider enum sync and Stage fallback', async () => {
    vi.mocked(fetchWorkflowConfig).mockResolvedValue({
      exposed_widgets: [{
        widget_name: 'model',
        stage_binding: 'option:model_version',
        widget_type: 'COMBO',
        widget_props: { values: ['meshy-7.5', 'meshy-7.1', 'latest'] },
      }],
    } as any)
    const modelVersion = {
      name: 'model_version', type: 'combo', value: 'meshy-7.5',
      options: { values: ['meshy-7.1'] }, callback: vi.fn(),
    }
    const node: any = { widgets: [modelVersion] }

    await syncBoundOptionEnums(node, 'model', 'Meshy')
    expect(modelVersion.options.values).toEqual(['meshy-7.5', 'meshy-7.1', 'latest'])
    expect(modelVersion.value).toBe('meshy-7.5')

    await syncBoundOptionEnums(node, 'model', '')
    expect(modelVersion.options.values).toContain('meshy-7.5')
    expect(modelVersion.value).toBe('meshy-7.5')
    expect(modelVersion.callback).not.toHaveBeenCalled()
  })

  it('defaults Meshy to 7.5 on workflow selection and keeps saved 7.1 on restoration', async () => {
    vi.mocked(fetchWorkflowConfig).mockResolvedValue({
      exposed_widgets: [{
        widget_name: 'model',
        stage_binding: 'option:model_version',
        widget_type: 'COMBO',
        widget_props: { values: ['meshy-7.5', 'meshy-7.1', 'latest'] },
        override_value: 'meshy-7.5',
      }],
    } as any)
    const modelVersion = {
      name: 'model_version', type: 'combo', value: 'v3.5-20261108',
      options: { values: ['v3.5-20261108'] }, callback: vi.fn(),
    }
    const node: any = { widgets: [modelVersion] }

    await syncBoundOptionEnums(node, 'model', 'Meshy', { applyDefaults: 'all' })
    expect(modelVersion.value).toBe('meshy-7.5')

    modelVersion.value = 'meshy-7.1'
    await syncBoundOptionEnums(node, 'model', 'Meshy', { applyDefaults: 'empty' })
    expect(modelVersion.value).toBe('meshy-7.1')
  })

  it('lets workflow meta override provider-specific combo casing', async () => {
    vi.mocked(fetchWorkflowConfig).mockResolvedValue({
      id: 12,
      meta: {
        option_enums: {
          mode: ['\u6587\u751f\u89c6\u9891', '\u56fe\u751f\u89c6\u9891', '\u9996\u5c3e\u5e27'],
          resolution: ['480P', '720P', '1080P', '4K'],
        },
      },
      exposed_widgets: [{
        node_id: '2',
        widget_name: 'model.resolution',
        stage_binding: 'option:resolution',
        widget_type: 'COMBO',
        widget_props: { values: ['480p', '720p', '1080p', '4k'] },
      }],
    } as any)

    const node: any = {
      widgets: [
        { name: 'workflow', type: 'combo', value: 'Seedance 2.5 Official', options: { values: [] } },
        { name: 'mode', type: 'combo', value: '\u9996\u5c3e\u5e27', options: { values: ['\u6587\u751f\u89c6\u9891', '\u56fe\u751f\u89c6\u9891', '\u9996\u5c3e\u5e27'] }, callback: vi.fn() },
        { name: 'resolution', type: 'combo', value: '720P', options: { values: [...RESOLUTIONS] }, callback: vi.fn() },
      ],
    }

    await syncBoundOptionEnums(node, 'video', 'Seedance 2.5 Official')
    expect(node.widgets[1].options.values).toEqual(['\u6587\u751f\u89c6\u9891', '\u56fe\u751f\u89c6\u9891', '\u9996\u5c3e\u5e27'])
    expect(node.widgets[1].value).toBe('\u9996\u5c3e\u5e27')
    expect(node.widgets[2].options.values).toEqual(['480P', '720P', '1080P', '4K'])
    expect(node.widgets[2].value).toBe('720P')
  })

  it('patches Stage combo lists from unbound model.* widgets and auto-binds', async () => {
    vi.mocked(fetchWorkflowConfig)
      .mockResolvedValueOnce({
        id: 9,
        exposed_widgets: [
          {
            node_id: '1',
            widget_name: 'model.aspect_ratio',
            stage_binding: null,
            widget_type: 'COMBO',
            widget_props: { values: ['auto', '16:9'] },
          },
          {
            node_id: '1',
            widget_name: 'model.resolution',
            stage_binding: null,
            widget_type: 'COMBO',
            widget_props: { values: ['1K', '2K'] },
          },
        ],
      } as any)
      .mockResolvedValueOnce({
        id: 9,
        exposed_widgets: [
          {
            node_id: '1',
            widget_name: 'model.aspect_ratio',
            stage_binding: 'option:aspect_ratio',
            widget_type: 'COMBO',
            widget_props: { values: ['auto', '16:9'] },
          },
          {
            node_id: '1',
            widget_name: 'model.resolution',
            stage_binding: 'option:resolution',
            widget_type: 'COMBO',
            widget_props: { values: ['1K', '2K'] },
          },
        ],
      } as any)

    const node: any = {
      widgets: [
        { name: 'aspect_ratio', type: 'combo', value: '1:1', options: { values: [...ASPECT_RATIOS_DEFAULT] }, callback: vi.fn() },
        { name: 'resolution', type: 'combo', value: '1080P', options: { values: [...RESOLUTIONS] }, callback: vi.fn() },
      ],
    }

    await syncBoundOptionEnums(node, 'image', 'NanoBanana 2.1')
    expect(apiSend).toHaveBeenCalled()
    expect(node.widgets[0].options.values).toEqual(['auto', '16:9'])
    expect(node.widgets[0].value).toBe('auto')
    expect(node.widgets[1].options.values).toEqual(['1K', '2K'])
    expect(node.widgets[1].value).toBe('1K')
    expect(comboOptionsVersion.value).toBe(1)
  })

  it('removes the stale Tripo P2 branch-selector binding instead of using P2 as model_version', async () => {
    vi.mocked(fetchWorkflowConfig)
      .mockResolvedValueOnce({
        id: 10,
        exposed_widgets: [{
          node_id: '47',
          widget_name: 'model',
          stage_binding: 'option:model_version',
          widget_type: 'COMBO',
          widget_props: { values: ['P2'], dynamic_branches: { P2: ['model.image'] } },
          current_value: 'P2',
        }],
      } as any)
      .mockResolvedValueOnce({
        id: 10,
        exposed_widgets: [{
          node_id: '47',
          widget_name: 'model',
          stage_binding: null,
          widget_type: 'COMBO',
          widget_props: { values: ['P2'], dynamic_branches: { P2: ['model.image'] } },
          current_value: 'P2',
        }],
      } as any)

    const node: any = {
      widgets: [
        { name: 'workflow', value: 'Tripo P2' },
        { name: 'model_version', type: 'combo', value: 'P2', options: { values: ['P2'] }, callback: vi.fn() },
      ],
    }

    await syncBoundOptionEnums(node, 'model', 'Tripo P2')

    expect(apiSend).toHaveBeenCalledWith(
      '/comfytv/workflows/config/binding',
      'DELETE',
      expect.anything(),
      { workflow_id: 10, node_id: '47', input_name: 'model' },
    )
    expect(node.widgets[1].options.values).not.toContain('P2')
    expect(node.widgets[1].value).toBe('v3.5-20261108')
  })

  it('restores Stage combo lists when the workflow has no matching COMBOs', async () => {
    vi.mocked(fetchWorkflowConfig).mockResolvedValueOnce({
      id: 1,
      exposed_widgets: [],
    } as any)

    const node: any = {
      widgets: [
        { name: 'aspect_ratio', type: 'combo', value: 'auto', options: { values: ['auto', '1:1'] }, callback: vi.fn() },
        { name: 'resolution', type: 'combo', value: '2K', options: { values: ['1K', '2K'] }, callback: vi.fn() },
      ],
    }

    await syncBoundOptionEnums(node, 'image', 'Local SD')
    expect(node.widgets[0].options.values).toEqual([...ASPECT_RATIOS_DEFAULT])
    expect(node.widgets[1].options.values).toEqual([...RESOLUTIONS])
  })

  it('repairs an invalid current value even when the fallback enum list is unchanged', async () => {
    vi.mocked(fetchWorkflowConfig).mockResolvedValueOnce({
      id: 1,
      exposed_widgets: [],
    } as any)

    const node: any = {
      widgets: [
        { name: 'resolution', type: 'combo', value: '1024x1024', options: { values: [...RESOLUTIONS] }, callback: vi.fn() },
      ],
    }

    await syncBoundOptionEnums(node, 'image', 'Local SD')
    expect(node.widgets[0].value).toBe(RESOLUTIONS[0])
    expect(node.widgets[0].callback).toHaveBeenCalledWith(RESOLUTIONS[0])
  })

  it('restores defaults when switching from a bound workflow to an unbound one', async () => {
    vi.mocked(fetchWorkflowConfig).mockImplementation(async (_kind, label) => label === 'Nano'
      ? {
          id: 2,
          exposed_widgets: [{
            stage_binding: 'option:resolution',
            widget_type: 'COMBO',
            widget_props: { values: ['1K', '2K'] },
          }],
        } as any
      : { id: 3, exposed_widgets: [] } as any)

    const node: any = {
      widgets: [
        { name: 'workflow', value: 'Nano' },
        { name: 'resolution', type: 'combo', value: '1K', options: { values: [...RESOLUTIONS] }, callback: vi.fn() },
      ],
    }

    await syncBoundOptionEnums(node, 'image', 'Nano')
    expect(node.widgets[1].options.values).toEqual(['1K', '2K'])
    node.widgets[0].value = 'GPT'
    await syncBoundOptionEnums(node, 'image', 'GPT')
    expect(node.widgets[1].options.values).toEqual([...RESOLUTIONS])
  })

  it('syncs Stage scale from bound target_resolution (2K/4K/8K)', async () => {
    vi.mocked(fetchWorkflowConfig).mockResolvedValue({
      id: 3,
      exposed_widgets: [{
        node_id: '18',
        widget_name: 'target_resolution',
        stage_binding: 'option:scale',
        widget_type: 'COMBO',
        widget_props: { values: ['2K', '4K', '8K'] },
      }],
    } as any)

    const node: any = {
      widgets: [
        { name: 'scale', type: 'combo', value: '2x', options: { values: ['2x', '4x'] }, callback: vi.fn() },
      ],
    }

    await syncBoundOptionEnums(node, 'upscale', 'WaveSpeed')
    expect(node.widgets[0].options.values).toEqual(['2K', '4K', '8K'])
    expect(node.widgets[0].value).toBe('2K')
  })

  it('caches per kind/label until cleared', async () => {
    vi.mocked(fetchWorkflowConfig).mockResolvedValue({
      id: 1,
      exposed_widgets: [{
        node_id: '1',
        widget_name: 'model.resolution',
        stage_binding: 'option:resolution',
        widget_type: 'COMBO',
        widget_props: { values: ['1K'] },
      }],
    } as any)

    await loadBoundOptionEnums('image', 'A')
    await loadBoundOptionEnums('image', 'A')
    expect(fetchWorkflowConfig).toHaveBeenCalledTimes(1)
    clearBoundOptionEnumsCache('image', 'A')
    await loadBoundOptionEnums('image', 'A')
    expect(fetchWorkflowConfig).toHaveBeenCalledTimes(2)
  })
})

describe('defaultsFromExposedWidgets / applyBoundOptionDefaults', () => {
  it('reads option:* override_value as panel defaults', () => {
    expect(defaultsFromExposedWidgets([
      { stage_binding: 'option:aspect_ratio', override_value: '16:9' },
      { stage_binding: 'option:seed', override_value: '42' },
      { stage_binding: 'literal:x', override_value: 'nope' },
      { stage_binding: 'option:empty', override_value: '' },
    ])).toEqual({ aspect_ratio: '16:9', seed: '42' })
  })

  it('skips random_int31 and falls back to workflow current_value', () => {
    expect(defaultsFromExposedWidgets([
      { stage_binding: 'option:seed', override_value: 'random_int31', current_value: 0 },
      { stage_binding: 'option:topology', override_value: null, current_value: 'triangle' },
      { stage_binding: 'option:texture_resolution', override_value: '', current_value: '2k' },
    ])).toEqual({ seed: '0', topology: 'triangle', texture_resolution: '2k' })
  })

  it('replaces a stuck random_int31 seed widget in empty mode', () => {
    const node: any = {
      widgets: [
        { name: 'seed', type: 'number', value: 'random_int31', callback: vi.fn() },
      ],
    }
    applyBoundOptionDefaults(node, { seed: '0' }, 'empty')
    expect(node.widgets[0].value).toBe(0)
  })

  it('writes combo + number defaults onto Stage widgets', () => {
    const node: any = {
      widgets: [
        { name: 'aspect_ratio', type: 'combo', value: '1:1', options: { values: ['auto', '1:1', '16:9'] }, callback: vi.fn() },
        { name: 'seed', type: 'number', value: 0, callback: vi.fn() },
        { name: 'custom_params', type: 'string', value: '{"items":[]}', callback: vi.fn() },
      ],
    }
    applyBoundOptionDefaults(node, { aspect_ratio: '16:9', seed: '7', guidance: '3.5' }, 'all')
    expect(node.widgets[0].value).toBe('16:9')
    expect(node.widgets[1].value).toBe(7)
    expect(JSON.parse(node.widgets[2].value)).toEqual({ items: [{ key: 'guidance', value: '3.5' }] })
  })

  it('empty mode keeps user-edited values', () => {
    const node: any = {
      widgets: [
        { name: 'aspect_ratio', type: 'combo', value: '1:1', options: { values: ['1:1', '16:9'] }, callback: vi.fn() },
      ],
    }
    applyBoundOptionDefaults(node, { aspect_ratio: '16:9' }, 'empty')
    expect(node.widgets[0].value).toBe('1:1')
  })

  it('applies override_value onto the panel when selecting a workflow', async () => {
    vi.mocked(fetchWorkflowConfig).mockResolvedValue({
      id: 4,
      exposed_widgets: [{
        node_id: '1',
        widget_name: 'model.aspect_ratio',
        stage_binding: 'option:aspect_ratio',
        widget_type: 'COMBO',
        widget_props: { values: ['auto', '1:1', '16:9'] },
        override_value: '16:9',
      }],
    } as any)

    const node: any = {
      widgets: [
        { name: 'aspect_ratio', type: 'combo', value: '1:1', options: { values: [...ASPECT_RATIOS_DEFAULT] }, callback: vi.fn() },
      ],
    }
    await syncBoundOptionEnums(node, 'image', 'NanoBanana 2.1', { applyDefaults: 'all' })
    expect(node.widgets[0].options.values).toEqual(['auto', '1:1', '16:9'])
    expect(node.widgets[0].value).toBe('16:9')
  })
})
