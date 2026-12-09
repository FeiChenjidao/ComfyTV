export type Point = { x: number; y: number }
export type Side = 'input' | 'output'
export type Anchors = Record<Side, Map<number, Point>>
export interface HostSlotGeometry {
  derivedSlotAnchorOf(graph: string, node: string | number, index: number, side: Side): Point | undefined
  setDerivedSlotAnchors(graph: string, node: string | number, anchors: Anchors | undefined): void
  updateNodeSlotOffsets(graph: string, node: string | number, slots: Array<{
    type: Side; index: number; bounds: Point & { width: number; height: number }
  }>): void
}

let geometryPromise: Promise<HostSlotGeometry | null> | undefined

export function adaptHostSlotGeometry(store: any): HostSlotGeometry | null {
  if (typeof store?.updateNodeSlotOffsets !== 'function') return null
  if (typeof store.derivedSlotAnchorOf === 'function' && typeof store.setDerivedSlotAnchors === 'function') return store
  if (typeof store.getSlotOffset !== 'function') return null
  // 1.59 used measured offsets for links; 1.61 introduced derived anchors.
  return {
    derivedSlotAnchorOf: (graph, node, index, side) => store.getSlotOffset(graph, node, index, side, 'expanded') ?? undefined,
    setDerivedSlotAnchors(graph, node, anchors) {
      const offsets = []
      for (const side of ['input', 'output'] as const) {
        for (const [index, position] of anchors?.[side] ?? []) offsets.push({ type: side, index, position })
      }
      store.updateNodeSlotOffsets(graph, node, offsets, 'expanded')
    },
    updateNodeSlotOffsets() { /* The older store already received its point offsets above. */ },
  }
}

/** The host currently exposes this singleton from a bundled module, not comfyAPI.
 * Resolve only an already loaded same-origin host asset and detect its methods;
 * never pin a build hash or load a second copy of the frontend's state.
 */
export function loadHostSlotGeometry(): Promise<HostSlotGeometry | null> {
  return geometryPromise ??= (async () => {
    const resources = performance.getEntriesByType?.('resource') ?? []
    for (const resource of resources) {
      const url = new URL(resource.name, location.href)
      if (url.origin !== location.origin || !/\/assets\/(?:graphTraversalUtil|treeUtil|layoutStore)-[^/]+\.js$/.test(url.pathname)) continue
      try {
        const module = await import(/* @vite-ignore */ url.href)
        for (const value of Object.values(module)) {
          const store = adaptHostSlotGeometry(value)
          if (store) return store
        }
      } catch { /* older frontends continue using their DOM measurement path */ }
    }
    return null
  })()
}
