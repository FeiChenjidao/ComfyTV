import { computed, onScopeDispose, ref, watch } from 'vue'

import type { LGraphNode } from '@/lib/comfyApp'
import { computeFit } from '@/composables/widgets/useVideoViewport'
import { useStageStore, type StageState } from '@/stores/stageStore'
import { uploadCanvas } from '@/utils/uploadCanvas'
import { bindWidgetCallback, getWidget, onNodeConfigure, readWidgetNum, writeWidget } from '@/utils/widget'

const SCHEDULE_DELAY_MS = 250
const MIN_GRID = 1
const MAX_GRID = 10
const MIN_BORDER = 0

export const MIN_DIVIDER_PX = 2

export interface DisplayedImage {
  w: number
  h: number
  ox: number
  oy: number
  scale: number
}

export function displayedImageRect(
  natW: number,
  natH: number,
  contW: number,
  contH: number,
): DisplayedImage | null {
  if (natW <= 0 || natH <= 0 || contW <= 0 || contH <= 0) return null
  const fit = computeFit(contW, contH, natW, natH)
  return {
    w: natW * fit.scale,
    h: natH * fit.scale,
    ox: fit.offX,
    oy: fit.offY,
    scale: fit.scale,
  }
}

export function dividerCenters(
  n: number,
  natSize: number,
  border: number,
  outer: boolean,
): number[] {
  const o = outer ? 1 : 0
  const cell = (natSize - (n - 1 + 2 * o) * border) / n
  const centers: number[] = []
  if (o && border > 0) centers.push(border / 2)
  for (let k = 1; k < n; k++) centers.push(o * border + k * cell + (k - 0.5) * border)
  if (o && border > 0) centers.push(natSize - border / 2)
  return centers
}

export function dividerBands(
  axis: 'v' | 'h',
  d: DisplayedImage,
  natSize: number,
  count: number,
  border: number,
  outer: boolean,
): Record<string, string>[] {
  const b = Math.max(0, border)
  const thick = Math.max(MIN_DIVIDER_PX, b * d.scale)
  return dividerCenters(count, natSize, b, outer).map((centerNat) =>
    axis === 'v'
      ? {
          left: `${d.ox + centerNat * d.scale - thick / 2}px`,
          top: `${d.oy}px`,
          width: `${thick}px`,
          height: `${d.h}px`,
        }
      : {
          left: `${d.ox}px`,
          top: `${d.oy + centerNat * d.scale - thick / 2}px`,
          width: `${d.w}px`,
          height: `${thick}px`,
        })
}

export function gridCells(width: number, height: number, rows: number, cols: number, border: number, outer: boolean) {
  const margin = outer ? border : 0
  const cellW = Math.floor((width - (cols - 1) * border - 2 * margin) / cols)
  const cellH = Math.floor((height - (rows - 1) * border - 2 * margin) / rows)
  if (!(cellW > 0 && cellH > 0)) return []
  return Array.from({ length: rows * cols }, (_, index) => {
    const row = Math.floor(index / cols)
    const col = index % cols
    return {
      x: margin + col * (cellW + border),
      y: margin + row * (cellH + border),
      w: cellW,
      h: cellH,
      label: `R${row + 1}C${col + 1}`,
    }
  })
}

