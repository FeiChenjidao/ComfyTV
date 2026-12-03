<template>
  <div v-if="allNames.length" class="v2-tripo">
    <ComfyTVPopover v-model:open="open" side="top" width="340px">
      <template #trigger>
        <button type="button" class="v2-tripo__chip" :aria-expanded="open" @pointerdown.stop>
          <span class="v2-tripo__chip-label">{{ chipLabel }}</span>
          <svg viewBox="0 0 10 6" fill="none" :class="['v2-tripo__chev', open && 'v2-tripo__chev--open']">
            <path d="M1 1l4 4 4-4" stroke="currentColor" stroke-width="1.4" />
          </svg>
        </button>
      </template>
      <div class="v2-tripo__pop" @pointerdown.stop>
        <p v-if="hasUnsupportedTopology" class="v2-tripo__notice" role="note">{{ t('v2.ctl.tripo35TopologyNotice') }}</p>
        <div v-for="name in allNames" :key="name" class="v2-tripo__row" :data-option="name" :data-wide="kind(name) === 'text' ? '1' : ''">
          <span class="v2-tripo__label" :title="metaByKey.get(name)?.tooltip">{{ labelOf(name) }}</span>
          <ComfyTVSelect
            v-if="kind(name) === 'combo'"
            :model-value="sv(name)"
            :options="displayOptionsOf(name)"
            :placeholder="name === 'pose_mode' ? t('v2.ctl.noPose') : undefined"
            :filterable="false"
            @update:model-value="v => writeVal(name, v)"
          />
          <div v-else-if="isSeed(name)" class="v2-tripo__seed">
            <ComfyTVNumber
              :model-value="numVal(name)"
              :min="num(name, 'min') ?? 0"
              :max="num(name, 'max') ?? 0x7fffffff"
              :step="num(name, 'step') ?? 1"
              :precision="0"
              @update:model-value="v => writeVal(name, v ?? 0)"
            />
            <button
              type="button"
              class="v2-tripo__seed-rand"
              :title="t('v2.seedream.randomSeed')"
              @pointerdown.stop
              @click.stop="randomizeSeed(name)"
            >
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M3 4.5h3.2c1.2 0 2.2.6 2.8 1.5M13 4.5h-1.8M13 4.5l-1.6-1.6M13 4.5l-1.6 1.6M13 11.5h-3.2c-1.2 0-2.2-.6-2.8-1.5M3 11.5h1.8M3 11.5l1.6-1.6M3 11.5l1.6 1.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </button>
          </div>
          <ComfyTVNumber
            v-else-if="kind(name) === 'number'"
            :model-value="numVal(name)"
            :min="num(name, 'min')"
            :max="num(name, 'max')"
            :step="num(name, 'step') ?? 1"
            :precision="metaByKey.get(name)?.precision"
            @update:model-value="v => writeVal(name, v ?? 0)"
          />
          <label v-else-if="kind(name) === 'toggle'" class="v2-tripo__check">
            <input type="checkbox" :checked="boolVal(name)" @change="e => writeVal(name, (e.target as HTMLInputElement).checked)" />
          </label>
          <textarea
            v-else
            :value="sv(name)"
            @change="e => writeVal(name, (e.target as HTMLTextAreaElement).value)"
          />
        </div>
      </div>
    </ComfyTVPopover>
  </div>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, toRef, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import ComfyTVNumber from '@/components/widgets/ComfyTVNumber.vue'
import ComfyTVPopover from '@/components/widgets/ComfyTVPopover.vue'
import ComfyTVSelect from '@/components/widgets/ComfyTVSelect.vue'
import { parseParamItems, serializeParamItems } from '@/composables/stages/useCustomParams'
import { useBoundOptionKeys } from '@/composables/stages/useBoundOptionKeys'
import { useBoundOptionMeta } from '@/composables/stages/useBoundOptionMeta'
import { currentMediaTable, subscribeMediaTable } from '@/composables/stages/mediaOrder'
import { mediaEntryUrl } from '@/composables/stages/mediaOrderSync'
import type { LGraphNode } from '@/lib/comfyApp'
import { useStageStore } from '@/stores/stageStore'
import { OPTION_LABEL_KEYS, optionLabelKey } from '@/v2/optionLabels'
import { useWidgetValues } from '@/v2/useWidgetValues'

