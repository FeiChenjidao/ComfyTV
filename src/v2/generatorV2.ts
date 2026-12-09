import { h, watch } from 'vue'

import MainPromptInput from '@/components/stages/MainPromptInput.vue'
import StagePresetBar from '@/components/stages/StagePresetBar.vue'
import { useStageNode } from '@/composables/stages/useStageNode'
import type { MediaType } from '@/composables/stages/mediaOrder'
import { t } from '@/i18n'
import { type ComfyNode } from '@/lib/comfyApp'
import CustomParamsV2 from '@/v2/CustomParamsV2.vue'
import FooterSelectsV2, { type FooterExtra } from '@/v2/FooterSelectsV2.vue'
import TripoOptionsV2 from '@/v2/TripoOptionsV2.vue'
import { attachOutputToolbar } from '@/v2/outputToolbar'
import { createIslandGroup } from '@/v2/islands'
import { bindNodeDrag } from '@/v2/nodeDrag'
import { bindPanelCollapse, stageInfoLine } from '@/v2/panelCollapse'
import { bindShellChrome } from '@/v2/shellChrome'
import {
  bindLivePreview,
  bindProgressRing,
  createNodeScope,
  ensureMinSize,
  hideNativeWidgets,
  ICON_GRIP,
  RUN_BUTTON_HTML,
  stopNativeAutoGrow,
} from '@/v2/shellCommon'
import { installV2ShellCss } from '@/v2/shellCss'
import { bindWheelCapture } from '@/v2/wheelCapture'
import MediaCornerV2 from '@/v2/MediaCornerV2.vue'
import MediaPreviewV2 from '@/v2/MediaPreviewV2.vue'
import ModelUVPreviewV2 from '@/v2/ModelUVPreviewV2.vue'
import FourViewPreviewV2 from '@/v2/FourViewPreviewV2.vue'
import ParamsPanelV2 from '@/v2/ParamsPanelV2.vue'
import MediaStripV2 from '@/v2/MediaStripV2.vue'
import { V2_SHELLS } from '@/v2/registry'
import ServerSelectV2 from '@/v2/ServerSelectV2.vue'
import StageControlsV2, { type ControlSpec } from '@/v2/StageControlsV2.vue'
import TextCornerV2 from '@/v2/TextCornerV2.vue'
import TextOutputEditorV2 from '@/v2/TextOutputEditorV2.vue'
import type { StageKind, StageVariant } from '@/stores/stageStore'

const KIND_ICONS: Record<string, string> = {
  image: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M4 18l5.2-5.2 3.4 3.4 3.2-3.2L21 18"/></svg>`,
  video: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M10 9.5l5 2.5-5 2.5z"/></svg>`,
  audio: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 10v4M8 6v12M12 9v6M16 4v16M20 8v8"/></svg>`,
  text: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 6h16M4 12h16M4 18h10"/></svg>`,
  model: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3l7.5 4.3v8.4L12 20l-7.5-4.3V7.3z"/><path d="M12 3v8.5M4.5 7.3l7.5 4.2 7.5-4.2" opacity=".6"/></svg>`,
}

interface GeneratorConfig {
  preview: 'image' | 'video' | 'audio' | 'text' | 'model'
  editableText?: boolean
  linkKind?: string | null
  refTypes?: MediaType[]
  corner?: boolean
  footerExtra?: FooterExtra[]
  controls?: ControlSpec[]
  modelOptions?: boolean
  uvAtlas?: boolean
  fourView?: boolean
  noteKey?: string
  /** When true, StageControls only lists widgets bound as option:* on the workflow. */
  boundOnlyControls?: boolean
}

const FOOTER_AUTO = ['aspect_ratio', 'resolution', 'batch_size']

let modelModeCss = false
function ensureModelModeCss() {
  if (modelModeCss) return
  modelModeCss = true
  const style = document.createElement('style')
  style.textContent = `
.v2-model-mode {
  flex: 0 0 auto;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--v2-chip-border, #34343c);
  border-radius: 8px;
  background: transparent;
  color: var(--v2-text-mid, #a1a1aa);
  font: 500 11px/1 system-ui, sans-serif;
  cursor: pointer;
}
.v2-model-mode:hover { background: var(--v2-hover-bg, rgba(255,255,255,.06)); color: var(--v2-text-strong, #f4f4f5); }
.v2-model-mode[data-replace="1"] { background: rgba(245,158,11,.18); color: #fbbf24; }
.v2-model-mode[data-replace="1"]:hover { background: rgba(245,158,11,.3); color: #fcd34d; }
`
  document.head.appendChild(style)
}

function el(tag: string, cls: string, html?: string) {
  const e = document.createElement(tag)
  e.className = cls
  if (html != null) e.innerHTML = html
  return e
}

