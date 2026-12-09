import { useMutationObserver, useRafFn, useResizeObserver } from '@vueuse/core'
import { onScopeDispose, type EffectScope } from 'vue'

import { app, type ComfyNode } from '@/lib/comfyApp'

import { loadHostSlotGeometry, type HostSlotGeometry, type Anchors, type Point } from '@/v2/hostSlotGeometry'

export function measureSlotAnchors(root: HTMLElement, nodeId: string | number,
  toGraph: (point: [number, number]) => number[], nodePos: readonly number[],
): Anchors {
  const anchors: Anchors = { input: new Map(), output: new Map() }
  for (const dot of root.querySelectorAll<HTMLElement>('[data-slot-key]')) {
    const key = dot.dataset.slotKey ?? ''
    const match = /^(.*)-(in|out)-(\d+)$/.exec(key)
    if (!match || match[1] !== String(nodeId) || !dot.getClientRects().length) continue
    const cluster = dot.closest<HTMLElement>('[data-v2-grid-socket], [data-v2-hover]')
    const grid = dot.closest('[data-v2-grid-inputs]')
    const expanded = grid ? grid.classList.contains('v2-open') : cluster?.classList.contains('v2-open')
    // In the collapsed state all links meet the visible +, not the invisible
    // native dot whose inset differs across frontend versions.
    const target = cluster && !expanded ? cluster : dot
    const rect = target.getBoundingClientRect()
    if (!(rect.width > 0 && rect.height > 0)) continue
    const point = toGraph([rect.left + rect.width / 2, rect.top + rect.height / 2])
    anchors[match[2] === 'in' ? 'input' : 'output'].set(Number(match[3]), {
      x: point[0]! - nodePos[0]!, y: point[1]! - nodePos[1]!,
    })
  }
  return anchors
}

const samePoint = (a: Point | undefined, b: Point) => !!a && Math.abs(a.x - b.x) < 0.25 && Math.abs(a.y - b.y) < 0.25

/** Synchronize the host's derived link geometry with the V2 shell's DOM layout.
 * Style/size changes invalidate measurement; stable frames only compare cached
 * points, so the host can recompute its native layout without restoring stale
 * endpoints. No node slot.pos values or saved workflow data are changed.
 */
export function bindSlotAnchors(node: ComfyNode, root: HTMLElement, scope: EffectScope): void {
  scope.run(() => {
    let disposed = false
    let store: HostSlotGeometry | null = null
    let dirty = true
    let measured: Anchors | null = null
    let camera = ''
    let original: Anchors | null = null
    let lastApplied: Anchors | null = null
    let graphId: string | undefined
    let settleUntil = 0
    void loadHostSlotGeometry().then(value => { if (!disposed) store = value })
    const invalidate = () => { dirty = true; settleUntil = performance.now() + 200 }
    useResizeObserver(root, invalidate)
    useMutationObserver(root, invalidate, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['style', 'class', 'data-v2-grid-inputs', 'data-v2-grid-socket'] })
    useRafFn(() => {
      const canvas = (app as any).canvas
      const graph = node.graph as any
      if (!store || !root.isConnected || !graph || node.flags?.collapsed || !canvas?.canvas) return
      graphId = graph.rootGraph?.id ?? graph.id
      if (!graphId) return
      const ds = canvas.ds
      const cameraKey = `${ds?.scale}:${ds?.offset?.[0]}:${ds?.offset?.[1]}:${node.pos[0]}:${node.pos[1]}`
      if (dirty || cameraKey !== camera || performance.now() < settleUntil) {
        const surface = canvas.canvas.getBoundingClientRect()
        if (typeof ds?.convertCanvasToOffset !== 'function') return
        measured = measureSlotAnchors(root, node.id, point =>
          ds.convertCanvasToOffset([point[0] - surface.left, point[1] - surface.top]), node.pos)
        dirty = false
        camera = cameraKey
      }
      if (!measured) return
      const current: Anchors = { input: new Map(), output: new Map() }
      let changed = false
      for (const side of ['input', 'output'] as const) {
        const slots = side === 'input' ? node.inputs : node.outputs
        slots.forEach((_, index) => {
          const host = store!.derivedSlotAnchorOf(graphId!, node.id, index, side)
          if (host) current[side].set(index, host)
        })
        for (const [index, point] of measured[side]) {
          if (!samePoint(current[side].get(index), point)) changed = true
        }
      }
      if (!changed) return
      original ??= current
      const next: Anchors = { input: new Map(current.input), output: new Map(current.output) }
      const bounds = []
      for (const side of ['input', 'output'] as const) {
        for (const [index, point] of measured[side]) {
          next[side].set(index, point)
          bounds.push({ type: side, index, bounds: { x: point.x - 6, y: point.y - 6, width: 12, height: 12 } })
        }
      }
      store.setDerivedSlotAnchors(graphId, node.id, next)
      store.updateNodeSlotOffsets(graphId, node.id, bounds)
      lastApplied = next
      canvas.setDirty?.(true, true)
    })
    onScopeDispose(() => {
      disposed = true
      if (!store || !graphId || !lastApplied || !original) return
      // Avoid restoring an old node's geometry if Vue has already reused its ID.
      const sample = [...lastApplied.input][0] ?? [...lastApplied.output][0]
      const side = lastApplied.input.size ? 'input' : 'output'
      if (sample && store.derivedSlotAnchorOf(graphId, node.id, sample[0], side) === sample[1]) {
        store.setDerivedSlotAnchors(graphId, node.id, original)
      }
    })
  })
}
