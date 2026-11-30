export const IMAGE_PREVIEW_GAP = 5
export const IMAGE_PREVIEW_MIN_TILE = 24

export function fitImagePreviewColumns(count: number, width: number, height: number, labelHeight = 0): number {
  if (count < 2) return 1
  if (width <= 0 || height <= 0) return Math.ceil(Math.sqrt(count))

  const gap = IMAGE_PREVIEW_GAP
  const maxColumns = Math.max(1, Math.min(count, Math.floor((width + gap) / (IMAGE_PREVIEW_MIN_TILE + gap))))
  let bestColumns = 1
  let bestSize = -Infinity
  let bestEmptyCells = Infinity
  for (let columns = 1; columns <= maxColumns; columns++) {
    const rows = Math.ceil(count / columns)
    const tileSize = Math.min((width + gap) / columns - gap, (height + gap) / rows - gap - labelHeight)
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