function makeGeneratorShell(config: GeneratorConfig) {
  return function attach(node: ComfyNode, kind: StageKind, variant: StageVariant) {
    installV2ShellCss()
    const anyNode = node as any
    const icon = KIND_ICONS[config.fourView ? 'model' : config.preview] ?? KIND_ICONS.image
    const title = String((node.constructor as any)?.title ?? node.comfyClass ?? '')

    const card = el('div', 'v2-card')
    bindWheelCapture(card)
    const handle = el('div', 'v2-label v2-handle', `${ICON_GRIP}${icon}<span>${title}</span>`)
    card.appendChild(handle)
    bindNodeDrag(node, handle)

    const preview = el('div', 'v2-preview')
    const mediaAnchor = el('div', 'v2-mp-host')
    mediaAnchor.style.cssText = 'position:absolute;inset:0;'
    const busy = el('div', 'v2-preview__busy',
      `<div class="v2-preview__spinner"></div><div class="v2-preview__busytext"><span></span><small></small></div>`)
    const cornerAnchor = el('div', 'v2-corner-host')
    preview.append(mediaAnchor, busy, cornerAnchor)

    const panel = el('div', 'v2-panel')
    const refsAnchor = el('div', 'v2-panel__refs')
    const promptAnchor = el('div', 'v2-panel__prompthost')
    const presetAnchor = el('div', 'v2-panel__presets')
    const controlsAnchor = el('div', 'v2-panel__controls')
    const note = config.noteKey ? el('div', 'v2-panel__note') : null
    if (note) {
      note.textContent = t(config.noteKey!)
      note.style.cssText = 'font-size:11px;line-height:1.5;color:var(--v2-text-muted);padding:0 2px;'
    }
    const customAnchor = el('div', 'v2-panel__custom')
    const paramsAnchor = el('div', 'v2-panel__params')
    const footer = el('div', 'v2-panel__footer')
    const wfAnchor = el('div', 'v2-panel__selects')
    const serverAnchor = el('div', 'v2-panel__server')
    const run = el('button', 'v2-run', RUN_BUTTON_HTML) as HTMLButtonElement
    const modeBtn = config.modelOptions && config.linkKind === 'model'
      ? el('button', 'v2-model-mode') as HTMLButtonElement
      : null
    if (modeBtn) footer.append(wfAnchor, serverAnchor, modeBtn, run)
    else footer.append(wfAnchor, serverAnchor, run)
    panel.append(refsAnchor, promptAnchor, presetAnchor, controlsAnchor, customAnchor, paramsAnchor, footer)
    if (note) panel.insertBefore(note, footer)
    card.append(preview, panel)

    // Model3D (and similar) ship dozens of native option widgets; LiteGraph sizes
    // the node from them before V2 chrome mounts. Hide + pin first so create
    // height matches other generators instead of locking in that inflated size.
    stopNativeAutoGrow(node)
    hideNativeWidgets(node)

    node.addDOMWidget('v2_shell', 'v2', card, {
      getMinHeight: () => 420,
      hideOnZoom: false,
      serialize: false,
    })

    ensureMinSize(node, 320, 460)

    const stageApi = useStageNode(node as any, kind, variant)
    const { state: stageState, onRunRequest, onCancelRequest, onAction } = stageApi
    const scope = createNodeScope(node)
    scope.run(() => bindProgressRing(card, stageState))
    attachOutputToolbar(node, card, kind, stageState, onAction)

    const islands = createIslandGroup()
    const mountApps = () => {
      islands.unmountAll()
      const hint = t('v2.generatorHint')
      const promoted = [
        ...FOOTER_AUTO,
        ...(config.footerExtra ?? []).map(x => x.name),
        ...(config.controls ?? []).map(c => c.name),
      ]
      islands.mount(mediaAnchor, {
        render: () => stageState.textEditing
          ? h(TextOutputEditorV2, { state: stageState })
          : config.fourView
          ? h(FourViewPreviewV2, { payload: stageState.output })
          : config.uvAtlas
          ? h(ModelUVPreviewV2, { node, state: stageState, hint })
          : h(MediaPreviewV2, {
            kind: config.preview,
            url: config.preview === 'text' ? null : stageState.output,
            text: config.preview === 'text' ? stageState.output : null,
            badge: stageState.textEdited ? t('stage.action.textEdited') : null,
            hint,
            ...(config.preview === 'model' ? {
              node,
              poolJson: stageState.pool ?? null,
              pickedIndex: stageState.pickedIndex ?? 1,
              onPickIndex: (idx: number) => onAction('pick-item', { index: String(idx) }),
            } : {}),
          }),
      })
      const specs: Array<[unknown, Record<string, unknown> | null, HTMLElement]> = config.fourView ? [] : [
        [MainPromptInput, { node }, promptAnchor],
        [StagePresetBar, { node }, presetAnchor],
        [CustomParamsV2, { node, state: stageState }, customAnchor],
        [FooterSelectsV2, {
          getNode: () => node,
          linkKind: config.linkKind ?? null,
          extra: config.footerExtra ?? [],
        }, wfAnchor],
        [ServerSelectV2, { getNode: () => node, state: stageState }, serverAnchor],
      ]
      if (!config.modelOptions && !config.fourView) {
        specs.splice(3, 0, [ParamsPanelV2, {
          getNode: () => node,
          exclude: promoted,
          boundOnly: !!config.boundOnlyControls,
          workflowKind: config.linkKind ?? null,
        }, paramsAnchor])
      }
      if (config.modelOptions) {
        specs.push([TripoOptionsV2, { getNode: () => node, workflowKind: config.linkKind ?? 'model' }, controlsAnchor])
      }
      if (config.controls?.length) {
        specs.push([StageControlsV2, {
          getNode: () => node,
          controls: config.controls,
          boundOnly: !!config.boundOnlyControls,
          workflowKind: config.linkKind ?? null,
        }, controlsAnchor])
      }
      if (config.refTypes?.length) {
        specs.push([MediaStripV2, { getNode: () => node, types: config.refTypes }, refsAnchor])
      }
      if (config.corner) {
        specs.push([MediaCornerV2, { state: stageState, source: 'batch', onAction }, cornerAnchor])
      } else if (config.preview === 'text') {
        specs.push([TextCornerV2, { state: stageState, editable: config.editableText }, cornerAnchor])
      }
      for (const [comp, props, anchor] of specs) {
        islands.mountWhenVisible(card, anchor, comp as any, props ?? {})
      }
    }
    mountApps()

    const prevConfigure = anyNode.onConfigure
    anyNode.onConfigure = function (...args: unknown[]) {
      prevConfigure?.apply(this, args)
      queueMicrotask(mountApps)
    }

    const busyPct = busy.querySelector('.v2-preview__busytext span') as HTMLElement
    const busyLabel = busy.querySelector('.v2-preview__busytext small') as HTMLElement
    scope.run(() => {
      bindLivePreview(node, busy, stageState)
      watch(
        () => [stageState.running, stageState.progress?.value, stageState.progress?.max, stageState.progress?.text] as const,
        ([running, v, m, text]) => {
          run.dataset.busy = running ? '1' : ''
          busy.dataset.show = running ? '1' : ''
          const max = Number(m) || 0
          const p = running && max > 0 ? Math.min(1, Math.max(0, (Number(v) || 0) / max)) : 0
          busyPct.textContent = p > 0 ? `${Math.round(p * 100)}%` : ''
          busyLabel.textContent = running && text ? String(text) : ''
        },
        { immediate: true },
      )
    })

    run.addEventListener('pointerdown', (e) => e.stopPropagation())
    run.addEventListener('click', (ev) => {
      ev.stopPropagation()
      if (stageState.running) void onCancelRequest()
      else void onRunRequest()
    })

    if (modeBtn) {
      const getAppendW = () => anyNode.widgets?.find((w: any) => w.name === 'append_results')
      const appendOn = () => {
        const w = getAppendW()
        return !w || w.value !== false
      }
      const syncModeBtn = () => {
        modeBtn.textContent = appendOn() ? t('stage.pool.modeAppend') : t('stage.pool.modeReplace')
        modeBtn.title = t('stage.pool.modeHint')
        modeBtn.dataset.replace = appendOn() ? '' : '1'
        modeBtn.style.display = getAppendW() ? '' : 'none'
      }
      syncModeBtn()
      modeBtn.addEventListener('pointerdown', (e) => e.stopPropagation())
      modeBtn.addEventListener('click', (e) => {
        e.stopPropagation()
        const w = getAppendW()
        if (!w) return
        w.value = !appendOn()
        syncModeBtn()
      })
      const prevCfg = anyNode.onConfigure
      anyNode.onConfigure = function (...args: unknown[]) {
        prevCfg?.apply(this, args)
        queueMicrotask(syncModeBtn)
      }
      ensureModelModeCss()
    }

    bindNodeDrag(node, preview)
    bindShellChrome(node, {
      scope, card, socketAnchor: preview, state: stageState,
      media: config.preview === 'text' ? undefined : {
        source: 'batch', kind: config.preview === 'model' ? 'model' : undefined,
      },
      lod: true,
      manageHeight: { min: 170 },
    })
    bindPanelCollapse(node, {
      scope, panel, footer, run,
      info: () => stageInfoLine(node, stageState),
    })

    const prevRemoved = anyNode.onRemoved
    anyNode.onRemoved = function (...args: unknown[]) {
      islands.unmountAll()
      prevRemoved?.apply(this, args)
    }

    return stageApi
  }
}

