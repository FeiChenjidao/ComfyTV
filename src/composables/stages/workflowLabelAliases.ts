import { markNodeChanged } from '@/utils/widget'

const WORKFLOW_LABEL_ALIASES: Record<string, Record<string, string>> = {
  image: {
    NanoBanana2: 'NanoBanana 3',
    'NanoBanana 2.1': 'NanoBanana 3',
    'GPT_Image_2.5': 'GPT_Image_2.6',
  },
  model: { Meshy: 'Meshy Multi' },
  erase: { 'LaMa Erase': 'Online GPT Erase' },
  inpaint: { 'Nanobanana 局部重绘': 'NanoBanana 3 局部重绘' },
  'layer-separation': { 'Seedream5.0Pro 图层分离': 'Seedream5.5 图层分离' },
}

export function canonicalWorkflowLabel(kind: string, label: unknown): string {
  const value = String(label ?? '')
  return WORKFLOW_LABEL_ALIASES[kind]?.[value] ?? value
}

export function migrateWorkflowLabel(node: any, kind: string): boolean {
  const widget = node?.widgets?.find((item: any) => item.name === 'workflow')
  if (!widget) return false
  const current = String(widget.value ?? '')
  const next = canonicalWorkflowLabel(kind, current)
  if (next === current) return false
  const options = widget.options?.values
  if (Array.isArray(options) && (!options.includes(next) || options.includes(current))) return false
  widget.value = next
  markNodeChanged(node)
  return true
}
