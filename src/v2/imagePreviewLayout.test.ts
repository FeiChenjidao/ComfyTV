import { describe, expect, it } from 'vitest'

import { fitImagePreviewColumns } from './imagePreviewLayout'

describe('fitImagePreviewColumns', () => {
  it('puts three thumbnails in one row when the node is wide', () => {
    expect(fitImagePreviewColumns(3, 950, 350)).toBe(3)
  })

  it('balances the same thumbnails on a square node and stacks them on a tall node', () => {
    expect(fitImagePreviewColumns(3, 360, 360)).toBe(2)
    expect(fitImagePreviewColumns(3, 320, 850)).toBe(1)
  })

  it('chooses the tighter grid when available thumbnail sizes tie', () => {
    expect(fitImagePreviewColumns(7, 900, 300)).toBe(4)
  })

  it('limits columns when all tiles cannot fit without vertical scrolling', () => {
    expect(fitImagePreviewColumns(100, 100, 100)).toBe(3)
  })

  it('reserves room for the layer name on every row of an image group', () => {
    expect(fitImagePreviewColumns(2, 300, 320)).toBe(1)
    expect(fitImagePreviewColumns(2, 300, 320, 20)).toBe(2)
  })
})