/** Soft display order only — unknown bound keys still appear (alpha). */
const ORDER = [
  'model_version', 'mode', 'generate_type', 'style', 'face_count', 'material', 'geometry_file_format', 'texture_mode', 'polygon_count',
  'texture', 'pbr', 'bake_lighting', 'should_remesh', 'should_texture', 'ultra_mode', 'ultra_resolution',
  'tier', 'creative', 'mesh_faces', 'mesh_mode', 'is_micro',
  'topology', 'target_polycount', 'symmetry_mode', 'pose_mode', 'texture_prompt', 'texture_resolution', 'output_mode', 'export_uv', 'compress_geometry', 'use_original_alpha', 'bbox_width', 'bbox_height', 'bbox_length', 'height_cm',
  'seed', 'texture_seed', 'negative', 'texture_quality', 'geometry_quality', 'face_limit', 'quad',
  'smart_low_poly', 'auto_size', 'upscale', 'orientation', 'texture_alignment',
  'enable_image_autofix', 'tapose', 'hd_texture', 'texture_delight', 'addon_highpack',
  'bake',
]

const CHIP_SUMMARY_KEYS = [
  'model_version', 'mode', 'generate_type', 'material', 'texture', 'should_remesh', 'topology',
  'texture_resolution', 'polygon_count',
]

const SKIP_WIDGETS = new Set([
  'force_run_token', 'project_id', 'parent_output_id', 'workflow',
  'main_prompt', 'custom_params', 'selected_index', 'pool', 'append_results',
  'v2_shell', 'comfytv_stage', 'captured_image', 'meta_json',
])

const props = withDefaults(defineProps<{
  getNode: () => LGraphNode | undefined
  workflowKind?: string | null
}>(), { workflowKind: 'model' })

const { t, te } = useI18n()
const open = ref(false)
const workflowKind = toRef(props, 'workflowKind')
const { keys: boundKeys } = useBoundOptionKeys(props.getNode, workflowKind)

function trackedNames(): string[] {
  const names = new Set<string>(['custom_params', 'workflow', ...Object.keys(OPTION_LABEL_KEYS), ...ORDER])
  for (const w of (props.getNode()?.widgets ?? []) as Array<{ name?: string }>) {
    const n = String(w?.name ?? '')
    if (n && !n.startsWith('$$') && !SKIP_WIDGETS.has(n)) names.add(n)
  }
  return [...names]
}

const { values, widgetOf, write } = useWidgetValues(props.getNode, trackedNames())
const stageStore = useStageStore()
const mediaVersion = ref(0)
onScopeDispose(subscribeMediaTable(props.getNode(), () => { mediaVersion.value++ }))
const { metaByKey } = useBoundOptionMeta(props.getNode, workflowKind, {
  // Reading values here keeps branch metadata reactive without refetching it.
  readValue: name => widgetOf(name) ? values[name] : customItems().find(it => it.key === name)?.value,
  imageSlots: () => {
    void mediaVersion.value
    void stageStore.stateTick
    const node = props.getNode()
    const slots = new Set<number>()
    const table = currentMediaTable(node)
    const resolved = table.image.filter(entry => mediaEntryUrl(node, entry) || entry.src === 'link')
    resolved.forEach((_, index) => slots.add(index))
    return slots
  },
})

const names = computed(() => {
  void values.custom_params
  void metaByKey.value
  return [...boundKeys.value].sort((a, b) => {
    const ia = ORDER.indexOf(a)
    const ib = ORDER.indexOf(b)
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b)
  })
})

function rawOptionValue(name: string): unknown {
  const w = widgetOf(name)
  if (w) return values[name]
  const found = parseParamItems(String(values.custom_params ?? '{}')).find(it => it.key === name)
  if (found) return found.value
  return metaByKey.value.get(name)?.defaultValue
}

