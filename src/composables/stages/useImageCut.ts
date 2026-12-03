import { computed, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue'

import { clampCropRect, cropToCanvas, defaultCropBox, useCropStage } from '@/composables/stages/useCropStage'
import {
  assignFaceLabel, cellsFromSplits, CUSTOM_SPLIT_MAX_TILES, ensureFaceLabels,
  FACE_LABELS, isFaceLabel, orderByFaceLabels, sortedUnique, syncCustomSplitOutputs, useCustomSplit, useSplitLines,
  type FaceLabel, type SplitAxis,
} from '@/composables/stages/useCustomSplit'
import { clampGridCount, gridCells, gridDividerPositions, useGridSplit, type GridDividers } from '@/composables/stages/useGridSplit'
import type { LGraphNode } from '@/lib/comfyApp'
import { useStageStore, type StageState } from '@/stores/stageStore'
import { uploadCanvas } from '@/utils/uploadCanvas'
import { bindWidgetCallback, markNodeChanged, onNodeConfigure, readWidgetNum, readWidgetStr, writeWidget } from '@/utils/widget'

export const IMAGE_CUT_EDITORS = ['crop', 'split'] as const
type CutMode = 'crop' | 'grid' | 'custom'
const FIRST_TILE_SLOT = 2
const FACE_WIDGETS = { crop: 'crop_face_labels', grid: 'grid_face_labels' }
const GRID_DIVIDERS_PROPERTY = 'comfytv_cut_grid_dividers'
const SPLIT_MODE_PROPERTY = 'comfytv_cut_split_mode'
type FaceMap = Record<string, FaceLabel>

function parseFaceMap(raw: unknown): FaceMap {
  try {
    const parsed: unknown = JSON.parse(String(raw))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter(([, face]) =>
      typeof face === 'string' && isFaceLabel(face)))
  } catch {
    return {}
  }
}

function cutMode(value: unknown): CutMode {
  return value === 'grid' || value === 'custom' ? value : 'crop'
}

function readGridDividers(node: LGraphNode): GridDividers {
  const saved = node.properties?.[GRID_DIVIDERS_PROPERTY] as GridDividers | undefined
  return {
    v: Array.isArray(saved?.v) ? sortedUnique(saved.v) : undefined,
    h: Array.isArray(saved?.h) ? sortedUnique(saved.h) : undefined,
  }
}

function evenlySpaced(dividers: number[]): boolean {
  return dividers.every((position, i) => Math.abs(position - (i + 1) / (dividers.length + 1)) < 1e-6)
}

