import { describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { bindStageWidgets } from '@/composables/stages/stageWidgetSync'
import { bindWorkflowPath } from '@/composables/stages/stageIdentity'
import { useStageStore } from '@/stores/stageStore'

describe('bindStageWidgets', () => {
  it('keeps generated picker images with their canvas when the node is saved as a copy', () => {
    setActivePinia(createPinia())
    const store = useStageStore()
    const savedPool = JSON.stringify({ images: [{ image_url: '/generated.png' }] })
    const original = {
      id: 5, graph: { id: 'same-canvas' }, properties: { comfytv_stage_uid: 'same-node' },
      widgets: [{ name: 'pool', value: savedPool }, { name: 'selected_index', value: 2 }],
    }
    bindWorkflowPath(original.graph, 'workflows/original.json')
    const originalState = store.registerStage(original, 'image-picker')
    bindStageWidgets({ node: original, state: originalState, store, kind: 'image-picker', variant: 'generator', applyPickedIndex: vi.fn() })

    const copy = { ...structuredClone({ id: original.id, properties: original.properties }),
      graph: { id: 'same-canvas' }, widgets: [{ name: 'pool', value: savedPool }, { name: 'selected_index', value: 2 }],
    }
    bindWorkflowPath(copy.graph, 'workflows/copy.json')
    const copyState = store.registerStage(copy, 'image-picker')
    bindStageWidgets({ node: copy, state: copyState, store, kind: 'image-picker', variant: 'generator', applyPickedIndex: vi.fn() })

    expect(copyState.pool).toBe('')
    expect(copyState.pickedIndex).toBe(1)
    expect(copy.widgets[0].value).toBe('')
    expect(originalState.pool).toBe(savedPool)
    expect(originalState.pickedIndex).toBe(2)
  })

  it('restores the saved picker index and pool after node configuration', () => {
    const selectedIndex = { name: 'selected_index', value: 1, callback: undefined as (() => void) | undefined }
    const pool = { name: 'pool', value: '', callback: undefined as (() => void) | undefined }
    const savedPool = JSON.stringify({ images: [{ image_url: '/view?filename=a.png' }] })
    const node = {
      widgets: [selectedIndex, pool],
      onConfigure() {
        selectedIndex.value = 3
        pool.value = savedPool
      },
    }
    const state = { pickedIndex: 1, pool: null } as any

    bindStageWidgets({
      node,
      state,
      store: {} as any,
      kind: 'image-picker',
      variant: 'generator',
      applyPickedIndex: vi.fn(),
    })
    node.onConfigure()

    expect(state.pickedIndex).toBe(3)
    expect(state.pool).toBe(savedPool)
  })

  it('syncs the saved prompt into stage state after node configuration', () => {
    const prompt = { name: 'main_prompt', value: '', callback: undefined as (() => void) | undefined }
    const node = {
      widgets: [prompt],
      onConfigure() {
        prompt.value = 'saved prompt'
      },
    }
    const state = { mainPrompt: '' } as any

    bindStageWidgets({
      node,
      state,
      store: {} as any,
      kind: 'video',
      variant: 'generator',
      applyPickedIndex: vi.fn(),
    })
    node.onConfigure()

    expect(state.mainPrompt).toBe('saved prompt')
  })
})