export function useGridSplit(node: LGraphNode, state: StageState, publish = true) {
  const store = useStageStore()

  const sourceImageUrl = computed<string | null>(() => {
    const inp = state.inputs.find(i => i.slot === 'image')
    return inp && inp.source === 'upstream' && inp.content ? inp.content : null
  })

  const rows = ref<number>(readWidgetNum(node, 'rows', 2))
  const cols = ref<number>(readWidgetNum(node, 'cols', 2))
  const border = ref<number>(Math.max(MIN_BORDER, readWidgetNum(node, 'border', 0)))
  const outerBorder = ref<boolean>(!!getWidget(node, 'outer_border')?.value)

  function setGrid(r: number, c: number) {
    rows.value = Math.max(MIN_GRID, Math.min(MAX_GRID, r))
    cols.value = Math.max(MIN_GRID, Math.min(MAX_GRID, c))
  }

  function setBorder(v: number) {
    border.value = Math.max(MIN_BORDER, Math.round(Number.isFinite(v) ? v : 0))
  }

  function setOuterBorder(v: boolean) {
    outerBorder.value = !!v
  }

  bindWidgetCallback(node, 'rows', value => setGrid(Number(value) || MIN_GRID, cols.value))
  bindWidgetCallback(node, 'cols', value => setGrid(rows.value, Number(value) || MIN_GRID))
  bindWidgetCallback(node, 'border', value => setBorder(Number(value)))
  bindWidgetCallback(node, 'outer_border', value => setOuterBorder(Boolean(value)))
  onNodeConfigure(node, () => {
    setGrid(readWidgetNum(node, 'rows', rows.value), readWidgetNum(node, 'cols', cols.value))
    setBorder(readWidgetNum(node, 'border', border.value))
    setOuterBorder(Boolean(getWidget(node, 'outer_border')?.value))
  })

  const splitting = ref(false)
  let timer: number | null = null
  let seq = 0
  let cachedImg: HTMLImageElement | null = null
  let cachedUrl: string | null = null

  function getSourceImage(url: string): Promise<HTMLImageElement> {
    if (cachedImg && cachedUrl === url && cachedImg.complete) {
      return Promise.resolve(cachedImg)
    }
    return new Promise((resolve, reject) => {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => { cachedImg = img; cachedUrl = url; resolve(img) }
      img.onerror = reject
      img.src = url
    })
  }

  function schedule() {
    if (!publish || !sourceImageUrl.value) return
    if (timer != null) window.clearTimeout(timer)
    timer = window.setTimeout(() => { timer = null; void run() }, SCHEDULE_DELAY_MS)
  }

  async function run() {
    const url = sourceImageUrl.value
    const r = rows.value, c = cols.value
    if (!url || r < 1 || c < 1) return

    const mySeq = ++seq
    splitting.value = true
    try {
      const img = await getSourceImage(url)
      if (mySeq !== seq) return
      const b = Math.max(0, Math.round(border.value))
      const cells = gridCells(img.naturalWidth, img.naturalHeight, r, c, b, outerBorder.value)
      if (!cells.length) return

      const items: { index: string; label: string; image_url: string }[] = []
      const nodeId = String(node?.id ?? 'unknown')
      for (const [i, cell] of cells.entries()) {
        if (mySeq !== seq) return
        const { x, y, w, h, label } = cell
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('2d context unavailable')
        ctx.drawImage(img, x, y, w, h, 0, 0, w, h)
        try {
          const imageUrl = await uploadCanvas(canvas, {
            subfolder: 'comfytv/gridsplit',
            filename: `comfytv-grid-${nodeId}-${Date.now()}-${i + 1}.png`,
          })
          if (mySeq !== seq) return
          items.push({ index: String(i + 1), label, image_url: imageUrl })
        } finally {
          canvas.width = 0
        }
      }
      if (mySeq !== seq) return
      store.applyExecutedPayload(state, { output: [JSON.stringify({ images: items })] })
    } catch (e) {
      console.error('[ComfyTV/gridsplit] split failed', e)
    } finally {
      if (mySeq === seq) splitting.value = false
    }
  }

  watch([rows, cols, border, outerBorder], ([r, c, b, o]) => {
    writeWidget(node, 'rows', r)
    writeWidget(node, 'cols', c)
    writeWidget(node, 'border', b)
    writeWidget(node, 'outer_border', o)
    schedule()
  })
  watch(sourceImageUrl, () => schedule(), { immediate: true })

  onScopeDispose(() => {
    if (timer != null) window.clearTimeout(timer)
    seq++
  }, true)

  return {
    sourceImageUrl,
    rows, cols, setGrid,
    border, setBorder,
    outerBorder, setOuterBorder,
    splitting,
  }
}