const GENERATORS: Record<string, GeneratorConfig> = {
  'ComfyTV.TextStage':             { preview: 'text',  linkKind: 'text', editableText: true },
  'ComfyTV.SubtitleGenStage':      { preview: 'text',  linkKind: 'speech-to-text' },
  'ComfyTV.UpscaleStage':          {
    preview: 'image', linkKind: 'upscale', corner: true,
    footerExtra: [{ name: 'scale' }],
  },
  'ComfyTV.ImageEditStage':        { preview: 'image', linkKind: 'image-edit', corner: true, refTypes: ['image'] },
  'ComfyTV.CutoutStage':           { preview: 'image', linkKind: 'cutout', corner: true },
  'ComfyTV.VideoStage':            {
    preview: 'video', linkKind: 'video', refTypes: ['image', 'video', 'audio'],
    controls: [
      { name: 'mode', control: 'select', labelKey: 'v2.ctl.mode', boundOnly: true },
      { name: 'duration_s', control: 'slider', labelKey: 'v2.ctl.duration' },
      { name: 'generate_audio', control: 'toggle', labelKey: 'v2.ctl.generateAudio' },
    ],
  },
  'ComfyTV.VideoUpscaleStage':     {
    preview: 'video', linkKind: 'upscale',
    footerExtra: [{ name: 'scale' }],
  },
  'ComfyTV.AudioStage':            {
    preview: 'audio', linkKind: 'audio',
    controls: [
      { name: 'lyrics', control: 'textarea', labelKey: 'v2.ctl.lyrics', wide: true },
      { name: 'duration_s', control: 'slider', labelKey: 'v2.ctl.duration' },
      { name: 'bpm', control: 'number', labelKey: 'v2.ctl.bpm' },
      { name: 'timesignature', control: 'select', labelKey: 'v2.ctl.timeSignature' },
      { name: 'keyscale', control: 'select', labelKey: 'v2.ctl.keyScale' },
      { name: 'language', control: 'select', labelKey: 'v2.ctl.language' },
    ],
  },
  'ComfyTV.SpeechStage':           {
    preview: 'audio', linkKind: 'speech',
    controls: [
      { name: 'voice', control: 'text', labelKey: 'v2.ctl.voice' },
      { name: 'language', control: 'select', labelKey: 'v2.ctl.language' },
      { name: 'speed', control: 'slider', labelKey: 'v2.ctl.speed', wide: true },
      { name: 'reference_text', control: 'textarea', labelKey: 'v2.ctl.referenceText', wide: true },
    ],
  },
  'ComfyTV.AudioExtractVocalStage': { preview: 'audio', linkKind: 'audio-vocal' },
  'ComfyTV.AudioExtractBgStage':   { preview: 'audio', linkKind: 'audio-bg' },
  'ComfyTV.Model3DStage': {
    preview: 'model', linkKind: 'model',
    refTypes: ['image'],
    /** Only show a control when the linked workflow binds option:<name>. */
    boundOnlyControls: true,
    modelOptions: true,
  },
  'ComfyTV.FourViewStage': {
    preview: 'image', fourView: true, refTypes: ['image'], noteKey: 'fourView.hint',
  },
  'ComfyTV.ModelRetopologyStage': {
    preview: 'model',
    noteKey: 'retopology.hint',
    controls: [
      { name: 'face_limit', control: 'number', labelKey: 'retopology.faceLimit' },
      { name: 'quad', control: 'toggle', labelKey: 'retopology.quad' },
      { name: 'bake', control: 'toggle', labelKey: 'retopology.bake' },
    ],
  },
  'ComfyTV.ModelRefineStage': {
    preview: 'model', linkKind: 'model-refine',
    // The saved model comes from its graph socket. MediaStripV2 only handles
    // image/video/audio references; mounting it here leaves an unusable picker.
    boundOnlyControls: true, modelOptions: true,
  },
  'ComfyTV.ModelSmartUVStage': {
    preview: 'model', uvAtlas: true,
    noteKey: 'smartUV.hint',
    controls: [{ name: 'bake', control: 'toggle', labelKey: 'smartUV.bake' }],
  },
  'ComfyTV.ModelTextureStage': {
    preview: 'model', linkKind: 'model-texture', refTypes: ['image'],
    boundOnlyControls: true, modelOptions: true,
    noteKey: 'modelTexture.hint',
  },
  'ComfyTV.TimelineVideoStage':    { preview: 'video', linkKind: 'timeline' },
}

for (const [cls, config] of Object.entries(GENERATORS)) {
  V2_SHELLS[cls] = makeGeneratorShell(config)
}
