import { screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { renderWithPlugins } from '@/__tests__/renderHelpers'
import type { StorageScan } from '@/api/schemas'

import StorageCleanupDialog from './StorageCleanupDialog.vue'

const mocks = vi.hoisted(() => ({
  scanStorage: vi.fn(),
  listStorageItems: vi.fn(),
  cleanupStorage: vi.fn(),
  restoreStorageItems: vi.fn(),
  purgeStorageTrash: vi.fn(),
}))

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  ...mocks,
}))

const scan: StorageScan = {
  scan_id: 'scan-1',
  scanned_at: 1,
  expires_at: 601,
  managed_files: 12,
  managed_bytes: 1024 * 1024,
  reclaimable_files: 2,
  reclaimable_bytes: 2048,
  protected_bytes: 1024 * 1024 - 2048,
  trash_bytes: 0,
  categories: [
    { id: 'thumbs', kind: 'cache', files: 2, bytes: 2048, auto_eligible: true },
    { id: 'orphan_editor', kind: 'orphan', files: 0, bytes: 0, auto_eligible: false },
    { id: 'trash', kind: 'trash', files: 0, bytes: 0, auto_eligible: false },
  ],
}

describe('StorageCleanupDialog', () => {
  beforeEach(() => {
    Object.values(mocks).forEach(mock => mock.mockReset())
    mocks.scanStorage.mockResolvedValue(scan)
    mocks.listStorageItems.mockResolvedValue({
      scan_id: 'scan-1', category: 'thumbs', total: 2, offset: 0,
      items: [
        { id: 'a', category: 'thumbs', root: 'output', path: 'comfytv/thumbs/a.webp', bytes: 1024, modified_at: 1, reason: 'cache' },
        { id: 'b', category: 'thumbs', root: 'output', path: 'comfytv/thumbs/b.webp', bytes: 1024, modified_at: 1, reason: 'cache' },
      ],
    })
  })

  it('shows storage totals and loads category files on expand', async () => {
    renderWithPlugins(StorageCleanupDialog)

    await waitFor(() => expect(mocks.scanStorage).toHaveBeenCalledWith(false))
    expect(await screen.findByText('ComfyTV storage')).toBeInTheDocument()
    expect(screen.getByText('Thumbnail cache')).toBeInTheDocument()
    expect(screen.getByText('1.00 MB')).toBeInTheDocument()

    await userEvent.click(screen.getAllByRole('button', { name: '▸' })[0]!)
    await waitFor(() => expect(mocks.listStorageItems).toHaveBeenCalledWith('scan-1', 'thumbs', 0, 100))
    expect(screen.getByText('output/comfytv/thumbs/a.webp')).toBeInTheDocument()
  })
})
