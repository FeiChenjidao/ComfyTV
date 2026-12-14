import { screen, waitFor } from '@testing-library/vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { flushPromises, mount } from '@vue/test-utils'
import { markRaw, nextTick } from 'vue'

import { makeI18n, renderWithPlugins } from '@/__tests__/renderHelpers'
import { app, type LGraphNode } from '@/lib/comfyApp'
import { installV2Lod, uninstallV2Lod } from '@/v2/lodV2'

const h = vi.hoisted(() => ({
  classifyModelBytes: vi.fn(),
  buildPointCloud: vi.fn(),
  loadSpark: vi.fn(),
  loadCustomModelAssets: vi.fn(),
  persistModelThumbnail: vi.fn(),
  guard: vi.fn(),
  guardDispose: vi.fn(),
  exportSourceModel: vi.fn(),
  exportModelObject: vi.fn(),
  viewInstances: [] as any[],
  controlsInstances: [] as any[],
}))

vi.mock('@/widgets/three/sourceModelExport', () => ({ exportSourceModel: h.exportSourceModel }))
vi.mock('@/widgets/three/modelExporter', () => ({ exportModelObject: h.exportModelObject }))

vi.mock('@/widgets/three/modelFormats', () => ({
  classifyModelBytes: h.classifyModelBytes,
  buildPointCloud: h.buildPointCloud,
  loadSpark: h.loadSpark,
}))

vi.mock('@/widgets/three/scene3d/scene3dAssets', () => ({
  loadCustomModelAssets: h.loadCustomModelAssets,
}))

vi.mock('@/api/nativeAssets', () => ({
  persistModelThumbnail: h.persistModelThumbnail,
}))

vi.mock('@/widgets/three/orbitControlsGuard', () => ({
  guardOrbitControlsDragEnd: h.guard,
}))

vi.mock('three/examples/jsm/utils/SkeletonUtils.js', () => ({
  clone: (obj: unknown) => obj,
}))

vi.mock('three/examples/jsm/controls/OrbitControls.js', () => {
  class OrbitControls {
    enableDamping = false
    target = { copy: vi.fn() }
    listeners: Record<string, Array<() => void>> = {}
    update = vi.fn()
    dispose = vi.fn()
    addEventListener = (ev: string, fn: () => void) => {
      ;(this.listeners[ev] ??= []).push(fn)
    }
    constructor(
      public camera: unknown,
      public element: unknown,
    ) {
      h.controlsInstances.push(this)
    }
  }
  return { OrbitControls }
})

vi.mock('@/widgets/three/RendererView', () => {
  class RendererView {
    canvas = document.createElement('canvas')
    state: Record<string, unknown> = {}
    renderer = { __shared: true }
    setSize = vi.fn()
    renderScene = vi.fn()
    observeResize = vi.fn()
    dispose = vi.fn()
    renderToCanvas = vi.fn(() => {
      const c = document.createElement('canvas')
      ;(c as any).toBlob = (cb: (b: Blob | null) => void) => cb(new Blob(['png']))
      return c
    })
    constructor(container: HTMLElement) {
      container.appendChild(this.canvas)
      h.viewInstances.push(this)
    }
  }
  return { RendererView }
})

import ModelPreview from './ModelPreview.vue'
import ModelPreviewControls from './ModelPreviewControls.vue'
import { MODEL_PREVIEW_LIGHTING_PROPERTY } from './modelPreviewTypes'

class MockSplatMesh extends THREE.Object3D {
  static instances: MockSplatMesh[] = []
  initialized = Promise.resolve()
  quaternionSet: number[] | null = null
  dispose = vi.fn()
  constructor(public opts: { fileBytes: ArrayBuffer; fileName: string }) {
    super()
    MockSplatMesh.instances.push(this)
  }
}

class MockSparkRenderer extends THREE.Object3D {
  static instances: MockSparkRenderer[] = []
  constructor(public opts: { renderer: unknown; onDirty?: () => void }) {
    super()
    MockSparkRenderer.instances.push(this)
  }
}

function renderPreview(src: string) {
  return renderWithPlugins(ModelPreview, { props: { src } })
}

async function waitForViewChanged(emitted: () => Record<string, unknown[]>) {
  await waitFor(() => expect(emitted()['view-changed']).toBeTruthy())
}

