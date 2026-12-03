import '@/tailwind.css'
import '@/style.css'
import { createApp, defineComponent, h, reactive, ref } from 'vue'

import PainterStageCard from '@/components/stages/PainterStageCard.vue'
import { i18n } from '@/i18n'
import { app } from '@/lib/comfyApp'
import type { StageState } from '@/stores/stageStore'
import { installV2ShellCss } from '@/v2/shellCss'
import { uploadedImages, failNextUpload } from './stubs/uploadCanvas'

installV2ShellCss()
document.body.setAttribute('data-v2-panel-on-select', '')

const source = document.createElement('canvas')
source.width = 960
source.height = 540
const ctx = source.getContext('2d')!
const gradient = ctx.createLinearGradient(0, 0, 960, 540)
gradient.addColorStop(0, '#d6d9d8')
gradient.addColorStop(1, '#364a5e')
ctx.fillStyle = gradient
ctx.fillRect(0, 0, 960, 540)
ctx.fillStyle = '#e4bb75'
ctx.beginPath()
ctx.arc(720, 150, 72, 0, Math.PI * 2)
ctx.fill()
ctx.fillStyle = '#203137'
ctx.beginPath()
ctx.moveTo(0, 540)
ctx.lineTo(340, 150)
ctx.lineTo(670, 540)
ctx.fill()
const sourceUrl = source.toDataURL()

const state = reactive({
  output: null,
  inputs: [{ slot: 'image', type: 'COMFYTV_IMAGE', source: 'upstream', content: sourceUrl }],
}) as StageState
const selected = ref(false)
const key = ref(0)
const node: any = {
  id: 101,
  selected: false,
  properties: {},
  widgets: [{ name: 'mask_data', value: '' }],
  __comfytvStageApi: { registerPreRun: () => () => {} },
}
;(app as any).canvas = {
  selectNode() { node.selected = true; selected.value = true },
}
;(app as any).api.apiURL = (url: string) => {
  const params = new URL(url, window.location.origin).searchParams
  return uploadedImages.get(`${params.get('subfolder')}/${params.get('filename')}`) || url
}

;(window as any).maskHarness = {
  node, state, failNextUpload,
  remount() { key.value++ },
  showResult() {
    ctx.fillStyle = '#f4cf75'
    ctx.beginPath()
    ctx.arc(480, 270, 80, 0, Math.PI * 2)
    ctx.fill()
    state.output = source.toDataURL()
  },
}

const Root = defineComponent({
  setup() {
    return () => h('main', {
      style: 'min-height:100vh;padding:48px 64px;box-sizing:border-box;background-image:linear-gradient(#ffffff05 1px,transparent 1px),linear-gradient(90deg,#ffffff05 1px,transparent 1px);background-size:20px 20px;',
      onPointerdown(e: PointerEvent) {
        if (e.target === e.currentTarget) { node.selected = false; selected.value = false }
      },
    }, [
      h('div', {
        class: 'lg-node', 'data-v2-shell': '', 'data-v2-selected': selected.value ? '' : undefined,
        style: 'max-width:800px;margin:auto;',
      }, [h('div', { class: 'v2-card' }, [
        h('div', { class: 'v2-label v2-handle' }, '局部重绘'),
        h('div', { class: 'v2-preview', style: 'height:450px;flex:none;' }, [
          h(PainterStageCard, {
            key: key.value, node, state, compact: true,
            onRunRequest: () => {}, onCancelRequest: () => {}, onDisconnect: () => {}, onAction: () => {},
          }),
        ]),
        h('div', { class: 'v2-panel' }, [
          h('textarea', {
            placeholder: '描述需要重绘的内容…',
            style: 'box-sizing:border-box;resize:none;width:100%;min-height:70px;color:#eee;background:#29292e;border:1px solid #ffffff15;border-radius:8px;padding:10px;',
          }),
          h('div', { class: 'v2-panel__footer' }, '重绘模型'),
        ]),
      ])]),
    ])
  },
})

createApp(Root).use(i18n).mount('#app')
