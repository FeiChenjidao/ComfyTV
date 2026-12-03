import { app } from '@/lib/comfyApp'

const PREVIEW_CLASSES = new Set([
  'ComfyTV.InfiniteCanvasImageLoaderStage',
  'ComfyTV.InfiniteCanvasImageStage',
])

type Point = [number, number]

function isPreviewNode(node: any): boolean {
  return PREVIEW_CLASSES.has(String(node?.comfyClass ?? node?.type ?? ''))
}

function linkValues(graph: any): any[] {
  const links = graph?.links
  if (!links) return []
  if (typeof links.values === 'function') return [...links.values()]
  return Object.values(links)
}

function nodePoint(node: any, input: boolean, slot: number): Point | null {
  try {
    const method = input ? node?.getInputPos : node?.getOutputPos
    if (typeof method === 'function') {
      const p = method.call(node, slot)
      if (Array.isArray(p) && p.length >= 2) return [Number(p[0]), Number(p[1])]
    }
  } catch (_) {
    // Fall through to the older connection-position API.
  }
  try {
    const method = node?.getConnectionPos
    if (typeof method === 'function') {
      const p = method.call(node, input, slot, [0, 0])
      if (Array.isArray(p) && p.length >= 2) return [Number(p[0]), Number(p[1])]
    }
  } catch (_) {
    // A node without socket geometry is ignored for this decorative layer.
  }
  return null
}

function isRunning(node: any): boolean {
  const state = node?.__comfytvStageApi?.state
  return !!state?.running || !!node?.executing
}

function isSelected(canvas: any, node: any): boolean {
  if (node?.selected) return true
  const selected = canvas?.selected_nodes
  return !!selected && (selected[node?.id] === node || selected[String(node?.id)] === node)
}

function drawCurve(
  ctx: CanvasRenderingContext2D,
  from: Point,
  to: Point,
  scale: number,
  stroke: string,
  width: number,
  dashOffset = 0,
): void {
  const direction = to[0] >= from[0] ? 1 : -1
  const bend = Math.max(70, Math.abs(to[0] - from[0]) * 0.48)
  const c1: Point = [from[0] + bend * direction, from[1]]
  const c2: Point = [to[0] - bend * direction, to[1]]

  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = width / Math.max(scale, 0.01)
  ctx.strokeStyle = stroke
  if (dashOffset) {
    const unit = 24 / Math.max(scale, 0.01)
    ctx.setLineDash([unit, unit * 2.1])
    ctx.lineDashOffset = dashOffset
  } else {
    ctx.setLineDash([])
  }
  ctx.beginPath()
  ctx.moveTo(from[0], from[1])
  ctx.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], to[0], to[1])
  ctx.stroke()
  ctx.restore()
}

function drawPreviewEdges(canvas: any, ctx: CanvasRenderingContext2D): boolean {
  const graph = canvas?.graph
  if (!graph) return false
  const scale = Number(canvas?.ds?.scale) || 1
  const selectedNodes = new Set<any>()
  let hasAnimated = false

  for (const link of linkValues(graph)) {
    if (!link) continue
    const source = graph.getNodeById?.(link.origin_id)
    const target = graph.getNodeById?.(link.target_id)
    if (!source || !target || (!isPreviewNode(source) && !isPreviewNode(target))) continue

    const from = nodePoint(source, false, Number(link.origin_slot) || 0)
    const to = nodePoint(target, true, Number(link.target_slot) || 0)
    if (!from || !to || !from.every(Number.isFinite) || !to.every(Number.isFinite)) continue

    const selected = isSelected(canvas, source) || isSelected(canvas, target)
    const running = isRunning(source) || isRunning(target)
    if (selected) {
      selectedNodes.add(source)
      selectedNodes.add(target)
    }

    const accent = selected || running
    drawCurve(
      ctx,
      from,
      to,
      scale,
      accent ? '#e8e24a' : 'rgba(220, 220, 170, .62)',
      accent ? 2.8 : 1.9,
    )

    if (accent) {
      hasAnimated = true
      drawCurve(
        ctx,
        from,
        to,
        scale,
        running ? 'rgba(255, 252, 150, .98)' : 'rgba(255, 248, 128, .92)',
        2.2,
        -(performance.now() / (running ? 18 : 28)),
      )
    }

    // Small circular terminals give the prototype the same visual anchor as
    // Infinite Canvas while leaving LiteGraph's hit testing untouched.
    ctx.save()
    ctx.fillStyle = accent ? '#f5ef65' : 'rgba(220, 220, 170, .85)'
    ctx.beginPath()
    ctx.arc(from[0], from[1], 4 / Math.max(scale, 0.01), 0, Math.PI * 2)
    ctx.arc(to[0], to[1], 4 / Math.max(scale, 0.01), 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  return hasAnimated
}

function patchCanvas(canvas: any): boolean {
  if (!canvas || typeof canvas.drawConnections !== 'function') return false
  if (canvas.__comfytvInfiniteCanvasEdges) return true
  const original = canvas.drawConnections.bind(canvas)
  canvas.drawConnections = (ctx: CanvasRenderingContext2D, ...args: any[]) => {
    original(ctx, ...args)
    const animated = drawPreviewEdges(canvas, ctx)
    if (animated) {
      canvas.setDirty?.(true, true)
      window.requestAnimationFrame(() => canvas.setDirty?.(true, true))
    }
  }
  canvas.__comfytvInfiniteCanvasEdges = true
  return true
}

/** Install the prototype renderer without changing existing node definitions. */
export function installInfiniteCanvasPreviewEdges(): void {
  let attempts = 0
  const tryInstall = () => {
    if (patchCanvas((app as any).canvas)) return
    if (++attempts < 120) window.setTimeout(tryInstall, 250)
  }
  tryInstall()
}