const allNames = computed(() => {
  void metaByKey.value
  for (const k of Object.keys(values)) void values[k]
  return names.value.filter(n => metaByKey.value.has(n)
    && (n !== 'upscale' || supportsInputUpscale.value)
    && !(isTripo35.value && UNSUPPORTED_TRIPO35_TOPOLOGY.includes(n)))
})

// ComfyUI shares these inputs across versions; the generation API rejects true on 3.5.
const UNSUPPORTED_TRIPO35_TOPOLOGY = ['quad', 'smart_low_poly']
const isTripo35 = computed(() => metaByKey.value.has('model_version')
  && String(rawOptionValue('model_version') ?? '').startsWith('v3.5-'))
const hasUnsupportedTopology = computed(() => isTripo35.value
  && UNSUPPORTED_TRIPO35_TOPOLOGY.some(name => metaByKey.value.has(name)))
watchEffect(() => {
  if (!isTripo35.value) return
  for (const name of UNSUPPORTED_TRIPO35_TOPOLOGY) {
    // Track saved values too, including edits made outside this panel.
    if (metaByKey.value.has(name) && rawOptionValue(name) !== false) writeVal(name, false)
  }
}, { flush: 'post' })

// The native node exposes this toggle for all versions, but Tripo accepts it only on 3.5.
const supportsInputUpscale = computed(() => String(rawOptionValue('model_version') ?? '').startsWith('v3.5-'))
watch([supportsInputUpscale, metaByKey], ([supported]) => {
  if (!supported && metaByKey.value.has('upscale')) writeVal('upscale', false)
}, { flush: 'post', immediate: true })

function kind(name: string): 'combo' | 'number' | 'toggle' | 'text' {
  void metaByKey.value
  const meta = metaByKey.value.get(name)
  if (meta?.control === 'combo' || meta?.control === 'number' || meta?.control === 'toggle') {
    return meta.control
  }
  const w = widgetOf(name)
  if (w) {
    const t = String(w.type ?? '').toLowerCase()
    if (Array.isArray(w.options?.values) && w.options!.values!.length) return 'combo'
    if (t === 'combo') return 'combo'
    if (t === 'number' || t === 'slider' || t === 'int' || t === 'float') return 'number'
    if (t === 'boolean' || t === 'toggle' || typeof w.value === 'boolean') return 'toggle'
  }
  if (meta?.control === 'text') return 'text'
  return 'text'
}

const LABELS: Record<string, string> = {
  model_version: '模型', mode: '模式', material: '材质',
  geometry_file_format: '几何格式', texture_mode: '纹理模式', polygon_count: '面数预设',
  texture: '纹理', pbr: 'PBR', should_remesh: '重拓扑', should_texture: '纹理', ultra_mode: 'Ultra',
  seed: '种子', negative: '负面提示词', texture_quality: '纹理质量', geometry_quality: '几何质量',
  face_limit: '面数限制', quad: '四边面', smart_low_poly: '智能低模', auto_size: '自动尺寸',
  orientation: '方向', texture_alignment: '纹理对齐',
  tapose: 'T/A Pose', hd_texture: 'HD 纹理', texture_delight: '去除烘焙光照', addon_highpack: 'HighPack',
  tier: '档位', creative: '创意', mesh_faces: '面数', mesh_mode: '网格模式', is_micro: '微细节',
  topology: '拓扑', target_polycount: '目标面数',
  symmetry_mode: '对称', pose_mode: '姿态', texture_prompt: '纹理提示词',
  texture_resolution: '纹理分辨率', output_mode: '输出模式',
  export_uv: '导出 UV', compress_geometry: '压缩几何',
  use_original_alpha: '保留透明', bbox_width: '包围盒宽', bbox_height: '包围盒高',
  bbox_length: '包围盒长', height_cm: '身高(cm)',
  texture_seed: '纹理种子', ultra_resolution: 'Ultra 分辨率', enable_image_autofix: '图像自动修复',
}

function labelOf(name: string): string {
  const key = optionLabelKey(name)
  if (key && te(key)) return String(t(key))
  if (LABELS[name]) return LABELS[name]
  const metaLabel = metaByKey.value.get(name)?.label
  if (metaLabel && metaLabel !== name) return metaLabel
  return name.replace(/_/g, ' ')
}

