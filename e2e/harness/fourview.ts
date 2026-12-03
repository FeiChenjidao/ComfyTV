import '@/tailwind.css'
import '@/style.css'

import { createApp, h, ref } from 'vue'
import FourViewPreviewV2 from '@/v2/FourViewPreviewV2.vue'
import { installV2ShellCss } from '@/v2/shellCss'
import { i18n } from '@/i18n'

installV2ShellCss()
const payload = ref<string | null>(null)
// Deliberately shuffled, distinct fixtures catch orientation/order regressions.
const images = ['back', 'front', 'right', 'left'].map((role, index) => ({
  role,
  image_url: 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320"><rect width="320" height="320" fill="${['#273d46', '#394448', '#34334b', '#3d3832'][index]}"/><path d="M110 100h100v120H110z" fill="#b7c2c9"/><circle cx="${role === 'left' ? 125 : role === 'right' ? 195 : 160}" cy="145" r="10" fill="#22252a"/><text x="160" y="270" text-anchor="middle" fill="#d9e1e8" font-size="20">${role.toUpperCase()}</text></svg>`),
}))
createApp({ render: () => h('div', { class: 'v2-theme' }, [
  h('div', { style: 'color:#ececf1;font:500 18px system-ui;margin-bottom:14px' }, '四视图 · Tripo'),
  h('div', { style: 'position:relative;aspect-ratio:1;border-radius:24px;overflow:hidden;border:1px solid #41414a' }, [
    h(FourViewPreviewV2, { payload: payload.value }),
  ]),
]) }).use(i18n).mount('#app')
;(window as any).loadFourViews = () => { payload.value = JSON.stringify({ images }) }
;(window as any).clearFourViews = () => { payload.value = null }
