<template>
  <div class="v2-fsel" @pointerdown.stop>
    <div v-if="has('workflow') || linkKind" class="v2-fsel__item v2-fsel__item--grow">
      <ComfyTVSelect
        :model-value="sv('workflow')"
        :options="optionsOf('workflow')"
        :disabled="optionsOf('workflow').length === 0"
        :placeholder="optionsOf('workflow').length === 0 ? $t('stage.noWorkflowShort') : undefined"
        :separator-after="lastFavorite()"
        @update:model-value="v => writeVal('workflow', v)"
      />
    </div>
    <span
      v-if="displayCostVisible"
      class="v2-fsel__cost"
      :title="displayCostDetail"
    >{{ displayCostLabel }}</span>
    <button
      v-if="linkKind"
      type="button"
      class="v2-fsel__link"
      :title="t('v2.linkWorkflow')"
      @pointerdown.stop
      @click.stop="onLinkWorkflow"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">
        <path d="M10.5 13.5a4 4 0 005.7 0l3.3-3.3a4 4 0 10-5.7-5.7l-1.6 1.6" />
        <path d="M13.5 10.5a4 4 0 00-5.7 0l-3.3 3.3a4 4 0 105.7 5.7l1.6-1.6" />
      </svg>
    </button>
    <button
      v-for="a in actions ?? []"
      :key="a.id"
      type="button"
      class="v2-fsel__link"
      :data-on="a.active?.() ? '1' : ''"
      :title="a.title"
      @pointerdown.stop
      @click.stop="a.onClick()"
      v-html="a.icon"
    />
    <div v-if="(!gptImageOptions || imagePanelMode === 'nanobanana' || imagePanelMode === 'nanobanana3') && (autoHas('aspect_ratio') || autoHas('resolution') || autoHas('batch_size'))" class="v2-fsel__item">
      <GenOptionsV2
        :ratio="autoHas('aspect_ratio') ? sv('aspect_ratio') : null"
        :ratio-options="optionsOf('aspect_ratio')"
        :resolution="autoHas('resolution') ? sv('resolution') : null"
        :resolution-options="optionsOf('resolution')"
        :batch="autoHas('batch_size') ? (sv('batch_size') || '1') : null"
        :nano-banana3="imagePanelMode === 'nanobanana3'"
        :width="Number(customValue('width', 1536))"
        :height="Number(customValue('height', 1024))"
        :background="String(customValue('background', 'auto'))"
        :thinking-level="String(customValue('thinking_level', 'MEDIUM'))"
        @update="(name, v) => writeVal(name, v)"
      />
    </div>
    <GptImageOptionsV2 v-if="gptImageOptions && imagePanelMode === 'gpt'" :get-node="props.getNode" />
    <SeedreamOptionsV2 v-if="gptImageOptions && imagePanelMode === 'seedream'" :get-node="props.getNode" />
    <IgnisImageOptionsV2 v-if="gptImageOptions && remoteProvider === 'ignis'" :get-node="props.getNode" />
    <template v-for="x in extra ?? []" :key="x.name">
      <div v-if="has(x.name) && (x.type ?? 'combo') === 'combo'" class="v2-fsel__item">
        <ComfyTVSelect :model-value="sv(x.name)" :options="optionsOf(x.name)" :filterable="false" @update:model-value="v => writeVal(x.name, v)" />
      </div>
      <input
        v-else-if="has(x.name)"
        type="number"
        class="v2-fsel__num"
        :value="sv(x.name)"
        :min="optNum(x.name, 'min')"
        :max="optNum(x.name, 'max')"
        :step="optNum(x.name, 'step2') ?? optNum(x.name, 'step') ?? 1"
        :title="x.titleKey ? t(x.titleKey) : x.name"
        @change="(e) => writeVal(x.name, (e.target as HTMLInputElement).value)"
      />
    </template>
  </div>
</template>

<script lang="ts">
export interface FooterExtra {
  name: string
  type?: 'combo' | 'number'
  titleKey?: string
}