const chipLabel = computed(() => {
  void metaByKey.value
  for (const k of Object.keys(values)) void values[k]
  const parts: string[] = []
  for (const name of CHIP_SUMMARY_KEYS) {
    if (!allNames.value.includes(name)) continue
    const k = kind(name)
    if (k === 'toggle') {
      if (boolVal(name)) parts.push(labelOf(name))
      continue
    }
    if (k === 'text') continue
    const v = sv(name)
    if (!v) continue
    parts.push(v)
    if (parts.length >= 3) break
  }
  if (parts.length) return parts.join(' · ')
  const n = allNames.value.length
  return n ? `${t('v2.params')} · ${n}` : t('v2.params')
})

function customItems() {
  return parseParamItems(String(values.custom_params ?? '{}'))
}

function readRaw(name: string): unknown {
  return rawOptionValue(name)
}

function sv(name: string): string {
  const v = readRaw(name)
  if (v == null || v === 'random_int31' || (v === '' && !optionsOf(name).includes(''))) {
    const fallback = metaByKey.value.get(name)?.defaultValue
    if (fallback != null && fallback !== '' && fallback !== 'random_int31') return String(fallback)
    const opts = optionsOf(name)
    if (opts.length) return opts[0]!
    return ''
  }
  return String(v)
}

