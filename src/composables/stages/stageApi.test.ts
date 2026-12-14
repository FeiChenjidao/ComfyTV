import { beforeEach, describe, expect, it, vi } from 'vitest'

import { app } from '@/lib/comfyApp'
import { postPickedIndex } from './stageApi'

const fetchApi = app.api!.fetchApi as unknown as ReturnType<typeof vi.fn>
const stageUid = 'workflow-file:workflows/a.json::uid'

describe('postPickedIndex', () => {
  beforeEach(() => {
    fetchApi.mockReset()
  })

  it('POSTs the picked index and the owning stage to the output endpoint', async () => {
    fetchApi.mockResolvedValueOnce(new Response('{}', { status: 200 }))
    await postPickedIndex(42, 3, stageUid)
    expect(fetchApi).toHaveBeenCalledWith(
      '/comfytv/outputs/42/picked_index',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ picked_index: 3, stage_uid: stageUid }),
      }),
    )
  })

  it('warns on a non-ok, non-404 response without throwing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    fetchApi.mockResolvedValueOnce(new Response('', { status: 500 }))
    await expect(postPickedIndex(1, 0, stageUid)).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('ignores a 404 response', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    fetchApi.mockResolvedValueOnce(new Response('', { status: 404 }))
    await postPickedIndex(1, 0, stageUid)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('swallows a thrown error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    fetchApi.mockRejectedValueOnce(new Error('network'))
    await expect(postPickedIndex(1, 0, stageUid)).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
