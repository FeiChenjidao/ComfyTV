import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomBytes, createHash, generateKeyPairSync, sign } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRegistry, compareVersions } from '../server.mjs';
import { WORKFLOW_PRODUCT } from '../workflow-space.mjs';
import { parseWorkflow, readZip, writeZip } from '../workflow-bundle.mjs';
import { createComfyIdentityVerifier } from '../comfy-identity.mjs';

const workspace = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const tempRoot = path.join(workspace, '.tmp_registry_space_tests');
const doc = { last_node_id: 1, last_link_id: 0, nodes: [{ id: 1, type: 'LoadImage', widgets_values: ['team.png'] }], links: [], version: 0.4 };
const upload = JSON.stringify(doc);
const secret = 'correct-test-password-123';
const marker = { 'X-Workflow-Space': '1' };
const jsonHeaders = { ...marker, 'Content-Type': 'application/json' };

async function fixture(t, options = {}) {
  await mkdir(tempRoot, { recursive: true });
  const root = await mkdtemp(path.join(tempRoot, 'registry-'));
  const token = randomBytes(32).toString('base64url');
  const events = [], settings = { dataDirectory: root, adminToken: token, maxUploadBytes: 256 * 1024,
    logger: { info(value) { events.push(value); }, error(error) { events.push(String(error)); } }, ...options };
  let registry = await createRegistry(settings);
  await new Promise(resolve => registry.server.listen(0, '127.0.0.1', resolve));
  let base = `http://127.0.0.1:${registry.server.address().port}`;
  t.after(async () => {
    await registry.close();
    assert.ok(path.resolve(root).startsWith(tempRoot + path.sep));
    await rm(root, { recursive: true, force: true });
  });
  const f = { root, token, events, get base() { return base; }, fetch(route, options) { return fetch(base + route, options); },
    async restart(extra = {}) {
      await registry.close(); registry = await createRegistry({ ...settings, ...extra });
      await new Promise(resolve => registry.server.listen(0, '127.0.0.1', resolve));
      base = `http://127.0.0.1:${registry.server.address().port}`;
    },
    async register(username = 'alice') {
      const response = await f.fetch('/api/v1/workflow-space/register', { method: 'POST', headers: jsonHeaders,
        body: JSON.stringify({ username, displayName: `${username} 同事`, password: secret }) });
      assert.equal(response.status, 200, await response.clone().text());
      return { ...(await response.json()), cookie: response.headers.get('set-cookie').split(';')[0], headers: response.headers };
    },
    publish(account, query = {}, content = upload, contentType = 'application/json') {
      return f.fetch('/api/v1/workflow-space/publish?' + new URLSearchParams({ name: '产品白底图', notes: '团队模板\n第一版', ...query }),
        { method: 'POST', headers: { ...marker, Authorization: `Bearer ${account.token}`, 'Content-Type': contentType }, body: content });
    } };
  return f;
}

