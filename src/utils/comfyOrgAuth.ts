/**
 * Copy the host ComfyUI session onto `api.authToken` / `api.apiKey`.
 *
 * `app.queuePrompt` already sets these from the host auth store /
 * `getApiKey()` before calling `api.queuePrompt`. ComfyTV also queues through
 * `api.queuePrompt` directly (stage runs), so those paths need this fill-in —
 * but must not overwrite credentials the host already placed, or API nodes
 * 401 and ComfyUI pops its own login dialog.
 */

function findHostPinia(): any {
  const win = window as any
  if (win.__comfytv_host_pinia) return win.__comfytv_host_pinia
  for (const sel of ['#vue-app', '#app']) {
    const root: any = document.querySelector(sel)
    const vueApp = root?.__vue_app__
    const pinia = vueApp?.config?.globalProperties?.$pinia
                  ?? vueApp?._context?.config?.globalProperties?.$pinia
    if (pinia) return pinia
  }
  return win.app?.extensionManager?._p ?? null
}

const AUTH_STORE_IDS = ['firebaseAuth', 'auth', 'comfyOrgAuth']
const API_KEY_STORE_IDS = ['apiKeyAuth', 'apiKey']

function hostStore(id: string): any {
  return findHostPinia()?._s?.get?.(id)
}

function hostStores(): any[] {
  const map = findHostPinia()?._s
  if (!map || typeof map.values !== 'function') return []
  return [...map.values()]
}

async function tokenFromStore(store: any): Promise<string | undefined> {
  if (!store) return undefined
  // Same source as app.queuePrompt — prefer workspace token over raw Firebase.
  try {
    const t = await store.getWorkspaceAuthToken?.()
    if (typeof t === 'string' && t) return t
  } catch { /* store may not expose workspace helper */ }
  try {
    const t = await store.getIdToken?.()
    if (typeof t === 'string' && t) return t
  } catch { /* Firebase may not be ready */ }
  try {
    const t = await store.getAuthToken?.()
    if (typeof t === 'string' && t) return t
  } catch { /* store may not be ready */ }
  const raw = store.token ?? store.idToken ?? store.authToken
  const value = typeof raw === 'string' ? raw : raw?.value
  return typeof value === 'string' && value ? value : undefined
}

function keyFromStore(store: any): string | undefined {
  if (!store) return undefined
  try {
    const k = store.getApiKey?.()
    if (typeof k === 'string' && k) return k
  } catch { /* ignore */ }
  const raw = store.apiKey
  const value = typeof raw === 'string' ? raw : raw?.value
  return typeof value === 'string' && value ? value : undefined
}

async function resolveAuthToken(api: any): Promise<string | undefined> {
  try {
    const store = await api.getAuthStore?.()
    const t = await tokenFromStore(store)
    if (t) return t
  } catch { /* private / stubbed on some frontends */ }

  try {
    const composable = api.authStoreComposable
    const store = typeof composable === 'function'
      ? composable(findHostPinia() ?? undefined)
      : composable
    const t = await tokenFromStore(store)
    if (t) return t
  } catch { /* ignore */ }

  for (const id of AUTH_STORE_IDS) {
    const t = await tokenFromStore(hostStore(id))
    if (t) return t
  }
  for (const store of hostStores()) {
    if (
      typeof store?.getWorkspaceAuthToken !== 'function'
      && typeof store?.getIdToken !== 'function'
      && typeof store?.getAuthToken !== 'function'
    ) continue
    const t = await tokenFromStore(store)
    if (t) return t
  }
  return undefined
}

function resolveApiKey(_api: any): string | undefined {
  for (const id of API_KEY_STORE_IDS) {
    const k = keyFromStore(hostStore(id))
    if (k) return k
  }
  for (const store of hostStores()) {
    if (typeof store?.getApiKey !== 'function') continue
    const k = keyFromStore(store)
    if (k) return k
  }
  return undefined
}

export async function attachComfyOrgAuth(api: any): Promise<void> {
  if (!api || typeof api !== 'object') return

  // Host already attached credentials (normal Run button). Do not replace them
  // with a different store's token — that was wiping workspace auth and 401'ing
  // paid API nodes whenever ComfyTV's queuePrompt patch ran.
  const hadToken = typeof api.authToken === 'string' && !!api.authToken
  const hadKey = typeof api.apiKey === 'string' && !!api.apiKey
  if (hadToken && hadKey) return

  try {
    await api.waitForAuthInitialization?.()
  } catch { /* desktop / unauthenticated */ }

  if (!hadToken) {
    const token = await resolveAuthToken(api)
    if (token) api.authToken = token
  }
  if (!hadKey) {
    const key = resolveApiKey(api)
    if (key) api.apiKey = key
  }
}

export async function readComfyOrgAuthSnapshot(api: any, options?: {
  preferCurrentSession?: boolean
}): Promise<{
  token?: string
  apiKey?: string
}> {
  if (!api || typeof api !== 'object') return {}
  try {
    await api.waitForAuthInitialization?.()
  } catch { /* desktop / unauthenticated */ }
  const attachedToken = typeof api.authToken === 'string' && api.authToken
    ? api.authToken
    : undefined
  const attachedKey = typeof api.apiKey === 'string' && api.apiKey
    ? api.apiKey
    : undefined
  // Standalone stage runs bypass app.queuePrompt, which normally reads the
  // current workspace login before every submission. api.authToken/apiKey can
  // still hold credentials from an earlier login or workspace.
  const token = options?.preferCurrentSession
    ? await resolveAuthToken(api) ?? attachedToken
    : attachedToken ?? await resolveAuthToken(api)
  const apiKey = options?.preferCurrentSession
    ? resolveApiKey(api) ?? attachedKey
    : attachedKey ?? resolveApiKey(api)
  return {
    ...(token ? { token } : {}),
    ...(apiKey ? { apiKey } : {}),
  }
}

export async function comfyOrgExecutionExtraData(api: any): Promise<Record<string, string>> {
  const auth = await readComfyOrgAuthSnapshot(api, { preferCurrentSession: true })
  return {
    comfy_usage_source: 'comfyui-frontend',
    ...(auth.token ? { auth_token_comfy_org: auth.token } : {}),
    ...(auth.apiKey ? { api_key_comfy_org: auth.apiKey } : {}),
  }
}
