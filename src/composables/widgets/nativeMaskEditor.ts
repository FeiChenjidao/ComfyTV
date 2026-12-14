import { app } from '@/lib/comfyApp'

interface ImageRef {
  filename: string
  type: string
  subfolder: string
}

export interface NativeMaskSave {
  mask: string
  editor: string
  preview: string
}
export type PainterMode = 'erase' | 'inpaint'

interface EditorHost {
  open_maskeditor?: () => void
  clipspace_return_node?: unknown
}

async function request<T>(action: 'prepare' | 'finish', args: Record<string, string>): Promise<T> {
  const response = await app.api.fetchApi(`/comfytv/painter/${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || `Mask editor request failed (${response.status})`)
  return data
}

function annotatedRef(path: string): ImageRef {
  const parts = /^(.*?)(?: \[(input|output|temp)\])?$/.exec(path)
  if (!parts?.[1]) throw new Error('Invalid mask editor image path')
  const slash = parts[1].lastIndexOf('/')
  return { filename: parts[1].slice(slash + 1), subfolder: slash < 0 ? '' : parts[1].slice(0, slash), type: parts[2] ?? 'input' }
}

function viewRef(view: string): ImageRef {
  const query = new URL(view, window.location.href).searchParams
  const filename = query.get('filename')
  if (!filename) throw new Error('Missing mask editor image')
  return { filename, subfolder: query.get('subfolder') ?? '', type: query.get('type') ?? 'temp' }
}

export function saveNativeMask(source: string, image: string, mode: PainterMode): Promise<NativeMaskSave> {
  return request('finish', { source, image, mode })
}

function restrictNextMaskEditor(): () => void {
  const selector = '[role="dialog"] [data-testid="tool-button"][data-tool="rgbPaint"]'
  const existing = new Set(document.querySelectorAll(selector))
  const observer = new MutationObserver(() => {
    const paintPen = Array.from(document.querySelectorAll(selector)).find(button => !existing.has(button))
    if (!paintPen) return
    paintPen.closest('[role="dialog"]')?.setAttribute('data-comfytv-mask-only', '')
    stop()
  })
  const stop = () => {
    observer.disconnect()
    window.clearTimeout(timeout)
  }
  const timeout = window.setTimeout(stop, 15000)
  observer.observe(document.body, { childList: true, subtree: true })
  return stop
}

export async function openNativeMaskEditor(
  source: string, mask: string, editor: string | undefined,
  onSave: (save: Promise<NativeMaskSave>) => void,
  mode: PainterMode = 'inpaint',
): Promise<void> {
  const host = app.constructor as unknown as EditorHost
  if (!host.open_maskeditor) throw new Error('This ComfyUI frontend does not expose its Mask Editor.')
  const image = editor && mode === 'inpaint'
    ? annotatedRef(editor)
    : viewRef((await request<{ url: string }>('prepare', { source, mask })).url)
  const annotated = `${image.subfolder ? `${image.subfolder}/` : ''}${image.filename} [${image.type}]`
  let value = annotated
  // The official editor saves through an image widget on its target. A
  // detached target lets it use that contract without replacing the stage
  // input or updating a graph node's image output.
  const target = {
    id: `comfytv-mask-${crypto.randomUUID()}`,
    graph: { rootGraph: {}, setDirtyCanvas() {} },
    previewMediaType: 'image',
    images: [image],
    properties: {},
    widgets: [{
      name: 'image',
      get value() { return value },
      set value(next: string) {
        if (next === value) return
        value = next
        onSave(saveNativeMask(source, next, mode))
      },
    }],
  }
  const previous = host.clipspace_return_node
  const stopRestriction = mode === 'erase' ? restrictNextMaskEditor() : undefined
  host.clipspace_return_node = target
  try {
    host.open_maskeditor()
  } catch (error) {
    stopRestriction?.()
    throw error
  } finally {
    host.clipspace_return_node = previous
  }
}
