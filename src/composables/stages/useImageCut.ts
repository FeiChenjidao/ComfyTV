import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'

import { clampCropRect, cropToCanvas, defaultCropBox, useCropStage } from '@/composables/stages/useCropStage'
import {
  cellsFromSplits, orderByFaceLabels, syncCustomSplitOutputs, useCustomSplit,
} from '@/composables/stages/useCustomSplit'
import { gridCells, useGridSplit } from '@/composables/stages/useGridSplit'
import type { LGraphNode } from '@/lib/comfyApp'
import { useStageStore, type StageState } from '@/stores/stageStore'
import { uploadCanvas } from '@/utils/uploadCanvas'
import { bindWidgetCallback, markNodeChanged, onNodeConfigure, readWidgetNum, readWidgetStr, writeWidget } from '@/utils/widget'

export const IMAGE_CUT_MODES = ['crop', 'grid', 'custom'] as const
type CutMode = typeof IMAGE_CUT_MODES[number]
const FIRST_TILE_SLOT = 2

function cutMode(value: unknown): CutMode {
  return value === 'grid' || value === 'custom' ? value : 'crop'
}

export function useImageCut(node: LGraphNode, state: StageState) {
  const store = useStageStore()
  const crop = useCropStage(node, state, false)
  const grid = useGridSplit(node, state, false)
  const custom = useCustomSplit(node, state, false)
  const { sourceImageUrl } = crop
  const mode = ref(cutMode(readWidgetStr(node, 'cut_mode', 'crop')))
  const selected = ref(readWidgetNum(node, 'selected_index', 1) - 1)
  const image = shallowRef<HTMLImageElement | null>(null)
  const busy = ref(false)
  const failed = ref(false)
  let timer: number | undefined
  let revision = 0
  let output: { revision: number; urls: string[]; batch: string } | null = null

  const tiles = computed(() => {
    const img = image.value
    if (!img) return []
    const { naturalWidth: width, naturalHeight: height } = img
    const slices = mode.value === 'grid'
      ? gridCells(width, height, grid.rows.value, grid.cols.value, grid.border.value, grid.outerBorder.value)
      : mode.value === 'custom'
        ? cellsFromSplits(custom.vSplits.value, custom.hSplits.value, width, height)
          .map((cell, i) => ({ ...cell, label: custom.cellLabels.value[i] || cell.label }))
        : crop.boxes.value.filter(box => box.width > 0 && box.height > 0)
          .map((box, i) => ({ x: box.x, y: box.y, w: box.width, h: box.height, label: `${i + 1}`, id: box.id }))
    return slices.map((slice, index) => {
      const { sx, sy, sw, sh } = clampCropRect({
        x: slice.x, y: slice.y, width: slice.w, height: slice.h,
      }, width, height)
      return {
        index, id: 'id' in slice ? String(slice.id) : '',
        x: sx, y: sy, width: sw, height: sh, label: slice.label,
      }
    })
  })
  const columns = computed(() => {
    if (mode.value === 'grid') return grid.cols.value
    if (mode.value === 'custom') return custom.vSplits.value.length + 1
    return Math.max(1, Math.ceil(Math.sqrt(tiles.value.length)))
  })
  const selectedTile = computed(() => {
    if (mode.value === 'crop') return tiles.value.find(tile => tile.id === crop.selectedId.value) ?? tiles.value[0]
    return tiles.value[Math.max(0, Math.min(selected.value, tiles.value.length - 1))]
  })

  function select(index: number) {
    const tile = tiles.value[index]
    if (!tile) return
    if (mode.value === 'crop') crop.selectBox(tile.id)
    else selected.value = index
    markNodeChanged(node)
  }

  function setMode(next: CutMode) {
    if (next === mode.value) return
    selected.value = 0
    mode.value = next
    writeWidget(node, 'cut_mode', next, { fireCallback: false })
    markNodeChanged(node)
  }

  bindWidgetCallback(node, 'cut_mode', value => { mode.value = cutMode(value) })
  bindWidgetCallback(node, 'selected_index', value => select(Number(value) - 1))
  onNodeConfigure(node, () => {
    mode.value = cutMode(readWidgetStr(node, 'cut_mode', 'crop'))
    selected.value = readWidgetNum(node, 'selected_index', 1) - 1
  })

  watch(sourceImageUrl, (url, _, onCleanup) => {
    image.value = null
    failed.value = false
    if (!url) return
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (url !== sourceImageUrl.value) return
      if (!crop.boxes.value.length) {
        const box = defaultCropBox(img.naturalWidth, img.naturalHeight)
        crop.boxes.value = [box]
        crop.selectBox(box.id)
      }
      image.value = img
    }
    img.onerror = () => {
      if (url === sourceImageUrl.value) failed.value = true
    }
    img.src = url
    onCleanup(() => { img.onload = img.onerror = null })
  }, { immediate: true })

  function publish() {
    if (!output || output.revision !== revision || !selectedTile.value) return
    const { batch, urls } = output
    const picked = urls[selectedTile.value.index]
    if (!picked) return
    const ordered = mode.value === 'custom' ? orderByFaceLabels(tiles.value, tile => tile.label) : []
    const tileSlots = (node.outputs ?? []).slice(FIRST_TILE_SLOT)
    const slots = [batch, picked, ...tileSlots.map((_, i) => {
      const tile = ordered[i]
      return tile ? urls[tile.index]! : null
    })]
    state.pickedIndex = selectedTile.value.index + 1
    store.setOutputSlots(state, Array.from({ length: Math.max(state.outputs.length, slots.length) },
      (_, i) => slots[i] ?? null))
  }

  async function render(current: number) {
    const img = image.value
    if (!img || !tiles.value.length) return false
    busy.value = true
    failed.value = false
    const activeMode = mode.value
    const slices = tiles.value
    const stamp = Date.now()
    try {
      const urls: string[] = []
      for (const tile of slices) {
        if (current !== revision) return false
        const canvas = cropToCanvas(img, tile)
        try {
          urls.push(await uploadCanvas(canvas, {
            subfolder: 'comfytv/cropper',
            filename: `comfytv-${activeMode}-${node.id}-${stamp}-${current}-${tile.index + 1}.png`,
          }))
        } finally {
          canvas.width = 0
        }
      }
      if (current !== revision) return false
      const items = slices.map(tile => ({
        index: String(tile.index + 1), label: tile.label, image_url: urls[tile.index]!,
      }))
      // Keep the batch in spatial order; the named custom sockets follow the established face order.
      if (activeMode === 'custom') {
        syncCustomSplitOutputs(node, orderByFaceLabels(items, item => item.label), FIRST_TILE_SLOT)
      }
      output = { revision: current, urls, batch: JSON.stringify({ images: items }) }
      publish()
      return true
    } catch (error) {
      if (current === revision) failed.value = true
      console.error('[ComfyTV/crop] Could not publish cut images', error)
      return false
    } finally {
      if (current === revision) busy.value = false
    }
  }

  watch([mode, sourceImageUrl, tiles], ([nextMode, nextUrl, nextTiles], [prevMode, prevUrl]) => {
    window.clearTimeout(timer)
    const current = ++revision
    busy.value = false
    if (nextMode !== prevMode || nextUrl !== prevUrl || !nextTiles.length) {
      output = null
      if (nextMode !== 'custom') syncCustomSplitOutputs(node, [], FIRST_TILE_SLOT)
      store.setOutputSlots(state, state.outputs.map(() => null))
    }
    if (nextTiles.length) timer = window.setTimeout(() => void render(current), 250)
  })
  watch(selectedTile, tile => {
    if (tile) writeWidget(node, 'selected_index', tile.index + 1, { fireCallback: false })
    publish()
  })
  onScopeDispose(() => {
    window.clearTimeout(timer)
    revision++
  })

  async function generateModel() {
    custom.applyAutoFaceLabels()
    // Let the label watcher invalidate the previous cut before rendering for Model3D.
    await Promise.resolve()
    window.clearTimeout(timer)
    if (await render(++revision)) {
      const { spawnModel3DFromCustomSplit } = await import('@/composables/stages/spawnFollowUp')
      if (mode.value === 'custom' && output?.revision === revision) spawnModel3DFromCustomSplit(node)
    }
  }

  return { crop, grid, custom, sourceImageUrl, image, mode, setMode, tiles, columns, selectedTile, select, busy, failed, generateModel }
}