export interface FooterAction {
  id: string
  title: string
  icon: string
  active?: () => boolean
  onClick: () => void
}
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import ComfyTVSelect from '@/components/widgets/ComfyTVSelect.vue'
import GenOptionsV2 from '@/v2/GenOptionsV2.vue'
import GptImageOptionsV2 from '@/v2/GptImageOptionsV2.vue'
import SeedreamOptionsV2 from '@/v2/SeedreamOptionsV2.vue'
import IgnisImageOptionsV2 from '@/v2/IgnisImageOptionsV2.vue'
import { openLinkWorkflow } from '@/composables/stages/openLinkWorkflow'
import { useWorkflowApiCostBadge } from '@/composables/stages/useWorkflowApiCostBadge'
import { getStageMeta } from '@/composables/stages/stageMeta'
import { comboOptionsVersion, lastFavoriteOption } from '@/composables/stages/workflowCombo'
import type { LGraphNode } from '@/lib/comfyApp'
import { useWidgetValues } from '@/v2/useWidgetValues'
import { fetchWorkflowConfig } from '@/api'
import { parseParamItems, serializeParamItems } from '@/composables/stages/useCustomParams'

const AUTO_NAMES = ['workflow', 'aspect_ratio', 'resolution', 'batch_size']

const props = defineProps<{
  getNode: () => LGraphNode | undefined
  linkKind?: string | null
  extra?: FooterExtra[]
  actions?: FooterAction[]
  gptImageOptions?: boolean
}>()

const nodeWidgetNames = (props.getNode()?.widgets ?? [])
  .map((w: any) => String(w?.name ?? ''))
  .filter(Boolean)
const { values, widgetOf, write } = useWidgetValues(
  props.getNode,
  [...new Set([...AUTO_NAMES, 'custom_params', ...nodeWidgetNames, ...(props.extra ?? []).map(x => x.name)])],
)

const imagePanelMode = ref<'nanobanana' | 'nanobanana3' | 'gpt' | 'seedream'>('nanobanana')
const boundOnlyFields = ref<Set<string> | null>(null)
const remoteProvider = ref('')
let panelRequest = 0
watch(() => String(values.workflow ?? ''), async (label) => {
  const request = ++panelRequest
  if (!label) {
    imagePanelMode.value = 'nanobanana'
    boundOnlyFields.value = null
    remoteProvider.value = ''
    return
  }
  try {
    const config = await fetchWorkflowConfig(props.linkKind ?? 'image', label)
    if (request === panelRequest) {
      const panel = String(config.meta?.image_panel ?? '')
      imagePanelMode.value = panel === 'gpt' || panel === 'seedream' || panel === 'nanobanana3' ? panel : 'nanobanana'
      remoteProvider.value = String(config.meta?.remote_provider ?? '')
      boundOnlyFields.value = config.meta?.bound_only_params === true
        ? new Set(config.exposed_widgets.map(widget => String(widget.widget_name)))
        : null
    }
  } catch {
    if (request === panelRequest) {
      imagePanelMode.value = 'nanobanana'
      boundOnlyFields.value = null
      remoteProvider.value = ''
    }
  }
}, { immediate: true })

function autoHas(name: string): boolean {
  if (imagePanelMode.value === 'nanobanana3' && (name === 'resolution' || name === 'aspect_ratio')) return true
  if (!has(name)) return false
  if (
    String(values.workflow ?? '') === 'Seedance 2.5 Official'
    && String(values.mode ?? '') !== '\u6587\u751f\u89c6\u9891'
    && name === 'aspect_ratio'
  ) return false
  return boundOnlyFields.value ? boundOnlyFields.value.has(name) : true
}

function sv(name: string): string {
  if (imagePanelMode.value === 'nanobanana3' && !has(name)) {
    if (name === 'resolution') return String(customValue(name, '2K'))
    if (name === 'aspect_ratio') return String(customValue(name, 'auto'))
  }
  const v = values[name]
  return v == null ? '' : String(v)
}

function optionsOf(name: string): string[] {
  void comboOptionsVersion.value
  const vals = widgetOf(name)?.options?.values
  if (!Array.isArray(vals) && imagePanelMode.value === 'nanobanana3') {
    if (name === 'resolution') return ['1K', '2K', '4K', '8K', 'custom']
    if (name === 'aspect_ratio') return ['auto', '1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1']
  }
  return Array.isArray(vals) ? vals.map(String) : []
}

function lastFavorite(): string | undefined {
  const comfyClass = props.getNode()?.comfyClass
  const kind = comfyClass ? getStageMeta(comfyClass)?.workflow_kind : undefined
  return kind ? lastFavoriteOption(kind, optionsOf('workflow')) : undefined
}

