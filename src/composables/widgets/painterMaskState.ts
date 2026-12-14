import type { LGraphNode } from '@/lib/comfyApp'
import type { PainterMode } from './nativeMaskEditor'
import { markNodeChanged, readWidgetStr, writeWidget } from '@/utils/widget'

const MASK_PROP = 'comfytv_painter_mask'
const LEGACY_SOURCE_PROP = 'comfytv_painter_source'

export function painterSourceKey(url: string): string {
  try {
    const { origin, pathname, searchParams } = new URL(url, window.location.href)
    const filename = searchParams.get('filename')
    if (origin === window.location.origin && (pathname === '/view' || pathname === '/api/view') && filename) {
      return JSON.stringify([searchParams.get('type') || 'output', searchParams.get('subfolder') ?? '', filename])
    }
  } catch { /* retain non-standard image URLs */ }
  return url
}

interface SavedMask {
  source: string
  path: string
  editor?: string
  preview?: string
  mode?: PainterMode
}

function savedMask(node?: LGraphNode): SavedMask | undefined {
  const value = node?.properties?.[MASK_PROP] as Partial<SavedMask> | undefined
  if (value?.source && typeof value.path === 'string') return value as SavedMask
}

export function painterMaskForSource(node: LGraphNode, url: string): SavedMask | undefined {
  const mask = savedMask(node)
  return mask?.source === painterSourceKey(url) ? mask : undefined
}

function updateWidget(node: LGraphNode, name: string, path: string): boolean {
  if (readWidgetStr(node, name, '') === path) return false
  writeWidget(node, name, path)
  return true
}

export function syncPainterMask(node: LGraphNode | undefined, url: string, widget = 'mask_data'): string {
  if (!node) return ''
  const source = painterSourceKey(url)
  let record = savedMask(node)
  let migrated = false
  const widgetPath = readWidgetStr(node, widget, '')
  // Older shipped workflows use example.png as a placeholder for an empty mask.
  if (!record && widgetPath && widgetPath !== 'example.png') {
    const legacySource = node.properties?.[LEGACY_SOURCE_PROP]
    record = { source: typeof legacySource === 'string' && legacySource ? legacySource : source, path: widgetPath }
    ;(node.properties ??= {})[MASK_PROP] = record
    migrated = true
  }
  const path = record?.source === source ? record.path : ''
  if (updateWidget(node, widget, path) || migrated) markNodeChanged(node)
  return path
}

export function storePainterMask(node: LGraphNode | undefined, url: string, widget: string, path: string,
                                 editor?: { editor: string; preview: string; mode?: PainterMode }): void {
  if (!node) return
  const source = painterSourceKey(url)
  const props = node.properties ??= {}
  if (path || editor) {
    props[MASK_PROP] = { source, path, ...editor }
    props[LEGACY_SOURCE_PROP] = source
  } else if (savedMask(node)?.source === source) {
    delete props[MASK_PROP]
    delete props[LEGACY_SOURCE_PROP]
  }
  updateWidget(node, widget, path)
  markNodeChanged(node)
}
