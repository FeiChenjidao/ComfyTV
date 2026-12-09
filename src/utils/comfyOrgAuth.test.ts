import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  attachComfyOrgAuth,
  comfyOrgExecutionExtraData,
  readComfyOrgAuthSnapshot,
} from './comfyOrgAuth'

describe('attachComfyOrgAuth', () => {
  afterEach(() => {
    delete (window as any).__comfytv_host_pinia
    document.querySelector('#vue-app')?.remove()
    document.querySelector('#app')?.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('is a no-op on a missing api', async () => {
    await expect(attachComfyOrgAuth(null)).resolves.toBeUndefined()
  })

  it('prefers the mounted host session over a stale Pinia captured by an extension', async () => {
    ;(window as any).__comfytv_host_pinia = {
      _s: new Map([
        ['auth', { getWorkspaceAuthToken: vi.fn().mockResolvedValue('stale-workspace-jwt') }],
        ['apiKeyAuth', { getApiKey: () => 'stale-key' }],
      ]),
    }
    const root = document.createElement('div')
    root.id = 'vue-app'
    ;(root as any).__vue_app__ = { config: { globalProperties: { $pinia: {
      _s: new Map([
        ['auth', { getWorkspaceAuthToken: vi.fn().mockResolvedValue('live-workspace-jwt') }],
        ['apiKeyAuth', { getApiKey: () => 'live-key' }],
      ]),
    } } } }
    document.body.appendChild(root)
    await expect(comfyOrgExecutionExtraData({ getAuthStore: async () => undefined })).resolves.toMatchObject({
      auth_token_comfy_org: 'live-workspace-jwt', api_key_comfy_org: 'live-key',
    })
  })

  it('waits for the new API auth provider before reading execution credentials', async () => {
    let ready = false
    const api = { authProvider: {
      waitForInitialization: vi.fn(async () => { ready = true }),
      getAuthToken: vi.fn(async () => ready ? 'provider-jwt' : undefined),
    } }
    await expect(comfyOrgExecutionExtraData(api)).resolves.toMatchObject({
      auth_token_comfy_org: 'provider-jwt',
    })
    expect(api.authProvider.waitForInitialization).toHaveBeenCalledOnce()
  })

  it('waits for local session restoration when deprecated API auth helpers are absent', async () => {
    vi.useFakeTimers()
    const store = {
      isInitialized: false,
      getWorkspaceAuthToken: vi.fn(async () => store.isInitialized ? 'restored-jwt' : undefined),
    }
    ;(window as any).__comfytv_host_pinia = { _s: new Map([['auth', store]]) }
    const pending = comfyOrgExecutionExtraData({ getAuthStore: async () => undefined })
    setTimeout(() => { store.isInitialized = true }, 150)
    await vi.advanceTimersByTimeAsync(200)
    await expect(pending).resolves.toMatchObject({ auth_token_comfy_org: 'restored-jwt' })
    expect(store.getWorkspaceAuthToken).toHaveBeenCalledOnce()
  })

  it('bounds the initialization wait when the host auth store never becomes ready', async () => {
    vi.useFakeTimers()
    ;(window as any).__comfytv_host_pinia = { _s: new Map([['auth', {
      isInitialized: false, getWorkspaceAuthToken: async () => undefined,
    }]]) }
    const pending = comfyOrgExecutionExtraData({})
    await vi.advanceTimersByTimeAsync(4000)
    await expect(pending).resolves.toEqual({ comfy_usage_source: 'comfyui-frontend' })
  })

  it('copies getAuthStore token onto api.authToken', async () => {
    const api: any = {
      waitForAuthInitialization: vi.fn().mockResolvedValue(undefined),
      getAuthStore: vi.fn().mockResolvedValue({
        getAuthToken: vi.fn().mockResolvedValue('jwt-from-store'),
      }),
    }
    await attachComfyOrgAuth(api)
    expect(api.authToken).toBe('jwt-from-store')
  })

  it('reads the host pinia auth store when getAuthStore is empty', async () => {
    const pinia = {
      _s: new Map([
        ['firebaseAuth', { getAuthToken: vi.fn().mockResolvedValue('pinia-jwt') }],
        ['apiKeyAuth', { getApiKey: vi.fn().mockReturnValue('comfyui-key') }],
      ]),
    }
    ;(window as any).__comfytv_host_pinia = pinia
    const api: any = {}
    await attachComfyOrgAuth(api)
    expect(api.authToken).toBe('pinia-jwt')
    expect(api.apiKey).toBe('comfyui-key')
  })

  it('keeps legacy named-store token fields without reading unrelated provider tokens', async () => {
    ;(window as any).__comfytv_host_pinia = {
      _s: new Map([
        ['unrelatedService', { token: 'unrelated-jwt', apiKey: 'unrelated-key' }],
        ['auth', { token: { value: 'legacy-jwt' } }],
      ]),
    }
    await expect(comfyOrgExecutionExtraData({})).resolves.toEqual({
      comfy_usage_source: 'comfyui-frontend',
      auth_token_comfy_org: 'legacy-jwt',
    })
  })

  it('does not overwrite with empty values', async () => {
    const api: any = { authToken: 'keep-me' }
    await attachComfyOrgAuth(api)
    expect(api.authToken).toBe('keep-me')
  })

  it('reads the Firebase getIdToken interface used by the host Run button', async () => {
    ;(window as any).__comfytv_host_pinia = {
      _s: new Map([
        ['firebaseAuth', { getIdToken: vi.fn().mockResolvedValue('firebase-jwt') }],
      ]),
    }
    await expect(comfyOrgExecutionExtraData({})).resolves.toEqual({
      comfy_usage_source: 'comfyui-frontend',
      auth_token_comfy_org: 'firebase-jwt',
    })
  })

  it('discovers a renamed auth store by its getIdToken method', async () => {
    ;(window as any).__comfytv_host_pinia = {
      _s: new Map([
        ['hostFirebase', { getIdToken: vi.fn().mockResolvedValue('firebase-jwt') }],
      ]),
    }
    const api: any = {}
    await attachComfyOrgAuth(api)
    expect(api.authToken).toBe('firebase-jwt')
  })

  it('gets a fresh Firebase token for each stage run without changing the host snapshot', async () => {
    const getIdToken = vi.fn()
      .mockResolvedValueOnce('fresh-jwt')
      .mockResolvedValueOnce('refreshed-jwt')
    const api = {
      authToken: 'previous-jwt',
      getAuthStore: () => ({ getIdToken }),
    }
    expect(await comfyOrgExecutionExtraData(api)).toMatchObject({
      auth_token_comfy_org: 'fresh-jwt',
    })
    expect(await comfyOrgExecutionExtraData(api)).toMatchObject({
      auth_token_comfy_org: 'refreshed-jwt',
    })
    expect(api.authToken).toBe('previous-jwt')
  })

  it('falls back to a compatible getter when getIdToken fails', async () => {
    const api: any = {
      getAuthStore: () => ({
        getIdToken: vi.fn().mockRejectedValue(new Error('not ready')),
        getAuthToken: vi.fn().mockResolvedValue('compatible-jwt'),
      }),
    }
    await attachComfyOrgAuth(api)
    expect(api.authToken).toBe('compatible-jwt')
  })

  it('calls the cached auth store composable with the host Pinia', async () => {
    const pinia = { _s: new Map() }
    ;(window as any).__comfytv_host_pinia = pinia
    const api = {
      authStoreComposable: vi.fn().mockReturnValue({
        getIdToken: vi.fn().mockResolvedValue('composable-jwt'),
      }),
    }
    expect((await readComfyOrgAuthSnapshot(api)).token).toBe('composable-jwt')
    expect(api.authStoreComposable).toHaveBeenCalledWith(pinia)
  })

  it('does not overwrite host-attached workspace credentials', async () => {
    const pinia = {
      _s: new Map([
        ['auth', {
          getWorkspaceAuthToken: vi.fn().mockResolvedValue('wrong-workspace'),
          getAuthToken: vi.fn().mockResolvedValue('wrong-firebase'),
        }],
        ['apiKeyAuth', { getApiKey: vi.fn().mockReturnValue('wrong-key') }],
      ]),
    }
    ;(window as any).__comfytv_host_pinia = pinia
    const api: any = { authToken: 'workspace-jwt', apiKey: 'host-key' }
    await attachComfyOrgAuth(api)
    expect(api.authToken).toBe('workspace-jwt')
    expect(api.apiKey).toBe('host-key')
  })

  it('prefers getWorkspaceAuthToken over getAuthToken when filling', async () => {
    const pinia = {
      _s: new Map([
        ['auth', {
          getWorkspaceAuthToken: vi.fn().mockResolvedValue('workspace-jwt'),
          getIdToken: vi.fn().mockResolvedValue('firebase-id-token'),
          getAuthToken: vi.fn().mockResolvedValue('firebase-jwt'),
        }],
      ]),
    }
    ;(window as any).__comfytv_host_pinia = pinia
    const api: any = {}
    await attachComfyOrgAuth(api)
    expect(api.authToken).toBe('workspace-jwt')
  })

  it('reads credentials already attached by the host', async () => {
    const api: any = {
      authToken: 'attached-jwt',
      apiKey: 'attached-key',
      getAuthStore: vi.fn(),
    }
    await expect(readComfyOrgAuthSnapshot(api)).resolves.toEqual({
      token: 'attached-jwt',
      apiKey: 'attached-key',
    })
    expect(api.getAuthStore).not.toHaveBeenCalled()
  })

  it('builds execution extra data from the host auth stores', async () => {
    const pinia = {
      _s: new Map([
        ['auth', {
          getWorkspaceAuthToken: vi.fn().mockResolvedValue('workspace-jwt'),
        }],
        ['apiKeyAuth', { getApiKey: vi.fn().mockReturnValue('comfyui-key') }],
      ]),
    }
    ;(window as any).__comfytv_host_pinia = pinia

    await expect(comfyOrgExecutionExtraData({})).resolves.toEqual({
      comfy_usage_source: 'comfyui-frontend',
      auth_token_comfy_org: 'workspace-jwt',
      api_key_comfy_org: 'comfyui-key',
    })
  })

  it('reads the current workspace credentials for each stage run instead of reusing attached ones', async () => {
    const getWorkspaceAuthToken = vi.fn()
      .mockResolvedValueOnce('current-workspace-jwt')
      .mockResolvedValueOnce('renewed-workspace-jwt')
    const getApiKey = vi.fn().mockReturnValue('current-api-key')
    ;(window as any).__comfytv_host_pinia = {
      _s: new Map([['apiKeyAuth', { getApiKey }]]),
    }
    const api: any = {
      authToken: 'previous-login-jwt', apiKey: 'previous-api-key',
      getAuthStore: vi.fn().mockResolvedValue({ getWorkspaceAuthToken }),
    }
    await expect(comfyOrgExecutionExtraData(api)).resolves.toMatchObject({
      auth_token_comfy_org: 'current-workspace-jwt', api_key_comfy_org: 'current-api-key',
    })
    await expect(comfyOrgExecutionExtraData(api)).resolves.toMatchObject({
      auth_token_comfy_org: 'renewed-workspace-jwt', api_key_comfy_org: 'current-api-key',
    })
    // Do not mutate the host's queue credentials or change snapshot/persistence behavior.
    expect(api.authToken).toBe('previous-login-jwt')
    expect(api.apiKey).toBe('previous-api-key')
  })

  it('falls back to host-attached credentials when live stores are unavailable', async () => {
    const api: any = {
      authToken: 'attached-jwt', apiKey: 'attached-key',
      getAuthStore: vi.fn().mockRejectedValue(new Error('unavailable')),
    }
    await expect(comfyOrgExecutionExtraData(api)).resolves.toEqual({
      comfy_usage_source: 'comfyui-frontend',
      auth_token_comfy_org: 'attached-jwt', api_key_comfy_org: 'attached-key',
    })
  })
})
