import { h, watch } from 'vue'

import MainPromptInput from '@/components/stages/MainPromptInput.vue'
import { useStageNode } from '@/composables/stages/useStageNode'
import { type ComfyNode } from '@/lib/comfyApp'
import { batchImageUrls, type StageKind, type StageVariant } from '@/stores/stageStore'
import { uploadLoaderFiles } from '@/composables/stages/useStageLoaderDrop'
import CustomParamsV2 from '@/v2/CustomParamsV2.vue'
import FooterSelectsV2 from '@/v2/FooterSelectsV2.vue'
import MediaPreviewV2 from '@/v2/MediaPreviewV2.vue'
import MediaStripV2 from '@/v2/MediaStripV2.vue'
import ServerSelectV2 from '@/v2/ServerSelectV2.vue'
import { createIslandGroup } from '@/v2/islands'
import { bindNodeDrag } from '@/v2/nodeDrag'
import { V2_SHELLS } from '@/v2/registry'
import { createNodeScope, ensureMinSize, hideNativeWidgets, stopNativeAutoGrow } from '@/v2/shellCommon'
import { installV2ShellCss } from '@/v2/shellCss'
import { bindShellChrome } from '@/v2/shellChrome'

// Isolated Infinite-Canvas-style shell for the two preview nodes. Existing V2
// nodes keep their current shells; this module owns only the two new IDs.
const PREVIEW_CSS = `
.lg-node:has(.ic-preview-card) { overflow: visible !important; }
.lg-node[data-ic-selected] { z-index: 1000 !important; }
.lg-node:has(.ic-preview-card) .lg-node-widget,
.lg-node:has(.ic-preview-card) .lg-node-widget > *,
.lg-node:has(.ic-preview-card) [data-testid="node-inner-wrapper"] { overflow: visible !important; }
.lg-node[data-v2-shell] .v2-card.ic-preview-card { position:relative; width:100%; height:100%; min-height:0; box-sizing:border-box; padding:10px; border:1px solid rgba(255,255,255,.12); border-radius:15px; background:#202023; color:#e9e9ee; box-shadow:0 12px 30px rgba(0,0,0,.34); font:500 11px/1.25 system-ui,sans-serif; overflow:visible; contain:none; content-visibility:visible; }
.lg-node[data-v2-shell]:has(.ic-preview-card) { background:transparent !important; border:0 !important; box-shadow:none !important; outline:none !important; }
.lg-node[data-v2-shell]:has(.ic-preview-card) [data-testid="node-widgets"] > :not(:has(.ic-preview-card)) { display:none !important; }
.lg-node[data-v2-shell]:has(.ic-preview-card) [data-testid="node-widgets"] { height:100%; }
.lg-node[data-v2-shell]:has(.ic-preview-card) .lg-node-widget:has(.ic-preview-card) { height:100%; }
.ic-preview-panel, .ic-preview-panel * { box-sizing:border-box; }
.ic-preview-panel { font:500 11px/1.4 system-ui,sans-serif; }
.ic-preview-card[data-selected="1"] { border-color:rgba(232,226,72,.78); box-shadow:0 14px 38px rgba(0,0,0,.46),0 0 0 1px rgba(232,226,72,.16); }
.ic-preview-card__head { height:23px; display:flex; align-items:center; gap:7px; padding:0 4px 5px; color:#f3f3f5; white-space:nowrap; overflow:hidden; }
.ic-preview-card { cursor:grab; touch-action:none; user-select:none; }
.ic-preview-card:active { cursor:grabbing; }
.ic-preview-card__dot { width:8px; height:8px; border-radius:50%; background:#e8e24a; flex:none; }
.ic-preview-card__title { overflow:hidden; text-overflow:ellipsis; }
.ic-preview-card__preview { position:relative; flex:1; min-height:0; width:100%; border-radius:11px; overflow:hidden; background:#161619; border:1px solid rgba(255,255,255,.08); }
.ic-preview-card__preview .v2-mp { width:100%; height:100%; }
.ic-preview-card__preview .v2-mp__img { object-fit:cover; }
.ic-preview-card__busy { display:none; position:absolute; inset:0; align-items:center; justify-content:center; flex-direction:column; gap:7px; background:rgba(16,16,19,.74); color:#f4f0a0; z-index:3; }
.ic-preview-card__busy[data-show="1"] { display:flex; }
.ic-preview-card__spinner { width:24px; height:24px; border-radius:50%; border:2px solid rgba(232,226,72,.2); border-top-color:#e8e24a; animation:ic-preview-spin .85s linear infinite; }
@keyframes ic-preview-spin { to { transform:rotate(360deg); } }
.ic-preview-card__busytext { font-size:10px; opacity:.9; }
.ic-preview-panel { position:fixed; left:0; top:0; width:420px; max-height:min(660px,72vh); display:none; flex-direction:column; gap:10px; padding:12px; box-sizing:border-box; border:1px solid rgba(255,255,255,.14); border-radius:15px; background:rgba(31,31,34,.98); color:#ececf0; box-shadow:0 18px 50px rgba(0,0,0,.56); z-index:100000; pointer-events:auto; }
.ic-preview-panel[data-open="1"] { display:flex; }
.ic-preview-panel__top { display:flex; align-items:center; gap:8px; min-height:22px; }
.ic-preview-panel__title { flex:1; color:#f6f6f8; font-size:12px; }
.ic-preview-panel__hint { color:#92929b; font-size:10px; }
.ic-preview-panel__scroll { min-height:0; overflow-y:auto; display:flex; flex-direction:column; gap:9px; padding:1px 1px 0; }
.ic-preview-panel__refs,.ic-preview-panel__prompt,.ic-preview-panel__params,.ic-preview-panel__loader { min-height:0; }
.ic-preview-panel__footer { display:flex; align-items:center; gap:8px; padding-top:9px; border-top:1px solid rgba(255,255,255,.09); }
.ic-preview-panel__footer-controls { min-width:0; display:flex; align-items:center; gap:6px; }
.ic-preview-panel__run { flex:1; height:32px; border:1px solid rgba(232,226,72,.46); border-radius:9px; background:#e8e24a; color:#171717; font:700 11px/1 system-ui,sans-serif; cursor:pointer; }
.ic-preview-panel__run:hover { background:#fff86b; }
.ic-preview-panel__run[data-busy="1"] { background:#3a3926; color:#f0eb86; }
.ic-preview-panel__close { width:24px; height:24px; border:0; border-radius:7px; background:rgba(255,255,255,.07); color:#aaaab3; cursor:pointer; }
.ic-preview-panel__close:hover { color:#fff; background:rgba(255,255,255,.13); }
.ic-preview-panel .v2-refs { padding:4px; background:rgba(255,255,255,.035); border-radius:9px; }
.ic-preview-panel .v2-al { min-height:200px; }
.ic-preview-panel .v2-al__preview { min-height:160px; }
.ic-preview-panel .v2-al__footer { margin-top:7px; }
.ic-preview-actions { position:absolute; left:50%; top:-34px; transform:translateX(-50%); display:none; align-items:center; gap:6px; z-index:4; }
.ic-preview-card[data-selected="1"] .ic-preview-actions { display:flex; }
.ic-preview-action { width:25px; height:25px; padding:0; border:1px solid rgba(232,226,72,.5); border-radius:50%; background:#25252a; color:#e8e24a; cursor:pointer; }
.ic-preview-action:hover { background:#3a3926; }
.ic-preview-loader-row { display:flex; align-items:center; gap:8px; }
.ic-preview-loader-name { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; color:#aaaab3; }
.ic-preview-loader-button { border:1px solid #ffffff20; border-radius:8px; background:#ffffff09; color:#eee; padding:7px 12px; cursor:pointer; font:inherit; }
`

