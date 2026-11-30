import { describe, it, expect } from 'vitest'
import { IMAGE_EDIT_PRESETS } from './imageEditPresets'

describe('IMAGE_EDIT_PRESETS', () => {
  it('unique ids', () => {
    const ids = IMAGE_EDIT_PRESETS.map(p => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
  it('category is imageEdit', () => {
    for (const p of IMAGE_EDIT_PRESETS) {
      expect(p.category).toBe('imageEdit')
    }
  })
  it('all wire image input', () => {
    for (const p of IMAGE_EDIT_PRESETS) {
      expect(p.inputSocket).toBe('image')
    }
  })
  it('includes expected stages', () => {
    const ids = new Set(IMAGE_EDIT_PRESETS.map(p => p.id))
    for (const exp of ['hd', 'outpaint', 'inpaint', 'erase', 'cutout',
                       'crop', 'rotate', 'mirror']) {
      expect(ids.has(exp)).toBe(true)
    }
  })
  it('offers one image slicing entry', () => {
    const slicing = IMAGE_EDIT_PRESETS.filter(p => /CropStage|GridSplitStage|CustomSplitStage/.test(p.targetClass ?? ''))
    expect(slicing.map(p => p.targetClass)).toEqual(['ComfyTV.CropStage'])
  })
})
