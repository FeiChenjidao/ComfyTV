import { describe, expect, it, vi } from 'vitest'
import { adaptHostSlotGeometry } from './hostSlotGeometry'

describe('host slot geometry versions', () => {
  it('uses the current host singleton without replacing it', () => {
    const store = { derivedSlotAnchorOf: vi.fn(), setDerivedSlotAnchors: vi.fn(), updateNodeSlotOffsets: vi.fn() }
    expect(adaptHostSlotGeometry(store)).toBe(store)
  })

  it('reports expanded point offsets on the earlier frontend', () => {
    const point = { x: 400, y: 210 }
    const store = { getSlotOffset: vi.fn(() => point), updateNodeSlotOffsets: vi.fn() }
    const adapter = adaptHostSlotGeometry(store)!
    expect(adapter.derivedSlotAnchorOf('graph', 7, 1, 'output')).toBe(point)
    expect(store.getSlotOffset).toHaveBeenCalledWith('graph', 7, 1, 'output', 'expanded')
    adapter.setDerivedSlotAnchors('graph', 7, { input: new Map([[3, { x: 0, y: 210 }]]), output: new Map([[1, point]]) })
    expect(store.updateNodeSlotOffsets).toHaveBeenCalledExactlyOnceWith('graph', 7, [
      { type: 'input', index: 3, position: { x: 0, y: 210 } },
      { type: 'output', index: 1, position: point },
    ], 'expanded')
    adapter.updateNodeSlotOffsets('graph', 7, [])
    expect(store.updateNodeSlotOffsets).toHaveBeenCalledTimes(1)
  })

  it('leaves unsupported modules alone', () => {
    for (const value of [null, {}, () => {}, { updateNodeSlotOffsets: () => {} }]) {
      expect(adaptHostSlotGeometry(value)).toBeNull()
    }
  })
})
