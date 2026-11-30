import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import { makeI18n } from '@/__tests__/renderHelpers'
import type { CropBox } from '@/composables/stages/useCropStage'
import type { Bounds } from '@/composables/widgets/useImageCrop'
import CropCanvas from './CropCanvas.vue'

describe('CropCanvas', () => {
  it('selects and moves an inactive crop box during the same pointer press', async () => {
    const boxes = ref<CropBox[]>([
      { id: 'a', x: 10, y: 20, width: 50, height: 60 },
      { id: 'b', x: 130, y: 110, width: 80, height: 90 },
    ])
    const selectedId = ref('a')
    const selected = computed(() => boxes.value.find(box => box.id === selectedId.value)!)
    const wrapper = mount(defineComponent({
      setup: () => () => h(CropCanvas, {
        sourceImageUrl: '/source.png',
        bounds: selected.value,
        boxes: boxes.value,
        selectedId: selectedId.value,
        onSelect: (id: string) => { selectedId.value = id },
        'onUpdate:bounds': (bounds: Bounds) => Object.assign(selected.value, bounds),
      }),
    }), {
      global: { plugins: [makeI18n()], stubs: { ComfyTVSelect: true } },
    })

    try {
      const viewport = wrapper.get<HTMLDivElement>('.crop-canvas-backdrop')
      const image = wrapper.get('img')
      Object.defineProperties(image.element, {
        naturalWidth: { value: 400 },
        naturalHeight: { value: 300 },
      })
      Object.defineProperties(viewport.element, {
        clientWidth: { value: 400 },
        clientHeight: { value: 300 },
      })
      vi.spyOn(viewport.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300))
      const capture = vi.spyOn(viewport.element, 'setPointerCapture').mockImplementation(() => {})
      vi.spyOn(viewport.element, 'hasPointerCapture').mockReturnValue(true)
      const release = vi.spyOn(viewport.element, 'releasePointerCapture').mockImplementation(() => {})
      await image.trigger('load')

      const inactive = wrapper.get('.crop-box--idle')
      await inactive.trigger('pointerdown', { button: 0, pointerId: 1, clientX: 160, clientY: 150 })
      expect(selectedId.value).toBe('b')
      expect(viewport.element.contains(inactive.element)).toBe(false)
      expect(capture).toHaveBeenCalledWith(1)
      expect(boxes.value[1]).toEqual({ id: 'b', x: 130, y: 110, width: 80, height: 90 })

      await viewport.trigger('pointermove', { pointerId: 1, clientX: 200, clientY: 180 })
      expect(boxes.value[1]).toEqual({ id: 'b', x: 170, y: 140, width: 80, height: 90 })
      expect(boxes.value[0]).toEqual({ id: 'a', x: 10, y: 20, width: 50, height: 60 })

      await viewport.trigger('pointerup', { pointerId: 1 })
      expect(release).toHaveBeenCalledWith(1)
      await viewport.trigger('pointermove', { pointerId: 1, clientX: 300, clientY: 250 })
      expect(boxes.value[1]).toMatchObject({ x: 170, y: 140 })
    } finally {
      wrapper.unmount()
    }
  })
})
