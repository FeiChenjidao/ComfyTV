import type { MaterialMapKey, MaterialScalarKey } from '@/widgets/material/types'
import { MAX_PREVIEW_LIGHT_INTENSITY, PREVIEW_LIGHTING_MODES } from '@/widgets/three/previewShading'
import { z } from 'zod'

export const MODEL_PREVIEW_LIGHTING_PROPERTY = 'comfytv_model_preview_lighting'

const customLightSchema = z.object({
  rotation: z.tuple([z.number(), z.number(), z.number()]),
  color: z.string().regex(/^#[\da-f]{6}$/i),
  intensity: z.number().min(0).max(MAX_PREVIEW_LIGHT_INTENSITY),
})

const previewLightingSchema = z.object({
  mode: z.enum(PREVIEW_LIGHTING_MODES),
  lights: z.array(customLightSchema),
})

export type ModelPreviewLightingState = z.infer<typeof previewLightingSchema>

export function readModelPreviewLighting(raw: unknown): ModelPreviewLightingState {
  const saved = previewLightingSchema.safeParse(raw)
  if (saved.success) return saved.data
  return {
    mode: 'default',
    lights: [
      { rotation: [0, 0, 0], color: '#ffffff', intensity: 1.4 },
      { rotation: [0, 160, 0], color: '#ffffff', intensity: 0.5 },
    ],
  }
}

export type PreviewPbrKey = Exclude<MaterialScalarKey, 'ior'>

export type PreviewPbrState = Record<PreviewPbrKey, number>

export interface PreviewMapSlot {
  key: MaterialMapKey
  previewUrl: string | null
  source: 'custom' | 'embedded' | 'empty'
  count: number
  fileName?: string
}

export interface ModelViewerStats {
  vertices: number
  triangles: number
  meshes: number
  materials: number
  size: [number, number, number]
}

export const DEFAULT_PREVIEW_PBR: PreviewPbrState = {
  metalness: 1,
  roughness: 1,
  transmission: 1,
  opacity: 1,
  clearcoat: 1,
  clearcoatRoughness: 1,
  emissiveIntensity: 1,
  normalScale: 1,
  aoMapIntensity: 1,
}

export const PREVIEW_PBR_RANGES: Record<
  PreviewPbrKey,
  { min: number; max: number; step: number }
> = {
  metalness: { min: 0, max: 2, step: 0.01 },
  roughness: { min: 0, max: 2, step: 0.01 },
  transmission: { min: 0, max: 2, step: 0.01 },
  opacity: { min: 0, max: 1, step: 0.01 },
  clearcoat: { min: 0, max: 2, step: 0.01 },
  clearcoatRoughness: { min: 0, max: 2, step: 0.01 },
  emissiveIntensity: { min: 0, max: 4, step: 0.01 },
  normalScale: { min: 0, max: 2, step: 0.01 },
  aoMapIntensity: { min: 0, max: 2, step: 0.01 },
}
