import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { makeI18n } from '@/__tests__/renderHelpers'
import FourViewPreviewV2 from './FourViewPreviewV2.vue'

vi.mock('@/components/ViewFullButton.vue', () => ({
  default: { props: ['url', 'label'], template: '<button :data-url="url">{{ label }}</button>' },
}))

describe('FourViewPreviewV2', () => {
  it('shows four labelled placeholders before running', () => {
    const wrapper = mount(FourViewPreviewV2, { props: { payload: null }, global: { plugins: [makeI18n()] } })
    expect(wrapper.findAll('[data-view]').map(cell => cell.attributes('data-view'))).toEqual(['front', 'right', 'left', 'back'])
    expect(wrapper.findAll('.v2-four-view__label').map(cell => cell.text())).toEqual(['Front', 'Right', 'Left', 'Back'])
    expect(wrapper.findAll('img')).toHaveLength(0)
    wrapper.unmount()
  })

  it('places native-order results in the reference grid and updates every cell on rerun', async () => {
    const payload = (prefix: string) => JSON.stringify({ images: ['back', 'left', 'front', 'right']
      .map(role => ({ role, image_url: `/${prefix}-${role}.png` })) })
    const wrapper = mount(FourViewPreviewV2, { props: { payload: payload('first') }, global: { plugins: [makeI18n()] } })
    for (const role of ['front', 'right', 'left', 'back']) {
      const cell = wrapper.get(`[data-view="${role}"]`)
      expect(cell.get('img').attributes('src')).toBe(`/first-${role}.png`)
      expect(cell.get('button').attributes('data-url')).toBe(`/first-${role}.png`)
    }
    await wrapper.setProps({ payload: payload('next') })
    expect(wrapper.get('[data-view="right"] img').attributes('src')).toBe('/next-right.png')
    await wrapper.setProps({ payload: JSON.stringify({ images: [{ role: 'back', image_url: '/back-only.png' }] }) })
    expect(wrapper.findAll('img')).toHaveLength(1)
    expect(wrapper.find('[data-view="left"] img').exists()).toBe(false)
    expect(wrapper.get('[data-view="back"] img').attributes('src')).toBe('/back-only.png')
    wrapper.unmount()
  })
})
