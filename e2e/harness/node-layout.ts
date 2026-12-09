import { installV2ShellCss } from '@/v2/shellCss'
import { bindClusterHoverIntent } from '@/v2/nodeDrag'
import { effectScope } from 'vue'
import { buildToolbar } from '@/v2/imageToolbar'

installV2ShellCss()

// Relevant WidgetGrid / WidgetDOM structure from frontend 1.61.16. The new
// growable-region handle follows the control, which used to be the last child.
// Keep the earlier structure too so compatibility fixes preserve old clients.
for (const version of ['legacy', '1.61']) for (const kind of ['generator', 'compositor']) {
  const root = document.createElement('div')
  root.className = 'lg-node'
  root.dataset.nodeId = kind === 'generator' ? version : `${version}-${kind}`
  root.dataset.fixtureKind = kind
  root.setAttribute('data-v2-shell', '')
  root.setAttribute('data-v2-selected', '')
  root.style.setProperty('--node-height', '460px')
  root.innerHTML = `
    <div class="node-frame" data-testid="node-inner-wrapper">
      <div class="node-body" data-testid="node-body-${version}"
        ${version === '1.61' ? 'style="row-gap:4px;padding-top:4px;padding-bottom:12px"' : ''}>
        <div class="fixture-slot-row" data-part="node-slots">
          <div><div class="lg-slot lg-slot--input">image</div></div>
          <div class="ml-auto"><div class="lg-slot lg-slot--output">model</div></div>
        </div>
        <div data-testid="node-widgets" style="row-gap:4px">
          ${['upload', 'link'].map(name => `<div class="fixture-native-group" style="grid-row:span 1">
            <div class="lg-node-widget" data-widget-name="${name}" style="min-height:24px"><button>${name}</button></div>
          </div>`).join('')}
          ${version === '1.61' ? Array.from({ length: 7 }, (_, i) => `
            <div data-part="socket-row" data-widget-name="images.image${i}" class="fixture-socket-row"
              style="height:20px;grid-template-rows:minmax(0,1fr)">
              <div data-part="row-slot"><div class="lg-slot lg-slot--input" data-slot-index="${i}"><span>image${i}</span></div></div>
            </div>`).join('') : ''}
          <div class="fixture-widget-row lg-node-widget" data-part="widget-row"
            data-widget-name="v2_shell" data-widget-type="v2" style="height:430px;grid-template-rows:minmax(0,1fr);margin-right:12px;margin-top:2px">
            <div class="fixture-slot" data-part="row-slot"></div>
            <div class="fixture-control" data-node-tooltip="">
              <div class="fixture-dom-widget">
                <div class="v2-card" data-v2-height="1">
                  <div class="v2-label v2-handle"><span>${version} · 3D 模型阶段</span></div>
                  ${kind === 'generator' ? `<div class="v2-preview">
                    <div class="fixture-preview-media"><button>查看模型</button></div>
                  </div>` : `<div class="v2-compositor-host">
                    <div class="fixture-widget-row lg-node-widget" data-widget-name="compositor" data-part="widget-row"
                      style="height:350px;grid-template-rows:minmax(0,1fr)">
                      <div class="fixture-slot" data-part="row-slot"></div>
                      <div class="fixture-control" data-node-tooltip="">
                        <div class="fixture-native-compositor widget-expands">
                          <div data-testid="compositor-preview-area"><img alt="character" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='240'%3E%3Crect width='160' height='240' fill='%23aaaabb'/%3E%3C/svg%3E"></div>
                          <button data-testid="compositor-open-button">打开合成器</button>
                        </div>
                      </div>
                      ${version === '1.61' ? '<div class="fixture-region-handle" data-testid="growable-region-handle" role="separator"></div>' : ''}
                    </div>
                  </div>`}
                  <div class="v2-panel fixture-panel">参数</div>
                </div>
              </div>
            </div>
            ${version === '1.61' ? '<div class="fixture-region-handle" data-testid="growable-region-handle" role="separator"></div>' : ''}
          </div>
        </div>
      </div>
    </div>`
  if (version === '1.61') {
    const frameHost = document.createElement('div')
    frameHost.className = 'fixture-frame-host'
    frameHost.append(...Array.from(root.childNodes))
    root.appendChild(frameHost)
  }
  if (kind === 'generator') {
    root.querySelector('.v2-card')!.appendChild(buildToolbar(action => { root.dataset.toolbarAction = action }))
  }
  root.querySelector('.v2-card button')!.addEventListener('click', () => { root.dataset.clicked = '1' })
  root.querySelectorAll('[data-slot-index]').forEach(slot => slot.addEventListener('pointerdown', () => {
    root.dataset.connectedSlot = (slot as HTMLElement).dataset.slotIndex
  }))
  document.querySelector('#app')!.appendChild(root)
  bindClusterHoverIntent(root, effectScope())
}
