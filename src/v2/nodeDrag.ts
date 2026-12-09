import { useEventListener, useMutationObserver, useTimeoutFn } from '@vueuse/core'
import { effectScope, onScopeDispose, type EffectScope } from 'vue'

import { app, type ComfyNode, type LGraphNode } from '@/lib/comfyApp'

const nudgeScope = effectScope(true)
const nudgePending = new Set<HTMLElement>()
let nudged: HTMLElement[] = []
const poke = (roots: HTMLElement[], on: boolean) => {
  for (const root of roots) {
    const grid = root.querySelector<HTMLElement>('[data-testid="node-widgets"]')
    const card = root.querySelector<HTMLElement>('.v2-card')
    if (!grid || !card) continue
    grid.style.paddingBottom = on ? '1px' : ''
    card.style.marginBottom = on ? '-1px' : ''
  }
}
const nudgeRevert = nudgeScope.run(() => useTimeoutFn(() => {
  poke(nudged, false)
  nudged = []
}, 40, { immediate: false }))!
const nudgeTimer = nudgeScope.run(() => useTimeoutFn(() => {
  if (nudged.length) { nudgeTimer.start(); return }
  const roots = [...nudgePending].filter((r) => r.isConnected)
  nudgePending.clear()
  if (!roots.length) return
  nudged = roots
  poke(roots, true)
  nudgeRevert.start()
}, 60, { immediate: false }))!
export function nudgeSlotAnchors(root: HTMLElement) {
  nudgePending.add(root)
  nudgeTimer.start()
}

const CLUSTER = '[data-testid^="node-body-"] > div:first-child > div, [data-v2-grid-inputs]'

/** Frontend 1.61 puts input sockets in WidgetGrid instead of the old slot block.
 * Keep the actual host-owned slots in place, but lay them over the card edge.
 * The grid only acts as their shared hover state; its card stays in normal flow.
 */
function bindGridInputHover(root: HTMLElement, scope: EffectScope) {
  const grid = root.querySelector<HTMLElement>('[data-testid="node-widgets"]')
  if (!grid) return
  const bound = new Set<HTMLElement>()
  const leave = useTimeoutFn(() => {
    grid.classList.remove('v2-open')
    document.body.toggleAttribute('data-v2-slot-hover', !!document.querySelector('[data-v2-hover].v2-open'))
    nudgeSlotAnchors(root)
  }, 220, { immediate: false })
  const enter = () => {
    leave.stop()
    grid.classList.add('v2-open')
    document.body.setAttribute('data-v2-slot-hover', '')
    nudgeSlotAnchors(root)
  }
  const sync = () => {
    const rows = Array.from(grid.querySelectorAll<HTMLElement>('[data-part="socket-row"]'))
      .filter(row => !row.closest('.v2-card') && row.querySelector('.lg-slot--input'))
    grid.toggleAttribute('data-v2-grid-inputs', rows.length > 0)
    if (rows.length) grid.dataset.v2Hover = '1'
    else {
      delete grid.dataset.v2Hover
      grid.classList.remove('v2-open')
      if (!document.querySelector('[data-v2-hover].v2-open')) document.body.removeAttribute('data-v2-slot-hover')
    }
    grid.style.setProperty('--v2-grid-input-count', String(rows.length))
    rows.forEach((row, index) => {
      row.setAttribute('data-v2-grid-socket', '')
      row.toggleAttribute('data-v2-grid-first', index === 0)
      row.style.setProperty('--v2-grid-input-index', String(index))
      if (bound.has(row)) return
      bound.add(row)
      scope.run(() => {
        useEventListener(row, 'pointerenter', enter)
        useEventListener(row, 'pointerleave', () => leave.start())
      })
    })
  }
  sync()
  useMutationObserver(grid, sync, { childList: true, subtree: true })
  onScopeDispose(() => {
    grid.removeAttribute('data-v2-grid-inputs')
    delete grid.dataset.v2Hover
    grid.classList.remove('v2-open')
    grid.style.removeProperty('--v2-grid-input-count')
    for (const row of bound) {
      row.removeAttribute('data-v2-grid-socket')
      row.removeAttribute('data-v2-grid-first')
      row.style.removeProperty('--v2-grid-input-index')
    }
    if (!document.querySelector('[data-v2-hover].v2-open')) document.body.removeAttribute('data-v2-slot-hover')
  })
}

