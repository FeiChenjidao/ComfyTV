import { computed, ref, watch, type Ref } from 'vue'

import { fetchWorkflowConfig } from '@/api'
import { useBoundOptionKeys } from '@/composables/stages/useBoundOptionKeys'
import { comboOptionsVersion } from '@/composables/stages/workflowCombo'
import type { LGraphNode } from '@/lib/comfyApp'
import { bindWidgetCallback, getWidget, onNodeConfigure } from '@/utils/widget'

export type BoundOptionControl = 'toggle' | 'number' | 'combo' | 'text'

export interface BoundOptionMeta {
  key: string
  control: BoundOptionControl
  options?: string[]
  min?: number
  max?: number
  step?: number
  precision?: number
  label?: string
  tooltip?: string
  defaultValue?: string
  advanced?: boolean
}

interface ExposedOption {
  node_id: string
  widget_name: string
  widget_type: string
  widget_props?: Record<string, unknown> | null
  stage_binding?: string | null
  override_value?: string | null
  current_value?: unknown
}

interface OptionConfig {
  exposed_widgets: ExposedOption[]
  prune_when_missing?: Array<{
    when?: string
    if?: string
    drop_nodes?: Array<string | number>
  }> | null
}

const optionKey = (w: ExposedOption) =>
  w.stage_binding?.startsWith('option:') ? w.stage_binding.slice(7) : null

const isSet = (value: unknown) => value != null && value !== 'random_int31'

function comboValues(props: Record<string, unknown>): string[] {
  const values = props.values ?? props.options
  return Array.isArray(values) ? values.map(String) : []
}

function fallbackValue(w: ExposedOption, props = w.widget_props ?? {}): unknown {
  if (isSet(w.override_value) && w.override_value !== '') return w.override_value
  if (isSet(w.current_value)) return w.current_value
  if (isSet(props.default)) return props.default
  return comboValues(props)[0]
}

/** Only mirror explicit node-pruning rules; image-slot pruning leaves the node active. */
export function inactiveImageBranchNodes(config: OptionConfig, slots: ReadonlySet<number>): Set<string> {
  const dropped = new Set<string>()
  for (const rule of config.prune_when_missing ?? []) {
    const mode = String(rule.if ?? 'missing').toLowerCase()
    if (mode !== 'missing' && mode !== 'present') continue
    const when = rule.when ?? ''
    const sides = /^upstream_image:(any|none)\[(\d+(?:,\d+)*)\]$/.exec(when)
    const count = /^upstream_image:count_(lt|le|gt|ge|eq)\[(\d+)\]$/.exec(when)
    const slot = /^upstream_image:(?:value|annotated|masked)\[(\d+)\]$/.exec(when)
    let matches = false
    if (sides) {
      const any = sides[2]!.split(',').some(i => slots.has(Number(i)))
      matches = sides[1] === 'any' ? any : !any
    } else if (count) {
      const n = Number(count[2])
      matches = ({ lt: slots.size < n, le: slots.size <= n, gt: slots.size > n,
        ge: slots.size >= n, eq: slots.size === n } as Record<string, boolean>)[count[1]!] ?? false
    } else if (slot) {
      matches = slots.has(Number(slot[1])) === (mode === 'present')
    }
    if (matches) for (const id of rule.drop_nodes ?? []) dropped.add(String(id))
  }
  return dropped
}

/**
 * Resolve against each node's own DynamicCombo parent, including literal/pinned
 * parents. Never union enum/range constraints from inactive branches.
 */