function optNum(name: string, key: string): number | undefined {
  const v = widgetOf(name)?.options?.[key]
  return typeof v === 'number' ? v : undefined
}

function has(name: string): boolean {
  return !!widgetOf(name)
}

const { t } = useI18n()

const costTick = computed(() => [
  ...Object.keys(values).sort().map(key => `${key}=${String(values[key])}`),
].join('|'))

const {
  label: costLabel,
  detail: costDetail,
  visible: costVisible,
} = useWorkflowApiCostBadge(props.getNode, () => sv('workflow'), costTick)

const displayCostVisible = computed(() => remoteProvider.value === 'ignis' || costVisible.value)
const displayCostLabel = computed(() => (
  remoteProvider.value === 'ignis' ? t('v2.ignisCredits') : costLabel.value
))
const displayCostDetail = computed(() => (
  remoteProvider.value === 'ignis'
    ? t('v2.ignisCreditsHint')
    : (costDetail.value || t('v2.apiCostHint'))
))

function isNumberWidget(name: string): boolean {
  const type = String(widgetOf(name)?.type ?? '')
  return type === 'number' || type === 'slider' || type === 'int' || type === 'float'
}

function writeVal(name: string, v: string | number) {
  if (imagePanelMode.value === 'nanobanana3' && (['width', 'height', 'background', 'thinking_level'].includes(name)
    || (!has(name) && ['resolution', 'aspect_ratio'].includes(name)))) {
    const items = parseParamItems(String(values.custom_params ?? '{}'))
    const current = items.find(item => item.key === name || item.key.split('.').pop() === name)
    const value = name === 'width' || name === 'height' ? Number(v) : v
    if (current) current.value = value
    else items.push({ key: name, value })
    write('custom_params', serializeParamItems(items))
    return
  }
  write(name, name === 'batch_size' || isNumberWidget(name) ? Number(v) : v)
}

function customValue(name: string, fallback: string | number): unknown {
  return parseParamItems(String(values.custom_params ?? '{}'))
    .find(item => item.key === name || item.key.split('.').pop() === name)?.value ?? fallback
}

function onLinkWorkflow() {
  openLinkWorkflow(props.linkKind ?? 'image', {
    onLinked: ({ label }) => {
      const w = widgetOf('workflow')
      const vals = w?.options?.values
      if (Array.isArray(vals) && !vals.includes(label)) vals.push(label)
      writeVal('workflow', label)
    },
  })
}
</script>

<style scoped>
.v2-fsel {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  flex-wrap: wrap;
}
.v2-fsel__item { flex: none; min-width: 0; }
.v2-fsel__item--grow { flex: 1 1 auto; min-width: 0; max-width: 150px; }
.v2-fsel__cost {
  flex: none;
  max-width: 120px;
  padding: 3px 7px;
  border-radius: 7px;
  border: 1px solid color-mix(in srgb, #c9a227 45%, var(--v2-chip-border));
  background: color-mix(in srgb, #c9a227 14%, transparent);
  color: color-mix(in srgb, #c9a227 70%, var(--v2-text-mid));
  font: 600 10px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: none;
  cursor: help;
}
.v2-fsel :deep(button) {
  height: 26px;
  padding: 0 8px;
  font-size: 11px;
  border-radius: 8px;
  border-width: 1px;
  background: transparent;
  border-color: var(--v2-chip-border);
}
.v2-fsel :deep(button:hover) {
  background: var(--v2-hover-bg);
}
.v2-fsel__num {
  flex: none;
  width: 52px;
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--v2-chip-border);
  border-radius: 8px;
  background: transparent;
  color: var(--v2-text-strong);
  font: 500 11px/1 system-ui, sans-serif;
  outline: none;
}
.v2-fsel__num:focus { border-color: var(--v2-accent-border); }
.v2-fsel__link {
  flex: none;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--v2-chip-border);
  border-radius: 8px;
  background: transparent;
  color: var(--v2-text-mid);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.v2-fsel__link:hover {
  background: var(--v2-hover-bg);
  color: var(--v2-text-strong);
}
.v2-fsel__link svg { width: 13px; height: 13px; }
.v2-fsel__link[data-on="1"] {
  background: var(--v2-accent-soft);
  border-color: var(--v2-accent-border);
  color: var(--v2-accent-text);
}
</style>
