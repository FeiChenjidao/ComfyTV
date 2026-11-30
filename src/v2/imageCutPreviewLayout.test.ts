import { describe, expect, it } from 'vitest'

import { fitImageCutPreviewColumns } from './imageCutPreviewLayout'

describe('fitImageCutPreviewColumns', () => {
  it('puts three thumbnails in one row when the node is wide', () => {
    expect(fitImageCutPreviewColumns(3, 950, 350)).toBe(3)
  })

  it('balances the same thumbnails on a square node and stacks them on a tall node', () => {
    expect(fitImageCutPreviewColumns(3, 360, 360)).toBe(2)
    expect(fitImageCutPreviewColumns(3, 320, 850)).toBe(1)
  })

  it('chooses the tighter grid when available thumbnail sizes tie', () => {
    expect(fitImageCutPreviewColumns(7, 900, 300)).toBe(4)
  })

  it('limits columns when all tiles cannot fit without vertical scrolling', () => {
    expect(fitImageCutPreviewColumns(100, 100, 100)).toBe(3)
  })
})
