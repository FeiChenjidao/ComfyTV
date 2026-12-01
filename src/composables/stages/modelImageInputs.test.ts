import { beforeEach, describe, expect, it, vi } from 'vitest'

const fetchWorkflowConfig = vi.fn()
vi.mock('@/api', () => ({
  fetchWorkflowConfig: (...args: unknown[]) => fetchWorkflowConfig(...args),
}))

let bindingsVersion = 0
vi.mock('@/stores/selectionStore', () => ({
  useSelectionStore: () => ({ bindingsVersion }),
}))

import {
  applyModelImageInputProfile,
  fetchModelImageInputProfileCached,
  modelImageInputLabel,
  modelImageInputProfileFromConfig,
} from './modelImageInputs'

const translate = (key: string, params?: Record<string, unknown>) => {
  const labels: Record<string, string> = {
    'stage.modelInput.front': '正',
    'stage.modelInput.left': '左',
    'stage.modelInput.back': '背',
    'stage.modelInput.right': '右',
    'stage.modelInput.extra': '辅',
  }
  if (key === 'stage.modelInput.reference') return `参考图 ${params?.n}`
  if (key === 'stage.modelInput.image') return `图片 ${params?.n}`
  return labels[key] ?? key
}

function binding(slot: number) {
  return {
    node_id: String(slot + 10),
    node_title: `image${slot}`,
    node_type: 'LoadImage',
    group_title: null,
    widget_name: 'image',
    widget_type: 'COMBO',
    widget_props: {},
    current_value: '',
    stage_binding: `upstream_image:annotated[${slot}]`,
    override_value: null,
    cast: null,
  }
}

beforeEach(() => {
  fetchWorkflowConfig.mockReset()
  bindingsVersion = 0
})

describe('modelImageInputProfileFromConfig', () => {
  it('keeps workflow-declared role order and actual bound slots', () => {
    const profile = modelImageInputProfileFromConfig({
      meta: { model_image_slots: ['front', 'left', 'back', 'right'] },
      exposed_widgets: [binding(3), binding(0), binding(2)],
    } as any)
    expect(profile).toEqual({
      roles: ['front', 'left', 'back', 'right'],
      boundSlots: [0, 2, 3],
      minImages: undefined,
      maxImages: undefined,
      operation: undefined,
      provider: undefined,
    })
  })

  it('reads the capability profile shipped with a provider workflow', () => {
    const profile = modelImageInputProfileFromConfig({
      meta: {
        model_image_slots: ['reference', 'reference', 'reference', 'reference', 'reference'],
        operation: 'generate',
        provider: 'rodin',
        input_profile: { min_images: 1, max_images: 5, supports_multiview: true },
      },
      exposed_widgets: [binding(0)],
    } as any)
    expect(profile).toMatchObject({
      minImages: 1, maxImages: 5, operation: 'generate', provider: 'rodin',
    })
  })

  it('prefers input_profile roles and preserves legacy configurations', () => {
    const profile = modelImageInputProfileFromConfig({
      meta: { input_profile: { slot_roles: ['reference'], max_images: null }, model_image_slots: ['front'] },
      exposed_widgets: [binding(0)],
    } as any)
    expect(profile.roles).toEqual(['reference'])
    expect(profile.maxImages).toBeUndefined()
  })
})

describe('modelImageInputLabel', () => {
  it('translates known roles and numbers generic references', () => {
    expect(modelImageInputLabel('front', 0, translate)).toBe('正')
    expect(modelImageInputLabel('reference', 4, translate)).toBe('参考图 5')
    expect(modelImageInputLabel(undefined, 2, translate)).toBe('图片 3')
    expect(modelImageInputLabel('custom view', 1, translate)).toBe('custom view')
  })
})

describe('applyModelImageInputProfile', () => {
  it('labels by semantic order and hides only unused unlinked sockets', () => {
    const inputs: Array<{
      name: string
      link: number | null
      label?: string
      hidden?: boolean
      localized_name?: string
    }> = [
      { name: 'images.image0', link: null },
      { name: 'images.image1', link: null },
      { name: 'images.image2', link: 12 },
      { name: 'images.image3', link: null },
      { name: 'main_prompt', link: null },
    ]
    const node = {
      inputs,
      setDirtyCanvas: vi.fn(),
    }
    applyModelImageInputProfile(node, {
      roles: ['front', 'left', 'back', 'right'],
      boundSlots: [0, 1],
    }, translate)
    expect(node.inputs.slice(0, 4).map(input => input.label)).toEqual(['正', '左', '背', '右'])
    expect(node.inputs.slice(0, 4).map(input => input.hidden)).toEqual([false, false, false, true])
    expect(node.inputs[4]).not.toHaveProperty('label')
    expect(node.setDirtyCanvas).toHaveBeenCalled()
  })

  it('hides sockets outside the provider profile even when the stage exposes five slots', () => {
    const inputs: Array<{ name: string; link: number | null; hidden?: boolean }> = [0, 1, 2, 3, 4].map(i => ({
      name: `images.image${i}`, link: null as number | null,
    }))
    applyModelImageInputProfile({ inputs, setDirtyCanvas: vi.fn() }, {
      roles: ['front', 'left', 'back', 'right'],
      boundSlots: [0, 1, 2, 3],
      maxImages: 4,
    }, translate)
    expect(inputs.map(input => input.hidden)).toEqual([false, false, false, false, true])
    inputs[4]!.link = 12
    applyModelImageInputProfile({ inputs }, {
      roles: [], boundSlots: [0, 1, 2, 3], maxImages: 4,
    }, translate)
    expect(inputs[4]!.hidden).toBe(false)
  })
})

describe('fetchModelImageInputProfileCached', () => {
  it('deduplicates by workflow and invalidates after binding changes', async () => {
    fetchWorkflowConfig.mockResolvedValue({
      meta: { model_image_slots: ['reference'] },
      exposed_widgets: [binding(0)],
    })
    const first = fetchModelImageInputProfileCached('model', 'Rodin')
    const second = fetchModelImageInputProfileCached('model', 'Rodin')
    expect(first).toBe(second)
    await first
    bindingsVersion = 1
    await fetchModelImageInputProfileCached('model', 'Rodin')
    expect(fetchWorkflowConfig).toHaveBeenCalledTimes(2)
  })
})