export function bindClusterHoverIntent(root: HTMLElement, scope: EffectScope) {
  scope.run(() => bindGridInputHover(root, scope))
  const clusters = root.querySelectorAll<HTMLElement>('[data-testid^="node-body-"] > div:first-child > div')
  for (const c of clusters) {
    if (c.dataset.v2Hover) continue
    c.dataset.v2Hover = '1'
    const leave = scope.run(() => useTimeoutFn(() => {
      c.classList.remove('v2-open')
      nudgeSlotAnchors(root)
    }, 220, { immediate: false }))
    if (!leave) continue
    scope.run(() => {
      useEventListener(c, 'pointerenter', () => {
        leave.stop()
        document.body.toggleAttribute('data-v2-slot-hover', true)
        if (!c.classList.contains('v2-open')) {
          c.classList.add('v2-open')
          nudgeSlotAnchors(root)
        }
      })
      useEventListener(c, 'pointerleave', () => {
        leave.stop()
        leave.start()
        document.body.toggleAttribute('data-v2-slot-hover', false)
      })
      onScopeDispose(() => {
        delete c.dataset.v2Hover
        c.classList.remove('v2-open')
        if (!document.querySelector('[data-v2-hover].v2-open')) {
          document.body.removeAttribute('data-v2-slot-hover')
        }
      })
    })
  }
}

function draggedItems(node: ComfyNode, canvas: any, e: PointerEvent): Iterable<any> {
  const selected: Set<any> | undefined = canvas?.selectedItems
  if (!selected || !selected.has(node) || selected.size <= 1) return [node]
  if (e.ctrlKey || e.metaKey) return selected
  const all = new Set<any>()
  const add = (item: any) => {
    if (!item || item.pinned || all.has(item)) return
    all.add(item)
    if (item.children) for (const child of item.children) add(child)
  }
  for (const item of selected) add(item)
  return all
}

function selectForPointer(node: LGraphNode, canvas: any, e: PointerEvent) {
  if (typeof canvas?.processSelect === 'function') canvas.processSelect(node, e)
  else canvas?.selectNode(node, e.shiftKey || e.ctrlKey || e.metaKey)
}

/** Select the LiteGraph node without starting a canvas drag (for stopPropagation surfaces). */
export function selectNodeFromPointer(node: LGraphNode, e: PointerEvent) {
  const canvas = (app as any).canvas
  if (node.selected) {
    // Programmatic spawn can set node.selected without filling selectedItems.
    // Re-click must still repair that, or Delete stays dead until canvas deselect.
    const items = canvas?.selectedItems as Set<any> | undefined
    if (items && typeof items.has === 'function' && !items.has(node)) {
      selectForPointer(node, canvas, e)
      return
    }
    const el = canvas?.canvas as HTMLElement | undefined
    if (el && document.activeElement !== el) {
      if (!el.hasAttribute('tabindex')) el.tabIndex = -1
      el.focus?.({ preventScroll: true })
    }
    return
  }
  selectForPointer(node, canvas, e)
}