export function useImageCut(node: LGraphNode, state: StageState) {
  const store = useStageStore()
  const crop = useCropStage(node, state, false)
  const grid = useGridSplit(node, state, false)
  const custom = useCustomSplit(node, state, false)
  const { annotating, selectedFace, toggleAnnotating } = custom
  const { sourceImageUrl } = crop
  const mode = ref(cutMode(readWidgetStr(node, 'cut_mode', 'crop')))
  let lastSplitMode: 'grid' | 'custom' = mode.value === 'custom' ||
    (mode.value === 'crop' && node.properties?.[SPLIT_MODE_PROPERTY] === 'custom') ? 'custom' : 'grid'
  const editorMode = computed(() => mode.value === 'crop' ? 'crop' : 'split')
  const selected = ref(readWidgetNum(node, 'selected_index', 1) - 1)
  const image = shallowRef<HTMLImageElement | null>(null)
  const busy = ref(false)
  const failed = ref(false)
  const generatingModel = ref(false)
  const labels = {
    crop: ref(parseFaceMap(readWidgetStr(node, FACE_WIDGETS.crop, '{}'))),
    grid: ref(parseFaceMap(readWidgetStr(node, FACE_WIDGETS.grid, '{}'))),
  }
  const gridDividers = ref(readGridDividers(node))
  let draggingLine = false
  let pendingSplitChange = false

  function noteSplitChange() {
    if (draggingLine) pendingSplitChange = true
    else void nextTick(() => markNodeChanged(node))
  }

  function saveGridDividers(dividers: GridDividers) {
    gridDividers.value = dividers
    if (dividers.v || dividers.h) {
      ;(node.properties ??= {})[GRID_DIVIDERS_PROPERTY] = dividers
    } else if (node.properties) {
      delete node.properties[GRID_DIVIDERS_PROPERTY]
    }
    noteSplitChange()
  }

  function editorDividers(axis: SplitAxis) {
    const vertical = axis === 'v'
    const freeform = vertical ? custom.vSplits : custom.hSplits
    return computed({
      get: () => mode.value !== 'grid' ? freeform.value : gridDividers.value[axis] ?? sortedUnique(gridDividerPositions(
        (vertical ? image.value?.naturalWidth : image.value?.naturalHeight) ?? 0,
        (vertical ? grid.cols : grid.rows).value, grid.border.value, grid.outerBorder.value,
      )),
      set: (positions: number[]) => {
        if (mode.value === 'grid') saveGridDividers({ ...gridDividers.value, [axis]: positions })
        else {
          freeform.value = positions
          noteSplitChange()
        }
      },
    })
  }

  const splitLines = useSplitLines(editorDividers('v'), editorDividers('h'))
  const split = {
    ...custom, ...splitLines, stampCell: stampTile,
    beginLineDrag(...args: Parameters<typeof splitLines.beginLineDrag>) {
      draggingLine = splitLines.beginLineDrag(...args)
      return draggingLine
    },
    endLineDrag() {
      splitLines.endLineDrag()
      draggingLine = false
      if (pendingSplitChange) {
        pendingSplitChange = false
        noteSplitChange()
      }
    },
  }
  const gridPresetActive = computed(() => mode.value === 'grid'
    ? !gridDividers.value.v && !gridDividers.value.h
    : evenlySpaced(custom.vSplits.value) && evenlySpaced(custom.hSplits.value))
  watch(mode, next => {
    if (next !== 'crop') lastSplitMode = next
    split.endLineDrag()
    split.selected.value = null
  }, { flush: 'sync' })

  function setEditorMode(next: typeof IMAGE_CUT_EDITORS[number]) {
    setMode(next === 'crop' ? 'crop' : lastSplitMode)
  }

  function applyGridPreset(rows: number, cols: number) {
    split.endLineDrag()
    split.selected.value = null
    if (mode.value === 'custom') {
      // Existing custom layouts keep their annotations and per-tile sockets.
      custom.vSplits.value = sortedUnique(gridDividerPositions(0, clampGridCount(cols), 0, false))
      custom.hSplits.value = sortedUnique(gridDividerPositions(0, clampGridCount(rows), 0, false))
      noteSplitChange()
    } else {
      grid.setGrid(rows, cols)
      saveGridDividers({})
      setMode('grid')
    }
  }

  let timer: number | undefined
  let revision = 0
  let output: { revision: number; urls: string[]; batch: string; tileUrls: Array<string | null> } | null = null

  const tiles = computed(() => {
    const img = image.value
    if (!img) return []
    const { naturalWidth: width, naturalHeight: height } = img
    const activeMode = mode.value
    const slices = activeMode === 'grid'
      ? gridCells(width, height, grid.rows.value, grid.cols.value, grid.border.value, grid.outerBorder.value, gridDividers.value)
      : activeMode === 'custom'
        ? cellsFromSplits(custom.vSplits.value, custom.hSplits.value, width, height)
        : crop.boxes.value.filter(box => box.width > 0 && box.height > 0)
          .map((box, i) => ({ x: box.x, y: box.y, w: box.width, h: box.height, label: `${i + 1}`, id: box.id }))
    return slices.map((slice, index) => {
      const { sx, sy, sw, sh } = clampCropRect({
        x: slice.x, y: slice.y, width: slice.w, height: slice.h,
      }, width, height)
      const id = 'id' in slice ? String(slice.id) : slice.label
      const face = activeMode === 'custom'
        ? custom.cellLabels.value[index]
        : labels[activeMode].value[id]
      const faceLabel = face && isFaceLabel(face) ? face : undefined
      return { index, id, x: sx, y: sy, width: sw, height: sh, faceLabel, label: faceLabel ?? slice.label }
    })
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
    ;(node.properties ??= {})[SPLIT_MODE_PROPERTY] = lastSplitMode
    writeWidget(node, 'cut_mode', next, { fireCallback: false })
    markNodeChanged(node)
  }

  function setFaceMap(activeMode: 'crop' | 'grid', value: FaceMap) {
    labels[activeMode].value = value
    writeWidget(node, FACE_WIDGETS[activeMode], JSON.stringify(value), { fireCallback: false })
    markNodeChanged(node)
  }

  function setFaceLabels(activeMode: 'crop' | 'grid', faces: string[]) {
    setFaceMap(activeMode, Object.fromEntries(tiles.value.flatMap((tile, i) => {
      const face = faces[i]
      return face && isFaceLabel(face) ? [[tile.id, face]] : []
    })))
  }

  function stampTile(index: number) {
    const tile = tiles.value[index]
    if (!annotating.value || !tile) return
    const activeMode = mode.value
    if (activeMode === 'custom') {
      custom.stampCell(index)
      markNodeChanged(node)
      return
    }
    select(index)
    const face = tile.faceLabel === selectedFace.value ? '' : selectedFace.value
    setFaceLabels(activeMode, assignFaceLabel(tiles.value.map(tile => tile.faceLabel ?? ''), index, face))
  }

  for (const kind of ['crop', 'grid'] as const) {
    bindWidgetCallback(node, FACE_WIDGETS[kind], value => { labels[kind].value = parseFaceMap(value) })
  }

  bindWidgetCallback(node, 'cut_mode', value => { mode.value = cutMode(value) })
  bindWidgetCallback(node, 'selected_index', value => select(Number(value) - 1))
  onNodeConfigure(node, () => {
    mode.value = cutMode(readWidgetStr(node, 'cut_mode', 'crop'))
    if (mode.value === 'crop') lastSplitMode = node.properties?.[SPLIT_MODE_PROPERTY] === 'custom' ? 'custom' : 'grid'
    gridDividers.value = readGridDividers(node)
    selected.value = readWidgetNum(node, 'selected_index', 1) - 1
    labels.crop.value = parseFaceMap(readWidgetStr(node, FACE_WIDGETS.crop, '{}'))
    labels.grid.value = parseFaceMap(readWidgetStr(node, FACE_WIDGETS.grid, '{}'))
  })

  watch(crop.boxes, boxes => {
    const ids = new Set(boxes.map(box => box.id))
    const entries = Object.entries(labels.crop.value)
    if (entries.some(([id]) => !ids.has(id))) {
      setFaceMap('crop', Object.fromEntries(entries.filter(([id]) => ids.has(id))))
    }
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
    const { batch, urls, tileUrls } = output
    const picked = urls[selectedTile.value.index]
    if (!picked) return
    const slots = [batch, picked, ...tileUrls]
    state.pickedIndex = selectedTile.value.index + 1
    store.setOutputSlots(state, Array.from({ length: Math.max(state.outputs.length, slots.length) },
      (_, i) => slots[i] ?? null))
  }

  function individualOutputs(items: Array<{ label: string; image_url: string }>, activeMode: CutMode) {
    const candidates = activeMode === 'custom' ? items : items.filter(item => isFaceLabel(item.label))
    const pending = new Map(orderByFaceLabels(candidates, item => item.label)
      .map(item => [item.label, item] as const))
    const slots = new Map<number, { label: string; image_url?: string }>()
    const reservedFaces = new Set<FaceLabel>()
    // A wired face keeps its socket number, even in a mode where that face is absent.
    for (const [i, slot] of (node.outputs ?? []).slice(FIRST_TILE_SLOT, FIRST_TILE_SLOT + CUSTOM_SPLIT_MAX_TILES).entries()) {
      const label = slot.name
      if (!slot.links?.length || !isFaceLabel(label) || reservedFaces.has(label)) continue
      reservedFaces.add(label)
      slots.set(i, pending.get(label) ?? { label })
      pending.delete(label)
    }
    let i = 0
    for (const item of pending.values()) {
      while (slots.has(i)) i++
      if (i >= CUSTOM_SPLIT_MAX_TILES) break
      slots.set(i++, item)
    }
    const count = Math.max(0, ...Array.from(slots.keys(), slot => slot + 1))
    return Array.from({ length: count }, (_, slot) => slots.get(slot) ?? { label: '' })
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
      const outputs = individualOutputs(items, activeMode)
      syncCustomSplitOutputs(node, outputs, FIRST_TILE_SLOT)
      output = {
        revision: current, urls, batch: JSON.stringify({ images: items }),
        tileUrls: outputs.map(view => view.image_url ?? null),
      }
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
    if (generatingModel.value || !tiles.value.length) return false
    generatingModel.value = true
    const activeMode = mode.value
    try {
      if (!tiles.value.some(tile => tile.faceLabel)) {
        if (activeMode === 'custom') custom.applyAutoFaceLabels()
        else setFaceLabels(activeMode, ensureFaceLabels([], tiles.value.length))
      }
      await nextTick()
      if (mode.value !== activeMode || !tiles.value.length) return false
      window.clearTimeout(timer)
      const current = revision
      if (output?.revision !== current && !await render(current)) return false
      const { spawnModel3DFromCustomSplit } = await import('@/composables/stages/spawnFollowUp')
      if (current === revision) {
        const faces = FACE_LABELS.filter(face => tiles.value.some(tile => tile.faceLabel === face))
        return !!spawnModel3DFromCustomSplit(node, faces)
      }
      return false
    } finally {
      generatingModel.value = false
    }
  }

  return {
    crop, grid, split, sourceImageUrl, image, mode, editorMode, setEditorMode, setMode, applyGridPreset, gridPresetActive, tiles,
    selectedTile, select, busy, failed, annotating, selectedFace, toggleAnnotating,
    stampTile, generateModel, generatingModel,
  }
}
