import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { expect, it, vi } from 'vitest'

import { renderWithPlugins } from '@/__tests__/renderHelpers'
import { handleClipboardImageCopy } from '@/composables/stages/clipboardImageCopy'
import type { LGraphNode } from '@/lib/comfyApp'
import type { StageState } from '@/stores/stageStore'
import { isComfyTVModalOpen } from '@/utils/modal'
import ImageCutStage from './ImageCutStage.vue'

vi.mock('@/v2/transformV2', () => ({ installTransformEditorCss: vi.fn() }))

function copyShortcut(shiftKey = false) {
  return new KeyboardEvent('keydown', { key: shiftKey ? 'C' : 'c', ctrlKey: true, shiftKey, bubbles: true, cancelable: true })
}

it('keeps the canvas copy shortcuts out of the crop editor while allowing native text copy', async () => {
  const node = { id: 1, widgets: [] } as unknown as LGraphNode
  const state: StageState = {
    kind: 'image-batch', variant: 'transform', outputType: 'COMFYTV_IMAGES',
    output: null, outputs: [], running: false, inputs: [], mainPrompt: '',
  }
  const resolveStageState = vi.fn(() => state)
  const canvasCopy = vi.fn()
  const canvasKey = vi.fn()
  const shortcut = (event: KeyboardEvent) => {
    handleClipboardImageCopy({ canvas: { selected_nodes: { 1: node } } }, event, {
      resolveStageState,
      resolveUrl: url => url,
    })
  }
  window.addEventListener('keydown', shortcut, true)
  document.addEventListener('keydown', canvasKey)
  document.addEventListener('copy', canvasCopy)
  const { unmount } = renderWithPlugins(ImageCutStage, { props: { node, state } })
  try {
    await fireEvent.click(screen.getByRole('button', { name: 'Open editor' }))
    const dialog = await screen.findByRole('dialog')
    expect(isComfyTVModalOpen()).toBe(true)

    expect(dialog.dispatchEvent(copyShortcut())).toBe(true)
    expect(dialog.dispatchEvent(copyShortcut(true))).toBe(false)
    expect(resolveStageState).not.toHaveBeenCalled()
    expect(canvasKey).not.toHaveBeenCalled()

    const input = dialog.querySelector('input')!
    input.focus()
    expect(input.dispatchEvent(copyShortcut())).toBe(true)
    expect(input.dispatchEvent(new Event('copy', { bubbles: true, cancelable: true }))).toBe(true)
    expect(canvasCopy).not.toHaveBeenCalled()
    expect(canvasKey).not.toHaveBeenCalled()

    await fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(isComfyTVModalOpen()).toBe(false))
    document.body.dispatchEvent(copyShortcut())
    document.body.dispatchEvent(new Event('copy', { bubbles: true }))
    expect(canvasKey).toHaveBeenCalledTimes(1)
    expect(canvasCopy).toHaveBeenCalledTimes(1)
  } finally {
    unmount()
    window.removeEventListener('keydown', shortcut, true)
    document.removeEventListener('keydown', canvasKey)
    document.removeEventListener('copy', canvasCopy)
  }
})
