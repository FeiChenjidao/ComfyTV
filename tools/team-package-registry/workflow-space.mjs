/** Personal publishing accounts, confined to the workflow product namespace. */
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { readFile, realpath, writeFile, link, rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import path from 'node:path';
import { parseWorkflow, readZip, sealWorkflow } from './workflow-bundle.mjs';
import { createComfyIdentityVerifier } from './comfy-identity.mjs';

export const WORKFLOW_PRODUCT = 'comfytv-workflows';
const derive = promisify(scrypt);
const SESSION_AGE = 12 * 60 * 60 * 1000;
const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const hash = value => createHash('sha256').update(value).digest('hex');
const profile = user => ({ id: user.id, username: user.username, displayName: user.displayName, disabled: user.disabled, createdAt: user.createdAt,
  ...(user.comfySubject ? { email: user.email, identityProvider: 'comfyui' } : {}) });

export async function createWorkflowSpace({ root, blobs, getState, mutate, atomicJson, json, authorized, HttpError,
  compareVersions, semanticVersion, identifier, maxUploadBytes, options = {}, logger = console }) {
  const enabled = options.enabled !== false;
  const registrationOpen = options.registrationOpen !== false;
  const verifyComfyIdentity = createComfyIdentityVerifier({ projectId: options.comfyFirebaseProject ?? 'dreamboothy',
    ...(options.fetchComfyCertificates ? { fetchCertificates: options.fetchComfyCertificates } : {}),
    ...(options.fetchComfyAccount ? { fetchAccount: options.fetchComfyAccount } : {}) });
  const uploadLimit = Math.min(maxUploadBytes, (options.maxUploadMB ?? 128) * 1024 * 1024);
  if (!Number.isSafeInteger(uploadLimit) || uploadLimit < 1) throw new Error('Invalid workflow upload limit');
  const fail = (status, message) => { throw new HttpError(status, message); };
  const file = path.join(root, 'workflow-users.json');
  let users = [];
  if (enabled) {
    try {
      if (await realpath(file) !== file) throw new Error('Workflow accounts cannot use a redirected file');
      const stored = JSON.parse(await readFile(file, 'utf8'));
      if (stored.schemaVersion !== 1 || !Array.isArray(stored.users) || stored.users.length > 1000) throw new Error('Invalid workflow users');
      const seen = new Set();
      for (const user of stored.users) {
        if (!user || !usernamePattern.test(user.username) || seen.has(user.username)
            || !/^[a-f0-9]{32}$/.test(user.id) || !/^[a-f0-9]{32}$/.test(user.salt)
            || !/^[a-f0-9]{128}$/.test(user.passwordHash) || typeof user.disabled !== 'boolean'
            || typeof user.displayName !== 'string' || !user.displayName || user.displayName.length > (user.comfySubject ? 254 : 60)
            || (user.comfySubject && (typeof user.comfySubject !== 'string' || typeof user.email !== 'string'))) throw new Error('Invalid workflow account');
        seen.add(user.username);
      }
      users = stored.users;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  let userMutation = Promise.resolve(), activeHashes = 0, activeUploads = 0;
  const changeUsers = operation => {
    const next = userMutation.then(async () => {
      const draft = structuredClone(users), result = operation(draft);
      await atomicJson(file, { schemaVersion: 1, users: draft }); users = draft; return result;
    });
    userMutation = next.catch(() => {}); return next;
  };
  const sessions = new Map(), rates = new Map();
  const limit = (key, maximum, duration) => {
    const now = Date.now();
    for (const [name, value] of rates) if (value.until <= now) rates.delete(name);
    if (!rates.has(key) && rates.size >= 10000) fail(429, '请求过多，请稍后再试');
    const value = rates.get(key) ?? { count: 0, until: now + duration };
    if (++value.count > maximum) fail(429, '请求过多，请稍后再试');
    rates.set(key, value);
  };
  async function passwordHash(password, salt) {
    if (activeHashes >= 4) fail(429, '登录服务繁忙，请稍后再试');
    activeHashes++;
    try { return Buffer.from(await derive(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 })).toString('hex'); }
    finally { activeHashes--; }
  }
  function guard(request) {
    if (request.headers['x-workflow-space'] !== '1') fail(403, '缺少工作流发布请求标记');
    if (request.headers.origin) {
      let origin;
      try { origin = new URL(request.headers.origin); } catch { fail(403, '无效请求来源'); }
      if (!['http:', 'https:'].includes(origin.protocol) || origin.host !== request.headers.host) fail(403, '不允许跨站发布');
    }
  }
  async function body(request, maximum) {
    const declared = Number(request.headers['content-length']);
    if (Number.isFinite(declared) && declared > maximum) fail(413, '上传大小超出限制');
    let size = 0; const chunks = [];
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > maximum) { request.resume(); fail(413, '上传大小超出限制'); }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  async function input(request) {
    if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') fail(415, '需要 JSON 请求');
    try {
      const parsed = JSON.parse((await body(request, 16 * 1024)).toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail(400, '无效 JSON');
      return parsed;
    } catch (error) { if (error instanceof HttpError) throw error; fail(400, '无效 JSON'); }
  }
  function credentials(data, registration) {
    const username = typeof data.username === 'string' ? data.username.trim().toLowerCase() : '';
    if (!usernamePattern.test(username) || typeof data.password !== 'string' || data.password.length > 128
        || data.password.length < (registration ? 12 : 1)) fail(400, '账号需为 3–32 位字母、数字、点、横线或下划线，注册密码需为 12–128 个字符');
    return { username, password: data.password };
  }
  function sessionToken(request) {
    const bearer = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    return bearer ?? request.headers.cookie?.split(';').map(item => item.trim()).find(item => item.startsWith('workflow_session='))?.slice(17) ?? '';
  }
  function member(request) {
    const session = sessions.get(hash(sessionToken(request)));
    const user = session && users.find(item => item.id === session.user);
    if (!session || session.expires <= Date.now() || !user || user.disabled) fail(401, '请先登录工作流空间');
    return user;
  }
  function cookie(request, token, maxAge = SESSION_AGE / 1000) {
    return `workflow_session=${token}; Path=/api/v1/workflow-space; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${request.socket.encrypted ? '; Secure' : ''}`;
  }
  function issueSession(request, response, user, identityExpires = Infinity) {
    const now = Date.now();
    for (const [key, session] of sessions) if (session.expires <= now) sessions.delete(key);
    const own = [...sessions].filter(([, session]) => session.user === user.id);
    while (own.length >= 10) sessions.delete(own.shift()[0]);
    if (sessions.size >= 10000) fail(429, '登录会话过多，请稍后再试');
    const token = randomBytes(32).toString('base64url');
    const expires = Math.min(now + SESSION_AGE, identityExpires);
    sessions.set(hash(token), { user: user.id, expires });
    return json(response, 200, { ok: true, user: profile(user), token, expiresAt: new Date(expires).toISOString() }, { 'set-cookie': cookie(request, token, Math.floor((expires - now) / 1000)) });
  }
  function label(value, maximum, fallback = '') {
    const result = value ?? fallback;
    if (typeof result !== 'string' || result.length > maximum || /[\0]/.test(result)) fail(400, '文字长度或内容无效');
    return result.trim();
  }
  function packages() { return getState().products.find(item => item.id === WORKFLOW_PRODUCT)?.packages ?? []; }
  function latest(item) { return [...item.releases].filter(release => release.channel === 'stable' && !release.withdrawn).sort((a, b) => compareVersions(b.version, a.version))[0]; }
  function view(item) {
    const releases = item.releases.filter(release => release.channel === 'stable' && !release.withdrawn).sort((a, b) => compareVersions(b.version, a.version));
    return { id: item.id, name: item.name, releases: releases.map(release => ({ version: release.version, notes: release.notes,
      publishedAt: release.publishedAt, publisher: release.workflow?.publisher ?? null, nodeCount: release.workflow?.nodeCount ?? 0,
      assetCount: release.workflow?.assetCount ?? 0, artifact: release.artifacts.find(item => item.platform === 'any') && {
        ...release.artifacts.find(item => item.platform === 'any'),
        url: `/api/v1/artifacts/${release.artifacts.find(item => item.platform === 'any').sha256}/${release.artifacts.find(item => item.platform === 'any').fileName}`,
      }, jsonUrl: `/api/v1/workflow-space/workflows/${item.id}/${release.version}/json` })) };
  }

  return async function handle(request, response, url, parts) {
    if (parts[0] !== 'api' || parts[1] !== 'v1' || parts[2] !== 'workflow-space') return false;
    if (!enabled) fail(404, '工作流空间未启用');
    const route = parts.slice(3).join('/');
    if (request.method === 'GET' && route === 'config') {
      json(response, 200, { ok: true, registrationOpen, maxUploadBytes: uploadLimit, product: WORKFLOW_PRODUCT,
        collaborativePublishing: true, comfyUiIdentity: true, comfyUiSessionIdentity: true, maxJsonBytes: 16 * 1024 * 1024 }); return true;
    }
    if (request.method === 'POST' && route === 'comfy-login') {
      guard(request);
      limit(`comfy-auth:${request.socket.remoteAddress ?? 'unknown'}`, 120, 10 * 60 * 1000);
      const data = await input(request);
      let identity;
      try { identity = await verifyComfyIdentity(data.idToken); }
      catch (error) { fail(401, error.message); }
      const username = `comfy-${hash(identity.subject).slice(0, 26)}`;
      const user = await changeUsers(draft => {
        let user = draft.find(item => item.comfySubject === identity.subject);
        if (user?.disabled) fail(403, '此工作流发布账号已停用');
        if (!user) {
          if (draft.length >= 1000) fail(409, '账号数量达到空间上限');
          // A reserved identity cannot be preclaimed through ordinary registration.
          if (draft.some(item => item.username === username)) fail(409, '发布身份冲突，请联系管理员');
          user = { id: randomBytes(16).toString('hex'), username, salt: randomBytes(16).toString('hex'),
            passwordHash: randomBytes(64).toString('hex'), disabled: false, createdAt: new Date().toISOString(), comfySubject: identity.subject };
          draft.push(user);
        }
        user.email = identity.email; user.displayName = identity.email;
        return user;
      });
      issueSession(request, response, user, identity.expiresAt); return true;
    }
    if (request.method === 'POST' && (route === 'register' || route === 'login')) {
      guard(request);
      const ip = request.socket.remoteAddress ?? 'unknown';
      limit(`auth:${ip}`, 60, 10 * 60 * 1000);
      const data = await input(request), { username, password } = credentials(data, route === 'register');
      if (route === 'register') {
        if (username.startsWith('comfy-')) fail(400, '此账号前缀保留给 ComfyUI 登录身份');
        if (!registrationOpen) fail(403, '管理员已关闭自助注册');
        limit(`register:${ip}`, 30, 60 * 60 * 1000);
        const displayName = label(data.displayName, 60, username);
        if (!displayName) fail(400, '请填写显示名称');
        const salt = randomBytes(16).toString('hex'), derived = await passwordHash(password, salt);
        const user = await changeUsers(draft => {
          if (draft.length >= 1000) fail(409, '账号数量达到空间上限');
          if (draft.some(item => item.username === username)) fail(409, '账号已存在，请登录或使用其他账号');
          const user = { id: randomBytes(16).toString('hex'), username, displayName, salt, passwordHash: derived, disabled: false, createdAt: new Date().toISOString() };
          draft.push(user); return user;
        });
        logger.info(JSON.stringify({ event: 'workflow-register', user: user.id, username }));
        issueSession(request, response, user); return true;
      }
      const user = users.find(item => item.username === username);
      const actual = await passwordHash(password, user?.salt ?? '0'.repeat(32));
      if (!user || user.disabled || !timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(user.passwordHash, 'hex'))) fail(401, '账号或密码错误');
      issueSession(request, response, user); return true;
    }
    if (request.method === 'POST' && route === 'logout') {
      guard(request); sessions.delete(hash(sessionToken(request)));
      json(response, 200, { ok: true }, { 'set-cookie': cookie(request, '', 0) }); return true;
    }
    if (request.method === 'GET' && route === 'me') {
      json(response, 200, { ok: true, user: profile(member(request)) }); return true;
    }
    if (request.method === 'GET' && route === 'admin/users') {
      authorized(request); json(response, 200, { ok: true, users: users.map(profile) }); return true;
    }
    if (request.method === 'PATCH' && parts.length === 6 && parts[3] === 'admin' && parts[4] === 'users') {
      guard(request); authorized(request);
      const data = await input(request);
      if (typeof data.disabled !== 'boolean') fail(400, 'disabled 必须是布尔值');
      const user = await changeUsers(draft => {
        const user = draft.find(item => item.username === parts[5]);
        if (!user) fail(404, '账号不存在'); user.disabled = data.disabled; return user;
      });
      for (const [key, session] of sessions) if (session.user === user.id) sessions.delete(key);
      logger.info(JSON.stringify({ event: 'workflow-user-status', username: user.username, disabled: user.disabled }));
      json(response, 200, { ok: true, user: profile(user) }); return true;
    }
    if (request.method === 'GET' && route === 'workflows') {
      const items = packages().map(view).filter(item => item.releases.length);
      json(response, 200, { ok: true, product: WORKFLOW_PRODUCT, generatedAt: getState().generatedAt,
        workflows: items.sort((a, b) => b.releases[0].publishedAt.localeCompare(a.releases[0].publishedAt)) }); return true;
    }
    if (request.method === 'GET' && parts.length === 7 && parts[3] === 'workflows' && parts[6] === 'json') {
      const release = packages().find(item => item.id === parts[4])?.releases.find(item => item.version === parts[5] && !item.withdrawn && item.channel === 'stable');
      const artifact = release?.artifacts.find(item => item.platform === 'any');
      if (!artifact) fail(404, '工作流版本不存在');
      const bytes = await readFile(path.join(blobs, artifact.sha256));
      if (hash(bytes) !== artifact.sha256) fail(503, '工作流文件校验失败');
      const workflow = readZip(bytes).find(item => item.name === 'workflow.json');
      if (!workflow) fail(503, '工作流包缺少 JSON');
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${parts[4]}-${release.version}.json"`, 'cache-control': 'no-store' });
      response.end(workflow.data); return true;
    }
    if (request.method === 'POST' && route === 'publish') {
      guard(request); const user = member(request);
      limit(`publish:${user.id}`, 30, 60 * 1000);
      if (activeUploads >= 2) fail(429, '当前正在处理其他上传，请稍后再试');
      activeUploads++;
      try {
        const name = label(url.searchParams.get('name'), 160);
        if (!name) fail(400, '请填写工作流名称');
        const notes = label(url.searchParams.get('notes'), 2000);
        const existingId = url.searchParams.get('id');
        const packageId = existingId || `wf-${randomBytes(12).toString('hex')}`;
        if (!identifier.test(packageId)) fail(400, '工作流 ID 无效');
        const base = url.searchParams.get('baseVersion') ?? '';
        if (base) semanticVersion(base, 'baseVersion');
        const bytes = await body(request, uploadLimit);
        let parsed;
        try { parsed = parseWorkflow(bytes, request.headers['content-type']?.split(';')[0].trim().toLowerCase()); }
        catch (error) { fail(400, error.message); }
        // Account revocation and base-version checks happen again inside the commit queue.
        const result = await mutate(async draft => {
          if (users.find(item => item.id === user.id)?.disabled !== false) fail(401, '账号已停用，请重新登录');
          let product = draft.products.find(item => item.id === WORKFLOW_PRODUCT);
          if (!product) { product = { id: WORKFLOW_PRODUCT, name: 'ComfyTV 工作流空间', packages: [] }; draft.products.push(product); }
          let item = product.packages.find(item => item.id === packageId);
          if (existingId && !item) fail(404, '工作流不存在，请刷新后重试');
          const current = item && latest(item);
          if ((current?.version ?? '') !== base) fail(409, '工作流已有新版本，请刷新、检查差异后重新选择文件发布');
          // Never reuse a version number, including withdrawn historical versions.
          const history = item?.releases.slice().sort((a, b) => compareVersions(b.version, a.version)) ?? [];
          const version = history.length ? history[0].version.replace(/\d+$/, value => String(BigInt(value) + 1n)) : '1.0.0';
          semanticVersion(version);
          const publishedAt = new Date().toISOString(), publisher = { id: user.id, username: user.username, displayName: user.displayName,
            ...(user.comfySubject ? { email: user.email, identityProvider: 'comfyui' } : {}) };
          const sealed = sealWorkflow(parsed, { id: packageId, version, name, publisher, publishedAt });
          if (sealed.length > maxUploadBytes) fail(413, '生成的工作流包超出服务器大小限制');
          const sha256 = hash(sealed), fileName = `${packageId}-${version}-any.zip`;
          const scratch = path.join(root, 'uploads', `${randomBytes(16).toString('hex')}.workflow.part`);
          try {
            await writeFile(scratch, sealed, { flag: 'wx', mode: 0o600, flush: true });
            try { await link(scratch, path.join(blobs, sha256)); }
            catch (error) { if (error.code !== 'EEXIST') throw error; }
          } finally { await rm(scratch, { force: true }); }
          // Keep the v1 catalog's existing asset kind so old registry backups remain readable.
          if (!item) { item = { id: packageId, name, kind: 'asset', releases: [] }; product.packages.push(item); }
          if (item.kind !== 'asset') fail(409, '此 ID 不属于工作流空间');
          item.name = name;
          item.releases.push({ version, channel: 'stable', notes, publishedAt,
            workflow: { publisher, nodeCount: parsed.nodeCount, assetCount: parsed.assetCount },
            artifacts: [{ platform: 'any', fileName, sha256, size: sealed.length }] });
          return { id: packageId, version, sha256, size: sealed.length, publisher };
        });
        logger.info(JSON.stringify({ event: 'workflow-publish', ...result }));
        json(response, 201, { ok: true, product: WORKFLOW_PRODUCT, ...result }); return true;
      } finally { activeUploads--; }
    }
    fail(404, '工作流空间接口不存在');
  };
}