beforeEach(() => {
  h.classifyModelBytes.mockReset().mockResolvedValue('mesh')
  h.buildPointCloud.mockReset()
  h.loadSpark.mockReset().mockResolvedValue({
    SplatMesh: MockSplatMesh,
    SparkRenderer: MockSparkRenderer,
  })
  h.loadCustomModelAssets.mockReset().mockResolvedValue({ template: new THREE.Group(), clips: [] })
  h.persistModelThumbnail.mockReset().mockResolvedValue(undefined)
  h.guard.mockReset().mockReturnValue(h.guardDispose)
  h.guardDispose.mockReset()
  h.exportSourceModel.mockReset().mockResolvedValue(false)
  h.exportModelObject.mockReset().mockResolvedValue(undefined)
  h.viewInstances.length = 0
  h.controlsInstances.length = 0
  MockSplatMesh.instances.length = 0
  MockSparkRenderer.instances.length = 0
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(8),
  })))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('ModelPreview', () => {
  it('draws once while idle and only renders continuously while selected and zoomed in', async () => {
    vi.useFakeTimers()
    const canvas = (app as any).canvas
    const transform = canvas.ds
    const processSelect = canvas.processSelect
    let selected = false
    const onSelected = vi.fn()
    const onDeselected = vi.fn()
    const node = markRaw({
      get selected() { return selected },
      onSelected,
      onDeselected,
    } as unknown as LGraphNode)
    canvas.processSelect = (clickedNode: LGraphNode) => {
      expect(clickedNode).toBe(node)
      selected = true
      clickedNode.onSelected?.()
    }
    canvas.ds = { scale: 1 }
    installV2Lod()
    const wrapper = mount(ModelPreview, {
      props: { src: '/view?filename=model.glb', controls: true, node },
      global: { plugins: [makeI18n()], stubs: { ModelPreviewControls: true } },
    })
    try {
      await vi.advanceTimersByTimeAsync(64)
      const { renderScene } = h.viewInstances[0]
      expect(renderScene).toHaveBeenCalled()
      renderScene.mockClear()
      await vi.advanceTimersByTimeAsync(64)
      expect(renderScene).not.toHaveBeenCalled()

      await wrapper.get('canvas').trigger('pointerdown', { button: 0 })
      await vi.advanceTimersByTimeAsync(64)
      expect(onSelected).toHaveBeenCalledTimes(1)
      expect(wrapper.findComponent(ModelPreviewControls).exists()).toBe(true)
      expect(renderScene.mock.calls.length).toBeGreaterThan(1)

      canvas.ds.scale = 0.3
      await vi.advanceTimersByTimeAsync(64)
      renderScene.mockClear()
      await vi.advanceTimersByTimeAsync(64)
      expect(renderScene).not.toHaveBeenCalled()
      expect(wrapper.findComponent(ModelPreviewControls).exists()).toBe(false)

      canvas.ds.scale = 1
      await vi.advanceTimersByTimeAsync(64)
      expect(renderScene.mock.calls.length).toBeGreaterThan(1)
      expect(wrapper.findComponent(ModelPreviewControls).exists()).toBe(true)

      selected = false
      node.onDeselected?.()
      await vi.advanceTimersByTimeAsync(32)
      expect(onDeselected).toHaveBeenCalledTimes(1)
      expect(wrapper.findComponent(ModelPreviewControls).exists()).toBe(false)
      renderScene.mockClear()
      await vi.advanceTimersByTimeAsync(64)
      expect(renderScene).not.toHaveBeenCalled()
      expect(h.loadCustomModelAssets).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
      uninstallV2Lod()
      canvas.ds = transform
      canvas.processSelect = processSelect
    }
  })

  it('mounts controls only for a selected canvas node and keeps the same model and view mode', async () => {
    const node = { selected: false } as LGraphNode
    const wrapper = mount(ModelPreview, {
      props: { src: '/view?filename=model.glb', controls: true, node },
      global: { plugins: [makeI18n()], stubs: { ModelPreviewControls: true } },
    })
    try {
      await flushPromises()
      expect(wrapper.findComponent(ModelPreviewControls).exists()).toBe(false)

      node.selected = true
      await nextTick()
      wrapper.getComponent(ModelPreviewControls).vm.$emit('update:channel', 'clay')

      node.selected = false
      await nextTick()
      expect(wrapper.findComponent(ModelPreviewControls).exists()).toBe(false)

      node.selected = true
      await nextTick()
      expect(wrapper.getComponent(ModelPreviewControls).props('channel')).toBe('clay')
      expect(h.loadCustomModelAssets).toHaveBeenCalledTimes(1)
      expect(h.viewInstances).toHaveLength(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('refreshes a paused splat preview when asynchronous sorting completes', async () => {
    vi.useFakeTimers()
    h.classifyModelBytes.mockResolvedValue('splat')
    const { unmount } = renderWithPlugins(ModelPreview, {
      props: { src: '/view?filename=model.splat', node: { selected: false } as LGraphNode },
    })
    try {
      await vi.advanceTimersByTimeAsync(64)
      const { renderScene } = h.viewInstances[0]
      renderScene.mockClear()
      MockSparkRenderer.instances[0].opts.onDirty?.()
      await vi.advanceTimersByTimeAsync(64)
      expect(renderScene).toHaveBeenCalledTimes(1)
    } finally {
      unmount()
    }
  })

  it('renders saved custom lights and stores edits in the node properties', async () => {
    const original = { rotation: [20, 30, 40], color: '#ff8844', intensity: 2 }
    const node = markRaw({
      selected: true,
      properties: { [MODEL_PREVIEW_LIGHTING_PROPERTY]: { mode: 'custom', lights: [original] } },
      graph: { change: vi.fn() },
    } as unknown as LGraphNode)
    const wrapper = mount(ModelPreview, {
      props: { src: '/view?filename=model.glb', controls: true, node },
      global: { plugins: [makeI18n()], stubs: { ModelPreviewControls: true } },
    })
    try {
      await flushPromises()
      const controls = wrapper.getComponent(ModelPreviewControls)
      expect(controls.props('lighting')).toBe('custom')
      expect(controls.props('customLights')).toEqual([original])

      const updated = { rotation: [0, 0, 90], color: '#4488ff', intensity: 3 }
      controls.vm.$emit('update:custom-lights', [updated])
      expect(node.properties[MODEL_PREVIEW_LIGHTING_PROPERTY]).toEqual({ mode: 'custom', lights: [updated] })
      expect(node.graph?.change).toHaveBeenCalled()

      wrapper.vm.captureCanvas(32, 32)
      const [scene] = h.viewInstances[0].renderToCanvas.mock.lastCall as [THREE.Scene]
      const lights = scene.children.filter((object): object is THREE.Light => object instanceof THREE.Light)
      expect(lights).toHaveLength(1)
      expect(lights[0]).toBeInstanceOf(THREE.DirectionalLight)
      expect(lights[0].position.toArray()).toEqual([expect.closeTo(-5), expect.closeTo(3), expect.closeTo(4)])
      expect(lights[0].color.getHexString()).toBe('4488ff')
      expect(lights[0].intensity).toBe(3)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['phong', 'lambert'] as const)('shows embedded maps from native FBX %s materials', async (type) => {
    const map = new THREE.Texture({ src: 'blob:diffuse', width: 2, height: 2 } as HTMLImageElement)
    const material = type === 'phong'
      ? new THREE.MeshPhongMaterial({ map })
      : new THREE.MeshLambertMaterial({ map })
    const group = new THREE.Group()
    group.add(new THREE.Mesh(new THREE.BoxGeometry(), material))
    h.loadCustomModelAssets.mockResolvedValue({ template: group, clips: [] })
    const wrapper = mount(ModelPreview, {
      props: { src: '/view?filename=textured.fbx', controls: true },
      global: { plugins: [makeI18n()], stubs: { ModelPreviewControls: true } },
    })
    await flushPromises()
    const slots = wrapper.getComponent(ModelPreviewControls).props('mapSlots')
    expect(slots.find((slot) => slot.key === 'map')).toMatchObject({
      source: 'embedded', previewUrl: 'blob:diffuse', count: 1,
    })
    wrapper.unmount()
  })

  it('uses source polygons for FBX/OBJ downloads from every preview consumer', async () => {
    h.exportSourceModel.mockResolvedValue(true)
    const wrapper = mount(ModelPreview, {
      props: { src: '/view?filename=quad.fbx&type=output' },
      global: { plugins: [makeI18n()] },
    })
    await flushPromises()
    await wrapper.vm.exportModel('obj')
    expect(h.exportSourceModel).toHaveBeenCalledWith('/view?filename=quad.fbx&type=output', 'obj')
    expect(h.exportModelObject).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('does not silently triangulate when source conversion fails', async () => {
    h.exportSourceModel.mockRejectedValue(new Error('Conversion failed'))
    const wrapper = mount(ModelPreview, {
      props: { src: '/view?filename=quad.obj&type=output' },
      global: { plugins: [makeI18n()] },
    })
    await flushPromises()
    await expect(wrapper.vm.exportModel('fbx')).rejects.toThrow('Conversion failed')
    expect(h.exportModelObject).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('loads a mesh, emits view-changed and hides the loading overlay', async () => {
    const { emitted } = renderPreview('/view?filename=a.glb&subfolder=3d&type=input')
    await waitForViewChanged(() => emitted())
    expect(h.loadCustomModelAssets).toHaveBeenCalledWith('/view?filename=a.glb&subfolder=3d&type=input')
    expect(screen.queryByText('Loading model…')).toBeNull()
    expect(screen.queryByText('Failed to load model')).toBeNull()
  })

  it('re-emits view-changed when an orbit interaction ends', async () => {
    const { emitted } = renderPreview('/view?filename=a.glb')
    await waitForViewChanged(() => emitted())
    const controls = h.controlsInstances[0]
    controls.listeners['end'][0]()
    expect(emitted()['view-changed']).toHaveLength(2)
  })

  it('persists a thumbnail snapshot after the settle delay', async () => {
    vi.useFakeTimers()
    renderPreview('/view?filename=a.glb')
    await vi.advanceTimersByTimeAsync(50)
    expect(h.persistModelThumbnail).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(700)
    expect(h.persistModelThumbnail).toHaveBeenCalledTimes(1)
    const [url, blob] = h.persistModelThumbnail.mock.calls[0]
    expect(url).toBe('/view?filename=a.glb')
    expect(blob).toBeInstanceOf(Blob)
    expect(h.viewInstances[0].renderToCanvas).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), 256, 256,
    )
  })

  it('shows the failure overlay when loading throws', async () => {
    h.loadCustomModelAssets.mockRejectedValue(new Error('404'))
    renderPreview('/view?filename=broken.glb')
    expect(await screen.findByText('Failed to load model')).toBeInTheDocument()
  })

  it('renders nothing but the viewport for an empty src', async () => {
    renderPreview('')
    await waitFor(() => expect(screen.queryByText('Loading model…')).toBeNull())
    expect(h.classifyModelBytes).not.toHaveBeenCalled()
  })

  it('splat path: lazy-loads spark, adds a SparkRenderer, flips the quaternion', async () => {
    h.classifyModelBytes.mockResolvedValue('splat')
    const { emitted, unmount } = renderPreview('/view?filename=a.splat')
    await waitForViewChanged(() => emitted())

    expect(MockSparkRenderer.instances).toHaveLength(1)
    expect(MockSparkRenderer.instances[0].opts.renderer).toBe(h.viewInstances[0].renderer)
    const splat = MockSplatMesh.instances[0]
    expect(splat.opts.fileName).toBe('a.splat')
    expect(splat.quaternion.w).toBe(0)
    expect(splat.quaternion.x).toBe(1)

    unmount()
    expect(splat.dispose).toHaveBeenCalled()
  })

  it('point-cloud path: builds Points and disposes their resources on unmount', async () => {
    h.classifyModelBytes.mockResolvedValue('pointcloud')
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3))
    const material = new THREE.PointsMaterial()
    const group = new THREE.Group()
    group.add(new THREE.Points(geometry, material))
    h.buildPointCloud.mockReturnValue(group)
    const geoDispose = vi.spyOn(geometry, 'dispose')
    const matDispose = vi.spyOn(material, 'dispose')

    const { emitted, unmount } = renderPreview('/view?filename=cloud.ply')
    await waitForViewChanged(() => emitted())
    expect(h.buildPointCloud).toHaveBeenCalled()

    unmount()
    expect(geoDispose).toHaveBeenCalled()
    expect(matDispose).toHaveBeenCalled()
  })

  it('tears down the renderer view, controls and drag guard on unmount', async () => {
    const { emitted, unmount } = renderPreview('/view?filename=a.glb')
    await waitForViewChanged(() => emitted())
    unmount()
    expect(h.viewInstances[0].dispose).toHaveBeenCalled()
    expect(h.controlsInstances[0].dispose).toHaveBeenCalled()
    expect(h.guardDispose).toHaveBeenCalled()
  })
})
