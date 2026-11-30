export const CUT_PREVIEW_GAP = 5
export const CUT_PREVIEW_MIN_TILE = 24

export function fitImageCutPreviewColumns(count: number, width: number, height: number): number {
  if (count < 2) return 1
  if (width <= 0 || height <= 0) return Math.ceil(Math.sqrt(count))

  const gap = CUT_PREVIEW_GAP
  const maxColumns = Math.max(1, Math.min(count, Math.floor((width + gap) / (CUT_PREVIEW_MIN_TILE + gap))))
  let bestColumns = 1
  let bestSize = -Infinity
  let bestEmptyCells = Infinity
  for (let columns = 1; columns <= maxColumns; columns++) {
    const rows = Math.ceil(count / columns)
    const tileSize = Math.min((width + gap) / columns, (height + gap) / rows) - gap
    const emptyCells = rows * columns - count
    // Prefer fewer empty cells if two layouts offer the same thumbnail size.
    if (tileSize > bestSize || (tileSize === bestSize && emptyCells < bestEmptyCells)) {
      bestColumns = columns
      bestSize = tileSize
      bestEmptyCells = emptyCells
    }
  }
  return bestColumns
}