export function boundOptionMetaFromConfig(
  config: OptionConfig,
  keys: ReadonlySet<string>,
  readValue: (key: string) => unknown = () => undefined,
  imageSlots?: ReadonlySet<number>,
): Map<string, BoundOptionMeta> {
  const widgets = config.exposed_widgets
  const dropped = imageSlots ? inactiveImageBranchNodes(config, imageSlots) : new Set<string>()
  const byWidget = new Map(widgets.map(w => [`${w.node_id}\0${w.widget_name}`, w]))

  function valueOf(w: ExposedOption, props: Record<string, unknown>): unknown {
    const key = optionKey(w)
    const live = key ? readValue(key) : undefined
    if (isSet(live)) return live
    if (w.stage_binding?.startsWith('literal:')) return w.stage_binding.slice(8)
    return fallbackValue(w, props)
  }

  function activeProps(w: ExposedOption, seen = new Set<ExposedOption>()): Record<string, unknown> | null {
    if (seen.has(w)) return null
    seen.add(w)
    const props = w.widget_props ?? {}
    const parentName = props.dynamic_parent
    if (typeof parentName !== 'string') return props
    const parent = byWidget.get(`${w.node_id}\0${parentName}`)
    if (!parent) return null
    const parentProps = activeProps(parent, seen)
    if (!parentProps) return null
    const active = String(valueOf(parent, parentProps) ?? '')
    const when = props.dynamic_when
    if (Array.isArray(when) && !when.map(String).includes(active)) return null
    const variants = props.dynamic_options as Record<string, Record<string, unknown>> | undefined
    return variants?.[active] ? { ...props, ...variants[active] } : props
  }

  const next = new Map<string, BoundOptionMeta>()
  for (const w of widgets) {
    const key = optionKey(w)
    if (!key || !keys.has(key) || dropped.has(w.node_id)) continue
    const props = activeProps(w)
    if (!props) continue
    const type = String(props.type ?? w.widget_type).toUpperCase()
    const rawDefault = fallbackValue(w, props)
    const meta: BoundOptionMeta = {
      key,
      control: type === 'BOOLEAN' ? 'toggle' : type === 'COMBO' ? 'combo'
        : type === 'INT' || type === 'FLOAT' ? 'number' : 'text',
      label: key,
      defaultValue: rawDefault == null ? undefined : String(rawDefault),
      advanced: props.advanced === true,
      tooltip: typeof props.tooltip === 'string' ? props.tooltip : undefined,
    }
    if (type === 'COMBO') meta.options = comboValues(props)
    if (meta.control === 'number') {
      for (const field of ['min', 'max', 'step'] as const) {
        if (typeof props[field] === 'number') meta[field] = props[field]
      }
      meta.step ??= type === 'INT' ? 1 : 0.1
      meta.precision = type === 'INT' ? 0 : undefined
    }
    const previous = next.get(key)
    if (!previous || (previous.advanced && !meta.advanced)) next.set(key, meta)
    else if (previous.defaultValue == null && meta.defaultValue != null) {
      next.set(key, { ...previous, defaultValue: meta.defaultValue })
    }
  }
  return next
}

export function useBoundOptionMeta(
  getNode: () => LGraphNode | undefined,
  workflowKind: Ref<string | null | undefined> | (() => string | null | undefined),
  options?: {
    readValue?: (key: string) => unknown
    imageSlots?: () => ReadonlySet<number>
  },
): {
  metaByKey: Ref<Map<string, BoundOptionMeta>>
  refresh: () => Promise<void>
} {
  const config = ref<OptionConfig | null>(null)
  const { keys: boundKeys } = useBoundOptionKeys(getNode, workflowKind)
  const metaByKey = computed(() => config.value
    ? boundOptionMetaFromConfig(config.value, boundKeys.value, options?.readValue, options?.imageSlots?.())
    : new Map<string, BoundOptionMeta>())
  const kindOf = () => String((typeof workflowKind === 'function' ? workflowKind() : workflowKind.value) ?? '')
  let refreshId = 0
  let activeRequest = ''

  async function refresh() {
    const id = ++refreshId
    const kind = kindOf()
    const label = String(getWidget(getNode(), 'workflow')?.value ?? '')
    const request = `${kind}:${label}`
    if (request !== activeRequest) {
      activeRequest = request
      config.value = null
    }
    if (!kind || !label) {
      config.value = null
      return
    }
    try {
      const cfg = await fetchWorkflowConfig(kind, label)
      if (id !== refreshId || kind !== kindOf()
        || label !== String(getWidget(getNode(), 'workflow')?.value ?? '')) return
      config.value = cfg
    } catch {
      if (id === refreshId) config.value = null
    }
  }

  watch(
    () => [kindOf(), String(getWidget(getNode(), 'workflow')?.value ?? ''), comboOptionsVersion.value],
    () => { void refresh() },
    { immediate: true },
  )
  bindWidgetCallback(getNode(), 'workflow', () => { queueMicrotask(() => { void refresh() }) })
  onNodeConfigure(getNode(), () => { void refresh() })
  return { metaByKey, refresh }
}