test('space, static page, and legacy update APIs coexist', async t => {
  const f = await fixture(t);
  const health = await (await f.fetch('/healthz')).json();
  assert.equal(health.serverVersion, '1.3.2'); assert.ok(health.capabilities.includes('workflow-space'));
  const page = await f.fetch('/workflows'); assert.equal(page.status, 200); assert.match(await page.text(), /工作流空间/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal((await f.fetch('/workflow-space.js')).status, 200);
  assert.equal((await f.fetch('/workflow-space.css')).status, 200);
  assert.equal((await f.fetch('/api/v1/workflow-space/workflows')).status, 200);
  const original = await f.fetch('/api/v1/publish?product=comfyui&package=comfytv&version=1.16.2&platform=any&filename=plugin.zip', {
    method: 'POST', headers: { Authorization: `Bearer ${f.token}` }, body: writeZip([{ name: 'plugin.txt', data: Buffer.from('plugin') }]) });
  assert.equal(original.status, 201);
  const check = await (await f.fetch('/api/v1/update-check?product=comfyui&package=comfytv&currentVersion=1.16.1')).json();
  assert.equal(check.latestVersion, '1.16.2'); assert.equal(check.updateAvailable, true);
  const withdrawn = await f.fetch('/api/v1/withdraw', { method: 'POST', headers: { Authorization: `Bearer ${f.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ product: 'comfyui', package: 'comfytv', version: '1.16.2' }) });
  assert.equal(withdrawn.status, 200);
});

test('accounts store salted password hashes; sessions are HttpOnly and revocable', async t => {
  const f = await fixture(t), alice = await f.register();
  const stored = await readFile(path.join(f.root, 'workflow-users.json'), 'utf8');
  assert.ok(!stored.includes(secret) && !stored.includes(alice.token));
  assert.match(stored, /passwordHash/); assert.ok(!JSON.stringify(alice.user).includes('password'));
  assert.match(alice.headers.get('set-cookie'), /HttpOnly/); assert.match(alice.headers.get('set-cookie'), /SameSite=Strict/);
  const me = await f.fetch('/api/v1/workflow-space/me', { headers: { Cookie: alice.cookie } });
  assert.equal(me.status, 200); assert.equal((await me.json()).user.username, 'alice');
  const logout = await f.fetch('/api/v1/workflow-space/logout', { method: 'POST', headers: { ...marker, Cookie: alice.cookie } });
  assert.equal(logout.status, 200);
  assert.equal((await f.fetch('/api/v1/workflow-space/me', { headers: { Authorization: `Bearer ${alice.token}` } })).status, 401);
});

test('registration, login, and publishing enforce authentication and same-origin writes', async t => {
  const f = await fixture(t);
  assert.equal((await f.publish({ token: 'x'.repeat(43) })).status, 401);
  const input = JSON.stringify({ username: 'bob', password: secret });
  assert.equal((await f.fetch('/api/v1/workflow-space/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: input })).status, 403);
  assert.equal((await f.fetch('/api/v1/workflow-space/register', { method: 'POST', headers: { ...jsonHeaders, Origin: 'http://evil.invalid' }, body: input })).status, 403);
  assert.equal((await f.fetch('/api/v1/workflow-space/register', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ username: 'bob', password: 'short' }) })).status, 400);
  await f.register('bob');
  assert.equal((await f.fetch('/api/v1/workflow-space/register', { method: 'POST', headers: jsonHeaders, body: input })).status, 409);
  assert.equal((await f.fetch('/api/v1/workflow-space/login', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ username: 'bob', password: 'incorrect-password' }) })).status, 401);
  assert.equal((await f.fetch('/api/v1/workflow-space/login', { method: 'POST', headers: jsonHeaders, body: input })).status, 200);
});

test('personal accounts cannot publish plugins, alter notes, withdraw or delete releases', async t => {
  const f = await fixture(t), alice = await f.register();
  const headers = { ...jsonHeaders, Authorization: `Bearer ${alice.token}` };
  const publish = await f.fetch('/api/v1/publish?product=comfyui&package=comfytv&version=99.0.0&filename=test.zip', { method: 'POST', headers, body: 'PK\x03\x04' });
  assert.equal(publish.status, 401);
  for (const route of ['withdraw', 'delete-release', 'release-notes']) {
    const response = await f.fetch(`/api/v1/${route}`, { method: 'POST', headers, body: JSON.stringify({ product: 'comfyui', package: 'comfytv', version: '1.16.2', notes: 'hijack' }) });
    assert.equal(response.status, 401);
  }
  assert.equal((await f.fetch('/api/v1/workflow-space/admin/users', { headers })).status, 401);
  const bypass = await f.fetch(`/api/v1/publish?product=${WORKFLOW_PRODUCT}&package=bypass&version=1.0.0&filename=test.zip`, { method: 'POST', headers: { Authorization: `Bearer ${f.token}` }, body: 'PK\x03\x04' });
  assert.equal(bypass.status, 403);
});

test('GUI publishing generates immutable ZIPs, trusted attribution, JSON downloads and v1 update metadata', async t => {
  const f = await fixture(t), alice = await f.register();
  const response = await f.publish(alice, {}, JSON.stringify({ ...doc, publisher: { username: 'admin' } }));
  assert.equal(response.status, 201, await response.clone().text());
  const published = await response.json(); assert.equal(published.version, '1.0.0'); assert.equal(published.publisher.username, 'alice');
  const catalog = await (await f.fetch('/api/v1/workflow-space/workflows')).json();
  const item = catalog.workflows[0], release = item.releases[0];
  assert.equal(release.publisher.username, 'alice'); assert.equal(release.nodeCount, 1);
  const archiveResponse = await f.fetch(release.artifact.url), archive = Buffer.from(await archiveResponse.arrayBuffer());
  assert.equal(createHash('sha256').update(archive).digest('hex'), published.sha256);
  const entries = readZip(archive);
  assert.equal(JSON.parse(entries.find(item => item.name === 'workflow-space.json').data).publisher.username, 'alice');
  const jsonResponse = await f.fetch(release.jsonUrl); assert.equal(jsonResponse.status, 200); assert.deepEqual((await jsonResponse.json()).nodes, doc.nodes);
  const update = await (await f.fetch(`/api/v1/update-check?product=${WORKFLOW_PRODUCT}&package=${item.id}&currentVersion=0.0.0&platform=any`)).json();
  assert.equal(update.latestVersion, '1.0.0'); assert.equal(update.updateAvailable, true);
  assert.ok(!f.events.join('').includes(secret)); assert.ok(!f.events.join('').includes(alice.token));
});

test('all members can append versions, but stale concurrent updates cannot overwrite history', async t => {
  const f = await fixture(t), alice = await f.register(), bob = await f.register('bob');
  const initial = await (await f.publish(alice)).json();
  const responses = await Promise.all([f.publish(alice, { id: initial.id, baseVersion: '1.0.0', notes: 'Alice revision' }), f.publish(bob, { id: initial.id, baseVersion: '1.0.0', notes: 'Bob revision' })]);
  assert.deepEqual(responses.map(item => item.status).sort(), [201, 409]);
  assert.equal((await f.publish(bob, { id: initial.id, baseVersion: '1.0.1' })).status, 201);
  const catalog = await (await f.fetch('/api/v1/workflow-space/workflows')).json();
  assert.deepEqual(catalog.workflows[0].releases.map(item => item.version), ['1.0.2', '1.0.1', '1.0.0']);
  assert.equal(catalog.workflows[0].releases[0].publisher.username, 'bob');
  assert.equal((await f.fetch(catalog.workflows[0].releases[2].artifact.url)).status, 200);
});

test('disabled accounts lose active sessions and cannot publish or log in', async t => {
  const f = await fixture(t), alice = await f.register();
  const listing = await f.fetch('/api/v1/workflow-space/admin/users', { headers: { Authorization: `Bearer ${f.token}` } });
  assert.equal(listing.status, 200); assert.ok(!JSON.stringify(await listing.json()).includes('passwordHash'));
  const disable = await f.fetch('/api/v1/workflow-space/admin/users/alice', { method: 'PATCH', headers: { ...jsonHeaders, Authorization: `Bearer ${f.token}` }, body: JSON.stringify({ disabled: true }) });
  assert.equal(disable.status, 200);
  assert.equal((await f.publish(alice)).status, 401);
  assert.equal((await f.fetch('/api/v1/workflow-space/login', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ username: 'alice', password: secret }) })).status, 401);
});

test('accounts and catalog survive restart; sessions do not', async t => {
  const f = await fixture(t), alice = await f.register(); await f.publish(alice);
  await f.restart();
  assert.equal((await f.fetch('/api/v1/workflow-space/me', { headers: { Cookie: alice.cookie } })).status, 401);
  const login = await f.fetch('/api/v1/workflow-space/login', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ username: 'alice', password: secret }) });
  assert.equal(login.status, 200);
  assert.equal((await (await f.fetch('/api/v1/workflow-space/workflows')).json()).workflows.length, 1);
  await f.restart({ workflowSpace: { registrationOpen: false } });
  assert.equal((await f.fetch('/api/v1/workflow-space/register', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ username: 'charlie', password: secret }) })).status, 403);
  await f.restart({ workflowSpace: { enabled: false } });
  assert.equal((await f.fetch('/api/v1/workflow-space/config')).status, 404);
  assert.ok(!(await (await f.fetch('/healthz')).json()).capabilities.includes('workflow-space'));
});

test('invalid workflows, scripts and excessive uploads do not create catalog entries', async t => {
  const f = await fixture(t), alice = await f.register();
  for (const data of ['invalid', JSON.stringify({ '1': { class_type: 'LoadImage', inputs: {} } }), JSON.stringify({ nodes: [{ id: 1 }] })]) assert.equal((await f.publish(alice, {}, data)).status, 400);
  const script = writeZip([{ name: 'workflow.json', data: Buffer.from(upload) }, { name: 'assets/evil.js', data: Buffer.from('alert(1)') }]);
  assert.equal((await f.publish(alice, {}, script, 'application/zip')).status, 400);
  assert.equal((await f.publish(alice, {}, Buffer.alloc(260 * 1024, 32))).status, 413);
  assert.equal((await (await f.fetch('/api/v1/workflow-space/workflows')).json()).workflows.length, 0);
});

test('ZIP media remains intact and unsafe paths, duplicate names and symlinks are rejected', () => {
  const data = Buffer.from('passive test image');
  const zip = writeZip([{ name: '团队模板.json', data: Buffer.from(upload) }, { name: '_assets/团队/input/图.png', data }]);
  const parsed = parseWorkflow(zip, 'application/zip');
  assert.equal(parsed.assetCount, 1); assert.ok(parsed.entries[1].data.equals(data));
  const duplicate = writeZip([{ name: 'workflow.json', data: Buffer.from(upload) }, { name: 'WORKFLOW.JSON', data: Buffer.from(upload) }]);
  assert.throws(() => readZip(duplicate), /重复/);
  const traversal = writeZip([{ name: 'assets/x.png', data }]);
  for (let index = traversal.indexOf('assets/x.png'); index >= 0; index = traversal.indexOf('assets/x.png')) Buffer.from('../bad/x.png').copy(traversal, index);
  assert.throws(() => readZip(traversal), /不安全/);
  const symlink = writeZip([{ name: 'workflow.json', data: Buffer.from(upload) }]);
  symlink.writeUInt32LE((0o120777 << 16) >>> 0, symlink.indexOf(Buffer.from('504b0102', 'hex')) + 38);
  assert.throws(() => readZip(symlink), /链接/);
  const encrypted = writeZip([{ name: 'workflow.json', data: Buffer.from(upload) }]); encrypted.writeUInt16LE(1, 6); encrypted.writeUInt16LE(1, encrypted.indexOf(Buffer.from('504b0102', 'hex')) + 8);
  assert.throws(() => readZip(encrypted), /加密/);
  const corrupt = writeZip([{ name: 'assets/x.png', data }]); corrupt[corrupt.indexOf(data)] ^= 1;
  assert.throws(() => readZip(corrupt), /校验/);
});

test('legacy semantic versions keep numeric and prerelease ordering', () => {
  assert.ok(compareVersions('1.10.0', '1.9.0') > 0); assert.ok(compareVersions('2.0.0', '2.0.0-beta.10') > 0);
});

const signingKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = signingKeys.publicKey.export({ type: 'spki', format: 'pem' });
const certificates = async () => new Response(JSON.stringify({ 'test-key': publicPem }), { headers: { 'cache-control': 'max-age=300' } });
function comfyToken(changes = {}, headerChanges = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'test-key', ...headerChanges })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iss: 'https://securetoken.google.com/dreamboothy', aud: 'dreamboothy',
    sub: 'alice-comfy-id', iat: now, exp: now + 3600, auth_time: now, email: 'alice@example.com', email_verified: true, ...changes })).toString('base64url');
  return `${header}.${payload}.${sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), signingKeys.privateKey).toString('base64url')}`;
}

test('ComfyUI identity requires an authentic, current, correctly scoped verified email', async () => {
  const verify = createComfyIdentityVerifier({ fetchCertificates: certificates, fetchAccount: async () => new Response('', { status: 401 }) });
  assert.equal((await verify(comfyToken())).email, 'alice@example.com');
  for (const token of [comfyToken({ exp: 1 }), comfyToken({ aud: 'another-project' }), comfyToken({ email_verified: false }),
    comfyToken({ iss: 'https://evil.invalid' }), comfyToken({}, { alg: 'none' }), comfyToken({}, { kid: 'unknown' }),
    comfyToken().replace(/\.([^.])([^.]+)$/, (_, first, rest) => `.${first === 'A' ? 'B' : 'A'}${rest}`)]) {
    await assert.rejects(() => verify(token));
  }
});

test('ComfyUI email publishing needs no password and preserves identity across restarts', async t => {
  const f = await fixture(t, { workflowSpace: { registrationOpen: false, fetchComfyCertificates: certificates } });
  const login = async (body = { idToken: comfyToken(), email: 'forged@example.com' }) => f.fetch('/api/v1/workflow-space/comfy-login', {
    method: 'POST', headers: jsonHeaders, body: JSON.stringify(body) });
  assert.equal((await login({ email: 'alice@example.com' })).status, 401);
  const response = await login(); assert.equal(response.status, 200, await response.clone().text());
  const alice = await response.json();
  assert.equal(alice.user.email, 'alice@example.com'); assert.equal(alice.user.identityProvider, 'comfyui');
  const published = await f.publish(alice); assert.equal(published.status, 201);
  assert.equal((await published.json()).publisher.email, 'alice@example.com');
  assert.equal((await f.fetch('/api/v1/publish?product=comfyui&package=comfytv&version=99.0.0&filename=test.zip', {
    method: 'POST', headers: { ...marker, Authorization: `Bearer ${alice.token}` }, body: 'PK\x03\x04' })).status, 401);
  const stored = await readFile(path.join(f.root, 'workflow-users.json'), 'utf8');
  assert.ok(!stored.includes(comfyToken()) && !stored.includes(alice.token));
  await f.restart();
  const again = await (await login()).json(); assert.equal(again.user.id, alice.user.id);
  const disabled = await f.fetch(`/api/v1/workflow-space/admin/users/${alice.user.username}`, { method: 'PATCH',
    headers: { ...jsonHeaders, Authorization: `Bearer ${f.token}` }, body: JSON.stringify({ disabled: true }) });
  assert.equal(disabled.status, 200); assert.equal((await login()).status, 403);
});

test('desktop sessions use the official account response and reject unverified upstream failures', async t => {
  const token = comfyToken({ iss: 'comfy', email: 'forged@example.com', sub: 'workspace-id' });
  const fetchAccount = async (url, options) => {
    assert.equal(url, 'https://api.comfy.org/customers/me');
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    assert.equal(options.redirect, 'error');
    return new Response(JSON.stringify({ id: 'alice-comfy-id', email: 'alice@example.com', is_admin: true }));
  };
  const verify = createComfyIdentityVerifier({ fetchAccount });
  const desktop = await verify(token);
  const firebase = await createComfyIdentityVerifier({ fetchCertificates: certificates })(comfyToken());
  assert.equal(desktop.subject, firebase.subject);
  assert.equal(desktop.email, 'alice@example.com');
  const f = await fixture(t, { workflowSpace: { fetchComfyAccount: fetchAccount } });
  const response = await f.fetch('/api/v1/workflow-space/comfy-login', { method: 'POST', headers: jsonHeaders,
    body: JSON.stringify({ idToken: token, email: 'forged@example.com' }) });
  assert.equal(response.status, 200);
  const account = await response.json();
  assert.equal(account.user.email, 'alice@example.com');
  assert.equal((await f.publish(account)).status, 201);
  for (const response of [new Response('', { status: 401 }), new Response('', { status: 503 }), new Response('{}')]) {
    const deny = createComfyIdentityVerifier({ fetchAccount: async () => response });
    await assert.rejects(() => deny(token));
  }
});