function numVal(name: string): number | null {
  const raw = readRaw(name)
  if (raw == null || raw === '' || raw === 'random_int31') {
    const fallback = metaByKey.value.get(name)?.defaultValue
    const n = Number(fallback)
    return Number.isFinite(n) ? n : null
  }
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

function randomizeSeed(name: string) {
  const min = Math.max(0, num(name, 'min') ?? 0)
  const max = Math.min(Number.MAX_SAFE_INTEGER, num(name, 'max') ?? 0x7fffffff)
  writeVal(name, min + Math.floor(Math.random() * (max - min + 1)))
}

function isSeed(name: string): boolean {
  return name === 'seed' || name.endsWith('_seed')
}

/** Apply the active branch's constraints to saved values as well as new edits. */
watch(
  [allNames, metaByKey],
  () => {
    for (const name of allNames.value) {
      const k = kind(name)
      if (k === 'text') continue
      const raw = widgetOf(name) ? values[name] : customItems().find(it => it.key === name)?.value
      if (k === 'combo' && optionsOf(name).includes(String(raw))) continue
      if (k !== 'combo' && raw != null && raw !== '' && raw !== 'random_int31') {
        if (k === 'number') writeVal(name, raw)
        continue
      }
      const meta = metaByKey.value.get(name)
      let next: unknown = meta?.defaultValue
      if (k === 'combo' && !optionsOf(name).includes(String(next))) next = optionsOf(name)[0]
      if (next == null || next === '' || next === 'random_int31') {
        if (k === 'combo') next = optionsOf(name)[0]
        else if (isSeed(name)) next = 0
        else next = undefined
      }
      if (next == null || (next === '' && k !== 'combo')) continue
      if (k === 'number' || isSeed(name)) {
        const n = Number(next)
        if (!Number.isFinite(n)) continue
        writeVal(name, n)
      } else if (k === 'toggle') {
        writeVal(name, next === true || next === 'true' || next === 1 || next === '1')
      } else {
        writeVal(name, String(next))
      }
    }
  },
  { flush: 'post' },
)

function optionsOf(name: string): string[] {
  void metaByKey.value
  const metaOpts = metaByKey.value.get(name)?.options
  if (metaOpts?.length) return metaOpts.map(String)
  const v = widgetOf(name)?.options?.values
  if (Array.isArray(v) && v.length) return v.map(String)
  return []
}

function displayOptionsOf(name: string): Array<string | { value: string; label: string }> {
  return optionsOf(name).map(value => name === 'pose_mode' && value === ''
    ? { value, label: t('v2.ctl.noPose') }
    : value)
}

function num(name: string, key: 'min' | 'max' | 'step'): number | undefined {
  void metaByKey.value
  const meta = metaByKey.value.get(name)
  const fromMeta = meta?.[key]
  if (typeof fromMeta === 'number') return fromMeta
  const fromWidget = widgetOf(name)?.options?.[key]
  return typeof fromWidget === 'number' ? fromWidget : undefined
}

function boolVal(name: string): boolean {
  const v = readRaw(name)
  return v === true || v === 1 || v === 'true'
}

function writeVal(name: string, value: unknown) {
  const meta = metaByKey.value.get(name)
  if (kind(name) === 'number') {
    let number = Number(value)
    if (!Number.isFinite(number)) return
    if (meta?.precision === 0) number = Math.round(number)
    if (meta?.min != null) number = Math.max(meta.min, number)
    if (meta?.max != null) number = Math.min(meta.max, number)
    value = number
  }
  if (widgetOf(name)) {
    // Meshy's DynamicCombo binds string true/false onto Stage boolean widgets.
    // bool("false") is True in Python, so keep the native widget's boolean type.
    if (typeof widgetOf(name)?.value === 'boolean') {
      value = value === true || value === 'true' || value === 1 || value === '1'
    }
    write(name, value)
    return
  }
  const items = customItems()
  const idx = items.findIndex(it => it.key === name)
  const stored = value == null ? '' : value
  if (idx >= 0 && items[idx]!.value === stored) return
  if (idx >= 0) items[idx] = { ...items[idx]!, value: stored }
  else items.push({ key: name, value: stored })
  write('custom_params', serializeParamItems(items))
}

</script>

<style scoped>
.v2-tripo { display:flex; align-items:center; min-width:0; width:100%; }
.v2-tripo__chip {
  display:inline-flex; align-items:center; gap:6px; max-width:100%;
  height:26px; padding:0 8px; border:1px solid var(--v2-chip-border); border-radius:8px;
  background:transparent; color:var(--v2-text-mid); font:500 11px/1 system-ui,sans-serif; cursor:pointer;
}
.v2-tripo__chip:hover { background:var(--v2-hover-bg); color:var(--v2-text-strong); }
.v2-tripo__chip-label {
  white-space:nowrap; overflow:hidden; text-overflow:ellipsis; min-width:0;
}
.v2-tripo__chev { width:8px; height:5px; flex:none; transition:transform .15s ease; }
.v2-tripo__chev--open { transform:rotate(180deg); }
.v2-tripo__pop {
  display:grid; gap:8px; max-height:420px; overflow-y:auto; padding:12px;
  border:1px solid var(--v2-slab-border,#2c2c34); border-radius:8px;
  background:var(--v2-slab-bg,#1c1c22); color:var(--v2-text-mid);
  font:500 11px/1.2 system-ui,sans-serif;
}
.v2-tripo__row {
  display:grid; grid-template-columns:108px minmax(0,1fr); align-items:center; gap:8px; min-width:0;
}
.v2-tripo__notice { margin:0; color:var(--v2-text-muted); line-height:1.5; }
.v2-tripo__row[data-wide='1'] { align-items:start; }
.v2-tripo__label { color:var(--v2-text-muted); }
.v2-tripo__seed { display:flex; align-items:center; gap:6px; min-width:0; }
.v2-tripo__seed :deep(.ctv-num-root) { flex:1; min-width:0; }
.v2-tripo__seed-rand {
  flex:none; width:28px; height:28px; display:inline-flex; align-items:center; justify-content:center;
  border:none; border-radius:8px; background:var(--p-primary-color, #3b82f6); color:#fff; cursor:pointer;
}
.v2-tripo__seed-rand:hover { filter:brightness(1.08); }
.v2-tripo__seed-rand svg { width:14px; height:14px; }
.v2-tripo__row textarea,.v2-tripo__row input[type=number] {
  width:100%; min-height:26px; box-sizing:border-box; padding:5px 7px;
  border:1px solid var(--v2-chip-border); border-radius:6px; background:transparent;
  color:var(--v2-text-strong); font:500 11px/1.2 system-ui,sans-serif;
}
.v2-tripo__row textarea { min-height:52px; resize:vertical; }
.v2-tripo__check { display:flex; justify-content:flex-end; }
.v2-tripo__check input { accent-color:var(--v2-accent-text); }
</style>
