import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { app } from '@/lib/comfyApp'
import type { Anchors } from './hostSlotGeometry'

const runtime = vi.hoisted(() => ({ frame: null as (() => void) | null, invalidate: null as (() => void) | null,
  anchors: { input: new Map(), output: new Map() }, offsets: vi.fn() }))
vi.mock('@vueuse/core', async original => ({
  ...await original<typeof import('@vueuse/core')>(),
  useRafFn: (callback: () => void) => { runtime.frame = callback },
  useResizeObserver: (_target: unknown, callback: () => void) => { runtime.invalidate = callback },
  useMutationObserver: () => {},
}))
vi.mock('./hostSlotGeometry', () => ({ loadHostSlotGeometry: async () => ({
  derivedSlotAnchorOf: (_graph: string, _node: number, index: number, side: 'input' | 'output') => runtime.anchors[side].get(index),
  setDerivedSlotAnchors: (_graph: string, _node: number, anchors: Anchors) => { runtime.anchors = anchors },
  updateNodeSlotOffsets: (...args: unknown[]) => runtime.offsets(...args),
}) }))

import { bindSlotAnchors, measureSlotAnchors } from './slotAnchors'

const rect = (x: number, y: number, width: number, height: number) =>
  ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height, toJSON: () => ({}) })

function fixture() {
  const root = document.createElement('div')
  root.innerHTML = `<div data-v2-hover="1" class="out"><div data-slot-key="7-out-0"></div></div>
    <div data-v2-grid-inputs><div data-v2-grid-socket><div data-slot-key="7-in-3"></div></div>
    <div data-v2-grid-socket><div data-slot-key="7-in-4"></div></div></div>
    <div data-slot-key="8-in-0"></div><div data-slot-key="7-in-9" hidden></div>`
  document.body.appendChild(root)
  for (const el of root.querySelectorAll<HTMLElement>('*')) {
    el.getBoundingClientRect = () => el.hasAttribute('data-slot-key') ? rect(92, 194, 8, 8) : rect(89, 189, 22, 22)
    el.getClientRects = () => (el.hidden ? [] : [el.getBoundingClientRect()]) as unknown as DOMRectList
  }
  return root
}

afterEach(() => { document.body.innerHTML = '' })

describe('V2 link endpoints', () => {
  it('uses the visible plus centre for every collapsed input and output', () => {
    const measured = measureSlotAnchors(fixture(), 7, p => p, [40, 50])
    expect([...measured.input]).toEqual([[3, { x: 60, y: 150 }], [4, { x: 60, y: 150 }]])
    expect([...measured.output]).toEqual([[0, { x: 60, y: 150 }]])
  })

  it('uses each native dot when sockets expand and returns to the plus when closed', () => {
    const root = fixture()
    const grid = root.querySelector('[data-v2-grid-inputs]')!
    grid.classList.add('v2-open')
    root.querySelector('.out')!.classList.add('v2-open')
    const lower = root.querySelector<HTMLElement>('[data-slot-key="7-in-4"]')!
    lower.getBoundingClientRect = () => rect(92, 234, 8, 8)
    let measured = measureSlotAnchors(root, 7, p => p, [40, 50])
    expect(measured.input.get(3)).toEqual({ x: 56, y: 148 })
    expect(measured.input.get(4)).toEqual({ x: 56, y: 188 })
    expect(measured.output.get(0)).toEqual({ x: 56, y: 148 })
    grid.classList.remove('v2-open')
    measured = measureSlotAnchors(root, 7, p => p, [40, 50])
    expect(measured.input.get(4)).toEqual(measured.input.get(3))
  })

  it.each([0.5, 1, 1.75])('converts screen coordinates through the current camera at scale %s', scale => {
    const root = fixture()
    const toGraph = ([x, y]: [number, number]) => [x / scale - 30, y / scale + 20]
    const measured = measureSlotAnchors(root, 7, toGraph, [40, 50])
    expect(measured.input.get(3)!.x).toBeCloseTo(100 / scale - 70, 8)
    expect(measured.input.get(3)!.y).toBeCloseTo(200 / scale - 30, 8)
  })

  it('ignores hidden native widgets and slots belonging to another node', () => {
    const measured = measureSlotAnchors(fixture(), 7, p => p, [0, 0])
    expect([...measured.input.keys()]).toEqual([3, 4])
  })

  it('replaces stale host anchors, survives a native recompute and restores on disposal without saving slot positions', async () => {
    const root = fixture()
    runtime.anchors = { input: new Map([[3, { x: 0, y: 20 }]]), output: new Map([[0, { x: 300, y: 12 }]]) }
    const original = runtime.anchors
    const canvas = (app as any).canvas
    const previous = { ds: canvas.ds, canvas: canvas.canvas }
    canvas.canvas = { getBoundingClientRect: () => rect(10, 20, 1000, 800) }
    canvas.ds = { scale: 1, offset: [0, 0], convertCanvasToOffset: ([x, y]: number[]) => [x / canvas.ds.scale, y / canvas.ds.scale] }
    const node: any = { id: 7, pos: [40, 50], flags: {}, graph: { rootGraph: { id: 'graph' } },
      inputs: Array.from({ length: 5 }, () => ({})), outputs: [{}] }
    const scope = effectScope()
    try {
      bindSlotAnchors(node, root, scope)
      await Promise.resolve()
      runtime.frame!()
      expect(runtime.anchors.input.get(3)).toEqual({ x: 50, y: 130 })
      expect(runtime.anchors.output.get(0)).toEqual({ x: 50, y: 130 })
      expect(node.inputs.every((input: any) => input.pos === undefined)).toBe(true)
      expect(runtime.offsets).toHaveBeenCalled()
      runtime.anchors = original
      runtime.frame!()
      expect(runtime.anchors.input.get(3)).toEqual({ x: 50, y: 130 })

      canvas.ds.scale = 0.5
      node.pos = [60, 70]
      runtime.frame!()
      expect(runtime.anchors.input.get(3)).toEqual({ x: 120, y: 290 })
      scope.stop()
      expect(runtime.anchors).toEqual(original)
    } finally {
      scope.stop()
      Object.assign(canvas, previous)
    }
  })
})
