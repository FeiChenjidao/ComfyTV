/**
 * Copy the host ComfyUI session onto `api.authToken` / `api.apiKey`.
 *
 * `app.queuePrompt` already sets these from the host auth store /
 * `getApiKey()` before calling `api.queuePrompt`. ComfyTV also queues through
 * `api.queuePrompt` directly (stage runs), so those paths need this fill-in —
 * but must not overwrite credentials the host already placed, or API nodes
 * 401 and ComfyUI pops its own login dialog.
 */

function mountedHostPinias(): any[] {
  const candidates: any[] = []
  for (const sel of ['#vue-app', '#app']) {
    const root: any = document.querySelector(sel)
    const vueApp = root?.__vue_app__
    const pinia = vueApp?.config?.globalProperties?.$pinia
                  ?? vueApp?._context?.config?.globalProperties?.$pinia
    if (pinia) candidates.push(pinia)
  }
  return [...new Set(candidates)]
}

function hostPinias(): any[] {
  const win = window as any
  const candidates = mountedHostPinias()
  // The active Pinia captured during extension import can belong to another
  // extension or a previous app mount. Prefer the currently mounted host.
  candidates.push(win.__comfytv_host_pinia, win.app?.extensionManager?._p)
  return [...new Set(candidates.filter(Boolean))]
}

function findHostPinia(): any {
  return hostPinias()[0] ?? null
}

const AUTH_STORE_IDS = ['firebaseAuth', 'auth', 'comfyOrgAuth']
const API_KEY_STORE_IDS = ['apiKeyAuth', 'apiKey']

function namedHostStores(ids: readonly string[]): any[] {
  return hostPinias().flatMap(pinia => ids.map(id => pinia?._s?.get?.(id))).filter(Boolean)
}

function hostStores(): any[] {
  return [...new Set(hostPinias().flatMap(pinia => {
    const map = pinia?._s
    if (!map || typeof map.values !== 'function') return []
    // Named stores first within each host, then compatible renamed stores.
    return [...AUTH_STORE_IDS, ...API_KEY_STORE_IDS].map(id => map.get(id))
      .concat([...map.values()]).filter(Boolean)
  }))]
}

async function waitForAuthInitialization(api: any): Promise<void> {
  try {
    if (typeof api.waitForAuthInitialization === 'function') {
      await api.waitForAuthInitialization()
    } else {
      // Current frontends moved this method onto the API auth provider.
      await api.authProvider?.waitForInitialization?.()
    }
  } catch { /* other live credential sources can still be available */ }
}

async function waitForStoreInitialization(store: any): Promise<void> {
  // Local frontends no longer expose getAuthStore / the API init helper.
  // Their auth store restores the session asynchronously after page load.
  const deadline = Date.now() + 4000
  while (store?.isInitialized === false && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

async function tokenFromStore(store: any): Promise<string | undefined> {
  if (!store) return undefined
  await waitForStoreInitialization(store)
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

  const namedStores = new Set(namedHostStores(AUTH_STORE_IDS))
  for (const store of hostStores()) {
    if (
      !namedStores.has(store)
      && typeof store?.getWorkspaceAuthToken !== 'function'
      && typeof store?.getIdToken !== 'function'
      && typeof store?.getAuthToken !== 'function'
    ) continue
    const t = await tokenFromStore(store)
    if (t) return t
  }
  try {
    const t = await tokenFromStore(api.authProvider)
    if (t) return t
  } catch { /* older/local frontends may only have the host stores */ }
  return undefined
}

function resolveApiKey(_api: any): string | undefined {
  const namedStores = new Set(namedHostStores(API_KEY_STORE_IDS))
  for (const store of hostStores()) {
    if (!namedStores.has(store) && typeof store?.getApiKey !== 'function') continue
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

  await waitForAuthInitialization(api)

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
  await waitForAuthInitialization(api)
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

/** Read the current ComfyUI identity without borrowing cached execution credentials. */
export async function readComfyPublisherIdentity(api: any): Promise<{ email: string; token: string } | null> {
  if (!api || typeof api !== 'object') return null
  await waitForAuthInitialization(api)
  const candidates: any[] = []
  const storesFor = (pinia: any) => {
    const map = pinia?._s
    if (!map || typeof map.values !== 'function') return []
    return [...new Set(['auth', 'firebaseAuth', 'comfyOrgAuth'].map(id => map.get(id))
      .concat([...map.values()].filter(store => typeof store?.getIdToken === 'function')).filter(Boolean))]
  }
  // The mounted app is authoritative; deprecated API helpers can retain another Pinia.
  candidates.push(...mountedHostPinias().flatMap(storesFor))
  try { const store = await api.getAuthStore?.(); if (store) candidates.push(store) } catch { /* use host Pinia */ }
  try {
    const source = api.authStoreComposable
    const store = typeof source === 'function' ? source(findHostPinia() ?? undefined) : source
    if (store) candidates.push(store)
  } catch { /* use host Pinia */ }
  candidates.push(...hostPinias().flatMap(storesFor), api.authProvider)
  const unwrap = (value: any) => value && typeof value === 'object' && 'value' in value ? value.value : value
  for (const store of [...new Set(candidates.filter(Boolean))]) {
    await waitForStoreInitialization(store)
    if (unwrap(store.isInitialized) === false) throw new Error('ComfyUI 登录信息仍在加载，请稍后刷新登录信息。')
    if (unwrap(store.isAuthenticated) === false) {
      // API-key sign-in is a separate auth rail. Read its profile, never its key.
      const keyStore = namedHostStores(API_KEY_STORE_IDS).find(source => unwrap(source.isAuthenticated) === true)
      const email = unwrap(keyStore?.currentUser)?.email
      return typeof email === 'string' && email ? { email, token: '' } : null
    }
    const user = unwrap(store.currentUser)
    const sessionUser = unwrap(store.sessionUser)
    const email = unwrap(store.userEmail) || user?.email || sessionUser?.email || ''
    const owner = user?.uid || sessionUser?.id || unwrap(store.userId)
    // Desktop and SSO sessions legitimately have no Firebase currentUser.
    if ('currentUser' in store && !user && !sessionUser && !email && unwrap(store.isAuthenticated) !== true) return null
    const getter = typeof user?.getIdToken === 'function' ? () => user.getIdToken() :
      typeof store.getIdToken === 'function' ? () => store.getIdToken() :
      typeof store.getAuthToken === 'function' ? () => store.getAuthToken() : null
    if (!getter) {
      if (email) return { email, token: '' }
      continue
    }
    try {
      let token = await getter()
      if (!token && typeof store.getAuthToken === 'function') token = await store.getAuthToken()
      if (unwrap(store.isAuthenticated) === false || unwrap(store.currentUser) !== user) return null
      const currentSession = unwrap(store.sessionUser)
      if ((unwrap(store.currentUser)?.uid || currentSession?.id || unwrap(store.userId)) !== owner) return null
      if ((unwrap(store.userEmail) || unwrap(store.currentUser)?.email || currentSession?.email || '') !== email) return null
      if (typeof token === 'string' && token) return { email, token }
      if (email) return { email, token: '' }
    } catch {
      throw new Error('已识别 ComfyUI 登录账号，但暂时无法取得当前发布凭证，请刷新登录信息后重试。')
    }
  }
  throw new Error('暂时无法读取此版本 ComfyUI 的登录接口，请刷新页面后重试。')
}