export function bindNodeDrag(node: ComfyNode, surface: HTMLElement) {
  let drag: { x: number; y: number; moved: boolean } | null = null
  surface.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    try {
      surface.setPointerCapture(e.pointerId)
    } catch { }
    drag = { x: e.clientX, y: e.clientY, moved: false }
  })
  surface.addEventListener('pointermove', (e) => {
    if (!drag || !(e.buttons & 1)) return
    e.stopPropagation()
    const dx = e.clientX - drag.x
    const dy = e.clientY - drag.y
    if (!drag.moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return
    const canvas = (app as any).canvas
    if (!drag.moved) {
      drag.moved = true
      if (!(node as any).selected) selectForPointer(node, canvas, e)
    }
    drag.x = e.clientX
    drag.y = e.clientY
    const scale = canvas?.ds?.scale || 1
    const gdx = dx / scale
    const gdy = dy / scale
    for (const item of draggedItems(node, canvas, e)) {
      if (item.pinned) continue
      item.pos = [item.pos[0] + gdx, item.pos[1] + gdy]
    }
    ;(app as any).graph?.setDirtyCanvas(true, true)
  })
  const endDrag = (e: PointerEvent) => {
    if (!drag) return
    e.stopPropagation()
    try {
      if (surface.hasPointerCapture(e.pointerId)) surface.releasePointerCapture(e.pointerId)
    } catch { }
    const wasClick = !drag.moved
    drag = null
    if (wasClick) selectForPointer(node, (app as any).canvas, e)
  }
  surface.addEventListener('pointerup', endDrag)
  surface.addEventListener('pointercancel', endDrag)
}

let linkHoverNode: HTMLElement | null = null
let linkHoverCluster: HTMLElement | null = null

function setLinkHover(node: HTMLElement | null, cluster: HTMLElement | null): void {
  if (node !== linkHoverNode) {
    linkHoverNode?.removeAttribute('data-v2-link-hover')
    node?.setAttribute('data-v2-link-hover', '')
  }
  const stillHovered = linkHoverCluster?.hasAttribute('data-v2-grid-inputs')
    ? linkHoverCluster.querySelector('[data-v2-grid-socket]:hover')
    : linkHoverCluster?.matches(':hover')
  if (cluster !== linkHoverCluster && linkHoverCluster && !stillHovered) {
    linkHoverCluster.classList.remove('v2-open')
    if (linkHoverNode) nudgeSlotAnchors(linkHoverNode)
  }
  if (cluster && cluster !== linkHoverCluster && node) {
    cluster.classList.add('v2-open')
    nudgeSlotAnchors(node)
  }
  linkHoverNode = node
  linkHoverCluster = cluster
}

function trackLinkDragHover(e: PointerEvent): void {
  const connector = (app as any).canvas?.linkConnector
  const side = connector?.isConnecting ? connector.state?.connectingTo : null
  if (!side) {
    if (linkHoverNode) setLinkHover(null, null)
    return
  }
  const hit = document.elementFromPoint(e.clientX, e.clientY)
  const node = hit?.closest<HTMLElement>('[data-node-id][data-v2-shell]') ?? null
  const cluster = node ? hit!.closest<HTMLElement>(CLUSTER) : null
  setLinkHover(node, cluster && cluster.classList.contains('ml-auto') === (side === 'output') ? cluster : null)
}

function dropCanvasLinkOnV2Slot(e: PointerEvent): void {
  const canvas = (app as any).canvas
  const connector = canvas?.linkConnector
  if (!connector?.isConnecting || e.target !== canvas.canvas) return
  const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-node-id][data-v2-shell]')
  const node = el ? canvas.graph?.getNodeById(el.dataset.nodeId) : null
  if (!node) return
  const rect = canvas.canvas.getBoundingClientRect()
  const [canvasX, canvasY] = canvas.ds.convertCanvasToOffset([e.clientX - rect.left, e.clientY - rect.top])
  if (node.isPointInside(canvasX, canvasY)) return
  connector.dropOnNode(node, { canvasX, canvasY })
  connector.reset()
}

let linkHoverScope: EffectScope | null = null

export function installLinkDragHover(root: Document = document): void {
  if (linkHoverScope) return
  linkHoverScope = effectScope(true)
  linkHoverScope.run(() => {
    useEventListener(root, 'pointermove', trackLinkDragHover, { capture: true, passive: true })
    useEventListener(root, 'pointerup', (e: PointerEvent) => {
      dropCanvasLinkOnV2Slot(e)
      setLinkHover(null, null)
    }, { capture: true, passive: true })
  })
}
