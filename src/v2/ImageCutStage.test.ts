import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { expect, it, vi } from 'vitest'
import { computed } from 'vue'

import { renderWithPlugins } from '@/__tests__/renderHelpers'
import { handleClipboardImageCopy } from '@/composables/stages/clipboardImageCopy'
import * as imageCut from '@/composables/stages/useImageCut'
import type { LGraphNode } from '@/lib/comfyApp'
import type { StageState } from '@/stores/stageStore'
import { isComfyTVModalOpen } from '@/utils/modal'
import ImageCutStage from './ImageCutStage.vue'

vi.mock('@/v2/transformV2', () => ({ installTransformEditorCss: vi.fn() }))

function copyShortcut(shiftKey = false) {
  return new KeyboardEvent('keydown', { key: shiftKey ? 'C' : 'c', ctrlKey: true, shiftKey, bubbles: true, cancelable: true })
}

function imageCutProps() {
  const node = { id: 1, widgets: [] } as unknown as LGraphNode
  const state: StageState = {
    kind: 'image-batch', variant: 'transform', outputType: 'COMFYTV_IMAGES',
    output: null, outputs: [], running: false, inputs: [], mainPrompt: '',
  }
  return { node, state }
}

it('shows grid presets and manual line controls in the same Split tab', async () => {
  const { unmount } = renderWithPlugins(ImageCutStage, { props: imageCutProps() })
  try {
    await fireEvent.click(screen.getByRole('button', { name: 'Open editor' }))
    const dialog = within(await screen.findByRole('dialog'))
    const tabs = within(dialog.getByRole('group', { name: 'Crop and split mode' }))
    expect(tabs.getAllByRole('button').map(button => button.textContent)).toEqual(['Crop', 'Split'])
    await fireEvent.click(tabs.getByRole('button', { name: 'Split' }))
    const preset = dialog.getByRole('button', { name: '2×3' })
    await fireEvent.click(preset)
    expect(preset.getAttribute('data-on')).toBe('1')
    expect(dialog.getByRole('button', { name: /add vertical/i })).toBeTruthy()
    expect(dialog.getByRole('button', { name: /add horizontal/i })).toBeTruthy()
  } finally {
    unmount()
  }
})

it('closes the editor after creating a model and keeps it open when creation fails', async () => {
  const useImageCut = imageCut.useImageCut
  const generateModel = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const spy = vi.spyOn(imageCut, 'useImageCut').mockImplementation((node, state) => ({
    ...useImageCut(node, state),
    tiles: computed(() => [{
      index: 0, id: '1', x: 0, y: 0, width: 100, height: 100, faceLabel: undefined, label: '1',
    }]),
    generateModel,
  }))
  const { unmount } = renderWithPlugins(ImageCutStage, { props: imageCutProps() })
  try {
    await fireEvent.click(screen.getByRole('button', { name: 'Open editor' }))
    const dialog = within(await screen.findByRole('dialog'))
    await fireEvent.click(dialog.getByRole('button', { name: 'Generate model' }))
    await waitFor(() => expect(generateModel).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('dialog')).toBeTruthy()
    await fireEvent.click(dialog.getByRole('button', { name: 'Generate model' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(generateModel).toHaveBeenCalledTimes(2)
  } finally {
    unmount()
    spy.mockRestore()
  }
})

it('deletes selected split lines with Delete while preserving text editing and graph nodes', async () => {
  const useImageCut = imageCut.useImageCut
  let cut!: ReturnType<typeof useImageCut>
  const spy = vi.spyOn(imageCut, 'useImageCut').mockImplementation((node, state) => {
    cut = useImageCut(node, state)
    return cut
  })
  const canvasKey = vi.fn()
  document.addEventListener('keydown', canvasKey)
  const { unmount } = renderWithPlugins(ImageCutStage, { props: imageCutProps() })
  try {
    await fireEvent.click(screen.getByRole('button', { name: 'Open editor' }))
    const dialog = await screen.findByRole('dialog')
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Split' }))
    await fireEvent.click(within(dialog).getByRole('button', { name: '2×3' }))
    const remove = within(dialog).getByRole('button', { name: 'Delete (Delete)' })
    expect(remove.hasAttribute('disabled')).toBe(true)

    cut.split.selectSplit('v', 0)
    await fireEvent.keyDown(dialog, { key: 'Delete' })
    expect(cut.split.vSplits.value).toHaveLength(1)
    expect(cut.split.selected.value).toBeNull()
    expect(canvasKey).not.toHaveBeenCalled()

    cut.split.selectSplit('h', 0)
    const input = document.createElement('input')
    dialog.append(input)
    const nativeDelete = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })
    expect(input.dispatchEvent(nativeDelete)).toBe(true)
    expect(cut.split.hSplits.value).toHaveLength(1)
    await fireEvent.keyDown(dialog, { key: 'Delete' })
    expect(cut.split.hSplits.value).toHaveLength(0)

    await fireEvent.keyDown(dialog, { key: 'Delete' })
    expect(cut.split.vSplits.value).toHaveLength(1)
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await fireEvent.keyDown(document.body, { key: 'Delete' })
    expect(canvasKey).toHaveBeenCalledTimes(1)
  } finally {
    unmount()
    spy.mockRestore()
    document.removeEventListener('keydown', canvasKey)
  }
})

it('keeps the canvas copy shortcuts out of the crop editor while allowing native text copy', async () => {
  const { node, state } = imageCutProps()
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
