import { describe, expect, it, vi } from 'vitest'

import { canonicalWorkflowLabel, migrateWorkflowLabel } from './workflowLabelAliases'

describe('workflow label aliases', () => {
  it('renames the legacy NanoBanana2 workflow', () => {
    expect(canonicalWorkflowLabel('image', 'NanoBanana2')).toBe('NanoBanana 3')
    expect(canonicalWorkflowLabel('image', 'NanoBanana 2.1')).toBe('NanoBanana 3')
    expect(canonicalWorkflowLabel('inpaint', 'Nanobanana 局部重绘')).toBe('NanoBanana 3 局部重绘')
    expect(canonicalWorkflowLabel('image', 'Ignis Nano Banana 2.1')).toBe('Ignis Nano Banana 2.1')
  })

  it('updates a restored workflow widget in place', () => {
    const node = { widgets: [{ name: 'workflow', value: 'NanoBanana2' }] }
    expect(migrateWorkflowLabel(node, 'image')).toBe(true)
    expect(node.widgets[0].value).toBe('NanoBanana 3')
  })

  it('replaces the saved LaMa label without adding it back to the available choices', () => {
    const widget = { name: 'workflow', value: 'LaMa Erase', options: { values: ['Online GPT Erase'] } }
    const node = { widgets: [widget], graph: { change: vi.fn() } }
    expect(migrateWorkflowLabel(node, 'erase')).toBe(true)
    expect(widget.value).toBe('Online GPT Erase')
    expect(widget.options.values).toEqual(['Online GPT Erase'])
    expect(node.graph.change).toHaveBeenCalledOnce()
  })

  it('keeps a legacy label that is still offered and skips unavailable replacements', () => {
    const widget = { name: 'workflow', value: 'LaMa Erase', options: { values: ['LaMa Erase', 'Online GPT Erase'] } }
    expect(migrateWorkflowLabel({ widgets: [widget] }, 'erase')).toBe(false)
    widget.options.values = ['Custom Erase']
    expect(migrateWorkflowLabel({ widgets: [widget] }, 'erase')).toBe(false)
    expect(widget.value).toBe('LaMa Erase')
  })

  it('leaves unrelated labels unchanged', () => {
    expect(canonicalWorkflowLabel('video', 'NanoBanana2')).toBe('NanoBanana2')
  })

  it('upgrades restored layer separation workflows to Seedream 5.5', () => {
    const node = { widgets: [{ name: 'workflow', value: 'Seedream5.0Pro 图层分离' }] }
    expect(migrateWorkflowLabel(node, 'layer-separation')).toBe(true)
    expect(node.widgets[0].value).toBe('Seedream5.5 图层分离')
  })

  it('migrates renamed image and model providers without changing other kinds', () => {
    expect(canonicalWorkflowLabel('image', 'GPT_Image_2.5')).toBe('GPT_Image_2.6')
    expect(canonicalWorkflowLabel('model', 'Meshy')).toBe('Meshy Multi')
    expect(canonicalWorkflowLabel('video', 'Meshy')).toBe('Meshy')
  })
})
