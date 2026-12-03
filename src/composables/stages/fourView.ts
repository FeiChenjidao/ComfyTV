export const FOUR_VIEW_CLASS = 'ComfyTV.FourViewStage'
/** Socket / model-reference order; the preview has a separate visual order. */
export const FOUR_VIEW_ROLES = ['front', 'left', 'back', 'right'] as const
export type FourViewRole = (typeof FOUR_VIEW_ROLES)[number]

export function isFourViewNode(node: unknown): boolean {
  const n = node as { comfyClass?: string; type?: string } | undefined
  return (n?.comfyClass ?? n?.type) === FOUR_VIEW_CLASS
}

export function fourViewUrls(payload: string | null | undefined): Record<FourViewRole, string | null> {
  const urls: Record<FourViewRole, string | null> = { front: null, left: null, back: null, right: null }
  try {
    const data = JSON.parse(payload ?? '')
    for (const image of Array.isArray(data?.images) ? data.images : []) {
      if (FOUR_VIEW_ROLES.includes(image?.role) && typeof image.image_url === 'string' && image.image_url) {
        urls[image.role as FourViewRole] = image.image_url
      }
    }
  } catch { /* Unrun, empty or invalid results keep the four placeholders. */ }
  return urls
}