let cssInstalled = false
function installCss() {
  if (cssInstalled) return
  cssInstalled = true
  installV2ShellCss()
  const style = document.createElement('style')
  style.dataset.comfytvInfiniteCanvasNodes = '1'
  style.textContent = PREVIEW_CSS
  document.head.appendChild(style)
}

function el(tag: string, cls: string, text?: string): HTMLElement {
  const node = document.createElement(tag)
  node.className = cls
  if (text != null) node.textContent = text
  return node
}

function cardTitle(node: ComfyNode): string {
  return String((node.constructor as any)?.title ?? node.comfyClass ?? '')
}

function previewUrl(state: any): string | null {
  const urls = batchImageUrls(state?.output)
  return urls[0] ?? (state?.output && !String(state.output).trim().startsWith('{') ? String(state.output) : null)
}

function placePanel(card: HTMLElement, panel: HTMLElement): void {
  if (panel.dataset.open !== '1') return
  const rect = card.getBoundingClientRect()
  const width = panel.offsetWidth || 420
  const height = panel.offsetHeight || 300
  let left = rect.left + (rect.width - width) / 2
  let top = rect.bottom + 12
  left = Math.max(12, Math.min(left, window.innerWidth - width - 12))
  if (top + height > window.innerHeight - 12 && rect.top - height - 12 >= 12) {
    top = rect.top - height - 12
  }
  panel.style.left = `${Math.round(left)}px`
  panel.style.top = `${Math.round(top)}px`
}

