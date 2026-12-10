import { screen, within } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'

import { renderWithPlugins } from '@/__tests__/renderHelpers'
import { PluginUpdateStatusSchema } from '@/api/schemas/pluginUpdate'

import PluginUpdateDialog from './PluginUpdateDialog.vue'

const availableUpdate = {
  ok: true,
  is_repo: true,
  has_git: true,
  update_available: true,
  local_version: '1.0.0',
  remote_version: '1.1.0',
  behind: 3,
}

describe('PluginUpdateDialog', () => {
  it('shows commit summaries and the total when the update log is truncated', () => {
    const status = PluginUpdateStatusSchema.parse({
      ...availableUpdate,
      update_log: [
        { sha: '81259f1', subject: 'Read embedded alpha' },
        { sha: '880685a', subject: 'Show Alpha Merge in the catalog' },
      ],
    })
    renderWithPlugins(PluginUpdateDialog, { props: { status, onResolve: vi.fn() } })

    const log = screen.getByRole('list', { name: 'Update log' })
    expect(within(log).getAllByRole('listitem').map(item => item.textContent)).toEqual([
      expect.stringMatching(/81259f1\s*Read embedded alpha/),
      expect.stringMatching(/880685a\s*Show Alpha Merge in the catalog/),
    ])
    expect(screen.getByText('Showing the latest 2 of 3 releases.')).toBeInTheDocument()
  })

  it('can still offer updates from a server without update log data', () => {
    const status = PluginUpdateStatusSchema.parse(availableUpdate)
    renderWithPlugins(PluginUpdateDialog, { props: { status, onResolve: vi.fn() } })

    expect(screen.queryByRole('list', { name: 'Update log' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update now' })).toBeEnabled()
  })
})