function selectedSync(node: ComfyNode, card: HTMLElement, panel: HTMLElement): void {
  const anyNode = node as any
  const on = !!anyNode.selected
  card.dataset.selected = on ? '1' : ''
  panel.dataset.open = on ? '1' : ''
  placePanel(card, panel)
  const root = card.closest('.lg-node') as HTMLElement | null
  if (root) root.toggleAttribute('data-ic-selected', on)
  anyNode.graph?.setDirtyCanvas?.(true, true)
}

function attachPreviewNode(node: ComfyNode, kind: StageKind, variant: StageVariant): any {
  installCss()
  const anyNode = node as any
  stopNativeAutoGrow(node)
  hideNativeWidgets(node)
  // Keep LiteGraph's sockets and link topology, but suppress its long slot
  // labels so the card itself reads like Infinite Canvas. The real names stay
  // intact for execution and are shown inside the detached inspector.
  for (const slot of [...(anyNode.inputs ?? []), ...(anyNode.outputs ?? [])]) {
    slot.label = '\u00a0'
    slot.localized_name = '\u00a0'
  }

  const card = el('div', 'v2-card ic-preview-card')
  const head = el('div', 'ic-preview-card__head')
  head.append(el('span', 'ic-preview-card__dot'), el('span', 'ic-preview-card__title', cardTitle(node)))
  const preview = el('div', 'ic-preview-card__preview')
  const mediaAnchor = el('div', 'ic-preview-media')
  mediaAnchor.style.cssText = 'position:absolute;inset:0;'
  const busy = el('div', 'ic-preview-card__busy')
  busy.append(el('div', 'ic-preview-card__spinner'), el('div', 'ic-preview-card__busytext'))
  preview.append(mediaAnchor, busy)

  const actions = el('div', 'ic-preview-actions')
  const focus = el('button', 'ic-preview-action', '◉') as HTMLButtonElement
  focus.title = '选中节点'
  focus.addEventListener('pointerdown', e => e.stopPropagation())
  focus.addEventListener('click', e => { e.stopPropagation(); anyNode.selected = true; selectedSync(node, card, panel) })
  actions.append(focus)
  card.append(head, preview, actions)

  const panel = el('div', 'ic-preview-panel')
  const panelTop = el('div', 'ic-preview-panel__top')
  const panelTitle = el('span', 'ic-preview-panel__title', kind === 'image' && variant === 'loader' ? '图片输入' : '图片生成')
  const panelHint = el('span', 'ic-preview-panel__hint', 'Infinite Canvas Preview')
  const server = el('div', 'ic-preview-panel__server')
  const close = el('button', 'ic-preview-panel__close', '×') as HTMLButtonElement
  close.title = '关闭面板'
  close.addEventListener('pointerdown', e => e.stopPropagation())
  close.addEventListener('click', e => { e.stopPropagation(); anyNode.selected = false; selectedSync(node, card, panel) })
  panelTop.append(panelTitle, panelHint, server, close)
  const scroll = el('div', 'ic-preview-panel__scroll')
  const refs = el('div', 'ic-preview-panel__refs')
  const loader = el('div', 'ic-preview-panel__loader')
  const prompt = el('div', 'ic-preview-panel__prompt')
  const params = el('div', 'ic-preview-panel__params')
  const footer = el('div', 'ic-preview-panel__footer')
  const footerControls = el('div', 'ic-preview-panel__footer-controls')
  const run = el('button', 'ic-preview-panel__run', '运行') as HTMLButtonElement
  footer.append(footerControls, run)
  scroll.append(refs, loader, prompt, params)
  panel.append(panelTop, scroll, footer)
  document.body.appendChild(panel)

  for (const eventName of ['pointerdown', 'mousedown', 'click', 'dblclick', 'wheel']) {
    panel.addEventListener(eventName, e => e.stopPropagation())
  }
  bindNodeDrag(node, card)

  node.addDOMWidget('infinite_canvas_preview', 'v2', card, { getMinHeight: () => 200, hideOnZoom: false, serialize: false })
  ensureMinSize(node, 280, 225)
  node.setSize?.([280, 225])

  const stageApi = useStageNode(node as any, kind, variant)
  const { state: stageState, onRunRequest, onCancelRequest } = stageApi
  const scope = createNodeScope(node)
  const islands = createIslandGroup()

  // This is the same outer-chrome takeover that all existing V2 shells use.
  // Merely hiding widgets leaves Vue's header/body/badge around the DOM widget.
  bindShellChrome(node, { scope, card, socketAnchor: preview })
  // useStageNode adds upload/link workflow widgets during initialization.
  hideNativeWidgets(node)

  if (variant === 'loader') {
    const row = el('div', 'ic-preview-loader-row')
    const filename = el('span', 'ic-preview-loader-name')
    const upload = el('button', 'ic-preview-loader-button', '选择图片') as HTMLButtonElement
    upload.type = 'button'
    const file = document.createElement('input')
    file.type = 'file'
    file.accept = 'image/*'
    file.hidden = true
    row.append(filename, upload, file)
    loader.append(row)
    upload.addEventListener('click', () => file.click())
    preview.addEventListener('dblclick', e => { e.stopPropagation(); file.click() })
    file.addEventListener('change', async () => {
      const files = Array.from(file.files ?? [])
      file.value = ''
      if (!files.length) return
      upload.disabled = true
      try { await uploadLoaderFiles(node, 'image', files) }
      finally { upload.disabled = false }
    })
    scope.run(() => watch(() => stageState.output, () => {
      const value = node.widgets?.find(w => w.name === 'image')?.value
      filename.textContent = String(value || '未选择图片').split('/').pop() || ''
    }, { immediate: true }))
    footer.hidden = true
    footer.style.display = 'none'
  } else {
    islands.mount(refs, MediaStripV2, { getNode: () => node, types: ['image'] })
    islands.mount(prompt, MainPromptInput, { node })
    islands.mount(params, CustomParamsV2, { node, state: stageState })
    islands.mount(footerControls, FooterSelectsV2, { getNode: () => node, linkKind: 'image', extra: [], gptImageOptions: true })
    islands.mount(server, ServerSelectV2, { getNode: () => node, state: stageState })
  }
  islands.mount(mediaAnchor, {
    render: () => h(MediaPreviewV2, { kind: 'image', url: previewUrl(stageState), hint: variant === 'loader' ? '拖入图片或点击选择' : '运行后显示结果' }),
  } as any)

  scope.run(() => {
    watch(
      () => [stageState.running, stageState.progress?.value, stageState.progress?.max, stageState.progress?.text] as const,
      ([running, value, max, text]) => {
        busy.dataset.show = running ? '1' : ''
        const label = busy.querySelector('.ic-preview-card__busytext')
        if (label) label.textContent = Number(max) > 0 ? `${Math.round(Math.min(1, Number(value || 0) / Number(max)) * 100)}%` : String(text || '生成中')
        run.dataset.busy = running ? '1' : ''
        run.textContent = running ? '中断' : '运行'
      },
      { immediate: true },
    )
  })

  run.addEventListener('click', e => { e.stopPropagation(); if (stageState.running) void onCancelRequest(); else void onRunRequest() })

  let positionFrame = 0
  const followPanel = () => {
    positionFrame = 0
    if (panel.dataset.open !== '1') return
    placePanel(card, panel)
    positionFrame = window.requestAnimationFrame(followPanel)
  }
  const startFollowingPanel = () => {
    if (!positionFrame) positionFrame = window.requestAnimationFrame(followPanel)
  }

  const prevSelected = anyNode.onSelected
  const prevDeselected = anyNode.onDeselected
  const prevRemoved = anyNode.onRemoved
  anyNode.onRemoved = function (...args: unknown[]) {
    if (positionFrame) window.cancelAnimationFrame(positionFrame)
    panel.remove()
    islands.unmountAll()
    prevRemoved?.apply(this, args)
  }
  queueMicrotask(() => { selectedSync(node, card, panel); if (anyNode.selected) startFollowingPanel() })
  const configured = anyNode.onConfigure
  anyNode.onConfigure = function (...args: unknown[]) {
    configured?.apply(this, args)
    queueMicrotask(() => { hideNativeWidgets(node); node.setSize([280, 225]) })
  }
  // Keep the detached inspector aligned while LiteGraph pans or zooms.
  const observeSelection = () => {
    if (anyNode.selected) startFollowingPanel()
    else if (positionFrame) { window.cancelAnimationFrame(positionFrame); positionFrame = 0 }
    selectedSync(node, card, panel)
  }
  anyNode.onSelected = function (...args: unknown[]) { prevSelected?.apply(this, args); observeSelection() }
  anyNode.onDeselected = function (...args: unknown[]) { prevDeselected?.apply(this, args); observeSelection() }
  return stageApi
}

V2_SHELLS['ComfyTV.InfiniteCanvasImageLoaderStage'] = (node, kind, variant) => attachPreviewNode(node, kind, variant)
V2_SHELLS['ComfyTV.InfiniteCanvasImageStage'] = (node, kind, variant) => attachPreviewNode(node, kind, variant)
