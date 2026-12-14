import http from 'node:http';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile, rename, rm, stat, realpath, link } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createWorkflowSpace, WORKFLOW_PRODUCT } from './workflow-space.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const serverVersion = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8')).version;
const identifier = /^[a-z0-9][a-z0-9._-]{0,94}[a-z0-9]$|^[a-z0-9]$/;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const kinds = new Set(['plugin', 'application', 'tool', 'asset']);

export function compareVersions(a, b) {
  const left = a.match(versionPattern); const right = b.match(versionPattern);
  if (!left || !right) throw new Error('Invalid semantic version');
  for (let index = 1; index <= 3; index++) {
    if (BigInt(left[index]) !== BigInt(right[index])) return BigInt(left[index]) > BigInt(right[index]) ? 1 : -1;
  }
  if (!left[4] || !right[4]) return left[4] === right[4] ? 0 : left[4] ? -1 : 1;
  const lp = left[4].split('.'); const rp = right[4].split('.');
  for (let index = 0; index < Math.max(lp.length, rp.length); index++) {
    if (lp[index] === rp[index]) continue;
    if (lp[index] === undefined || rp[index] === undefined) return lp[index] === undefined ? -1 : 1;
    const ln = /^\d+$/.test(lp[index]); const rn = /^\d+$/.test(rp[index]);
    if (ln && rn) return BigInt(lp[index]) > BigInt(rp[index]) ? 1 : -1;
    if (ln !== rn) return ln ? -1 : 1;
    return lp[index] > rp[index] ? 1 : -1;
  }
  return 0;
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function id(value, name) {
  if (typeof value !== 'string' || !identifier.test(value)) throw new HttpError(400, `Invalid ${name}`);
  return value;
}
function semanticVersion(value, name = 'version') {
  const match = typeof value === 'string' && value.match(versionPattern);
  if (!match || match[4]?.split('.').some(part => /^0\d+$/.test(part))) {
    throw new HttpError(400, `Invalid ${name}; expected a semantic version such as 1.2.3`);
  }
  return value;
}
function pageNumber(value, fallback, maximum, name) {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > maximum) throw new HttpError(400, `Invalid ${name}`);
  return Number(value);
}
function releaseArtifact(release, platform) {
  return release.artifacts.find(artifact => artifact.platform === platform) ?? release.artifacts.find(artifact => artifact.platform === 'any');
}
function releaseHistory(item, { channel, platform, since, until, includeWithdrawn = false }) {
  return item.releases.filter(release => release.channel === channel && (includeWithdrawn || !release.withdrawn)
    && (channel !== 'stable' || !versionPattern.exec(release.version)?.[4])
    && (!platform || releaseArtifact(release, platform))
    && (!since || compareVersions(release.version, since) > 0)
    && (!until || compareVersions(release.version, until) <= 0))
    .sort((left, right) => compareVersions(right.version, left.version));
}
function changelogPage(releases, offset = 0, limit = 50) {
  const entries = releases.slice(offset, offset + limit).map(release => ({ version: release.version, channel: release.channel,
    notes: release.notes, publishedAt: release.publishedAt, ...(release.withdrawn ? { withdrawn: true } : {}) }));
  const hasMore = offset + entries.length < releases.length;
  return { releases: entries, total: releases.length, offset, limit, hasMore, nextOffset: hasMore ? offset + entries.length : null };
}
function text(value, fallback, limit = 2000) {
  const result = value ?? fallback;
  if (typeof result !== 'string' || result.length > limit || /[\0]/.test(result)) throw new HttpError(400, 'Invalid text');
  return result;
}
function json(response, status, value, headers = {}) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  response.end(JSON.stringify(value));
}
async function atomicJson(filename, value) {
  const scratch = `${filename}.${randomUUID()}.tmp`;
  try {
    await writeFile(scratch, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flush: true });
    await rename(scratch, filename);
  } finally { await rm(scratch, { force: true }); }
}
async function jsonBody(request) {
  const chunks = []; let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 32 * 1024) throw new HttpError(413, 'Request too large');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'Invalid JSON'); }
}

/** A standalone v1 HTTP package registry. No dependency on J Space or Electron. */
export async function createRegistry({ dataDirectory, adminToken, maxUploadBytes = 512 * 1024 * 1024, publicUrl, workflowSpace = {}, logger = console } = {}) {
  if (!dataDirectory || !adminToken || adminToken.length < 24) throw new Error('Data directory and a strong admin token are required');
  if (!Number.isSafeInteger(maxUploadBytes) || maxUploadBytes < 1) throw new Error('Invalid upload limit');
  await mkdir(dataDirectory, { recursive: true });
  const root = await realpath(dataDirectory);
  const blobs = path.join(root, 'blobs'); const temporary = path.join(root, 'uploads');
  for (const child of [blobs, temporary]) {
    await mkdir(child, { recursive: true });
    if (await realpath(child) !== child) throw new Error('Registry storage cannot use redirected subdirectories');
  }
  const filename = path.join(root, 'catalog.json');
  const lockPath = path.join(root, 'server.lock');
  const lockValue = { pid: process.pid, host: os.hostname(), id: randomUUID() };
  try { await writeFile(lockPath, JSON.stringify(lockValue), { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let previous;
    try { previous = JSON.parse(await readFile(lockPath, 'utf8')); } catch (cause) { throw new Error('Storage lock is invalid; confirm the server is stopped before removing server.lock', { cause }); }
    if (previous.host !== os.hostname() || !Number.isInteger(previous.pid) || previous.pid <= 0) throw new Error('Storage is locked by another server', { cause: error });
    try { process.kill(previous.pid, 0); throw new Error('Another registry instance is using this data directory', { cause: error }); }
    catch (probe) { if (probe.code !== 'ESRCH') throw probe; }
    await rm(lockPath);
    await writeFile(lockPath, JSON.stringify(lockValue), { flag: 'wx', mode: 0o600 });
  }
  let unlocking;
  const unlock = () => unlocking ??= (async () => {
    try {
      const lock = JSON.parse(await readFile(lockPath, 'utf8'));
      if (lock.id === lockValue.id) await rm(lockPath);
    } catch { /* A missing lock does not change catalog durability. */ }
  })();
  let state;
  try {
    state = JSON.parse(await readFile(filename, 'utf8'));
    if (state.schemaVersion !== 1 || !Array.isArray(state.products)) throw new Error('Invalid catalog');
    for (const product of state.products) {
      id(product.id, 'product');
      if (!Array.isArray(product.packages)) throw new Error('Invalid packages');
      for (const item of product.packages) {
        id(item.id, 'package');
        if (!kinds.has(item.kind) || !Array.isArray(item.releases)) throw new Error('Invalid package');
        for (const release of item.releases) {
          if (!versionPattern.test(release.version) || !Array.isArray(release.artifacts)) throw new Error('Invalid release');
          id(release.channel, 'channel');
          for (const artifact of release.artifacts) {
            if (!/^[a-f0-9]{64}$/.test(artifact.sha256) || !Number.isSafeInteger(artifact.size) || artifact.size < 4
              || !/^[a-zA-Z0-9._-]+\.zip$/.test(artifact.fileName)) throw new Error('Invalid artifact');
            id(artifact.platform, 'platform');
          }
        }
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') { await unlock(); throw new Error('Catalog cannot be read; restore a verified backup before starting', { cause: error }); }
    state = { schemaVersion: 1, generatedAt: new Date().toISOString(), products: [] };
    await atomicJson(filename, state);
  }
  let mutation = Promise.resolve();
  const mutate = operation => {
    const next = mutation.then(async () => {
      const draft = structuredClone(state);
      const result = await operation(draft);
      draft.generatedAt = new Date().toISOString();
      // A prior committed catalog is kept before publishing the next snapshot.
      await atomicJson(`${filename}.backup`, state);
      await atomicJson(filename, draft);
      state = draft;
      return result;
    });
    mutation = next.catch(() => {});
    return next;
  };
  const authorized = request => {
    const supplied = request.headers.authorization?.replace(/^Bearer /, '') ?? '';
    const actual = createHash('sha256').update(supplied).digest();
    const expected = createHash('sha256').update(adminToken).digest();
    if (!timingSafeEqual(actual, expected)) throw new HttpError(401, 'A valid publisher token is required');
    // No CORS permissions: publishing UI is served by this same origin.
    if (request.headers.origin && new URL(request.headers.origin).host !== request.headers.host) throw new HttpError(403, 'Cross-origin publishing is not allowed');
  };
  const publicArtifact = artifact => ({ ...artifact, url: `/api/v1/artifacts/${artifact.sha256}/${encodeURIComponent(artifact.fileName)}` });
  const publicPackage = (product, item) => ({ ...item,
    releases: item.releases.map(release => ({ ...release, artifacts: release.artifacts.map(publicArtifact) })), product,
  });
  const findPackage = (productId, packageId) => {
    const product = state.products.find(item => item.id === id(productId, 'product'));
    if (!product) throw new HttpError(404, 'Product not found');
    const item = product.packages.find(item => item.id === id(packageId, 'package'));
    if (!item) throw new HttpError(404, 'Package not found');
    return item;
  };
  const deleteRelease = async input => {
    const productId = id(input?.product, 'product'); const packageId = id(input?.package, 'package');
    const version = semanticVersion(input?.version); const channel = id(input?.channel ?? 'stable', 'channel');
    return mutate(async draft => {
      const product = draft.products.find(item => item.id === productId);
      const item = product?.packages.find(item => item.id === packageId);
      const release = item?.releases.find(item => item.version === version && item.channel === channel);
      if (!release) throw new HttpError(404, 'Release not found');
      if (!release.withdrawn) throw new HttpError(409, 'Withdraw this release before deleting its record');
      // Keep an auditable backup and immutable blobs; other releases may share
      // the same artifact, and clients may still be downloading an old URL.
      const archiveDirectory = path.join(root, 'removed-releases');
      await mkdir(archiveDirectory, { recursive: true });
      if (await realpath(archiveDirectory) !== archiveDirectory) throw new Error('Release archive cannot use a redirected directory');
      const archive = `${randomUUID()}.json`;
      await atomicJson(path.join(archiveDirectory, archive), { schemaVersion: 1, deletedAt: new Date().toISOString(),
        product: { id: product.id, name: product.name }, package: { id: item.id, name: item.name, kind: item.kind }, release });
      item.releases = item.releases.filter(candidate => candidate !== release);
      if (!item.releases.length) product.packages = product.packages.filter(candidate => candidate !== item);
      if (!product.packages.length) draft.products = draft.products.filter(candidate => candidate !== product);
      logger.info(JSON.stringify({ event: 'delete-release', product: productId, package: packageId, version, channel, archive }));
      return { ok: true, archive, artifactsRetained: true };
    });
  };
  let handleWorkflowSpace;
  try {
    handleWorkflowSpace = await createWorkflowSpace({ root, blobs, getState: () => state, mutate, atomicJson, json, authorized,
      HttpError, compareVersions, semanticVersion, identifier, maxUploadBytes, options: workflowSpace, logger });
  } catch (error) { await unlock(); throw error; }
  const server = http.createServer({ maxHeaderSize: 64 * 1024 }, async (request, response) => {
    const started = Date.now();
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('referrer-policy', 'no-referrer');
    response.setHeader('x-frame-options', 'DENY');
    response.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    try {
      const url = new URL(request.url, 'http://registry.local');
      const parts = url.pathname.split('/').filter(Boolean).map(part => decodeURIComponent(part));
      if (request.method === 'GET' && ['/','/app.js','/style.css','/workflows','/workflows/','/workflow-space.js','/workflow-space.css'].includes(url.pathname)) {
        const asset = url.pathname === '/' ? 'index.html' : ['/workflows','/workflows/'].includes(url.pathname) ? 'workflow-space.html' : url.pathname.slice(1);
        response.writeHead(200, { 'content-type': asset.endsWith('.html') ? 'text/html; charset=utf-8' : asset.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8', 'cache-control': 'no-cache' });
        response.end(await readFile(path.join(directory, 'public', asset)));
        return;
      }
      if (request.method === 'GET' && url.pathname === '/healthz') return json(response, 200, { ok: true, apiVersion: 1, serverVersion,
        capabilities: ['catalog', 'update-check', 'changelog', 'release-notes', 'delete-release', ...(workflowSpace.enabled === false ? [] : ['workflow-space'])] });
      if (await handleWorkflowSpace(request, response, url, parts)) return;
      if (parts[0] !== 'api' || parts[1] !== 'v1') throw new HttpError(404, 'Not found');
      if (request.method === 'GET' && parts.length === 3 && parts[2] === 'products') {
        return json(response, 200, { schemaVersion: 1, generatedAt: state.generatedAt,
          products: state.products.map(product => ({ id: product.id, name: product.name, packageCount: product.packages.length })) });
      }
      if (request.method === 'GET' && parts.length === 3 && parts[2] === 'update-check') {
        const product = id(url.searchParams.get('product'), 'product');
        const packageId = id(url.searchParams.get('package'), 'package');
        const currentVersion = semanticVersion(url.searchParams.get('currentVersion'), 'currentVersion');
        const channel = id(url.searchParams.get('channel') ?? 'stable', 'channel');
        const platform = id(url.searchParams.get('platform') ?? 'any', 'platform');
        const item = findPackage(product, packageId);
        const releases = releaseHistory(item, { channel, platform });
        const latest = releases[0];
        const comparison = latest ? compareVersions(latest.version, currentVersion) : 0;
        const updateAvailable = comparison > 0;
        return json(response, 200, { schemaVersion: 1, generatedAt: state.generatedAt, product, package: packageId,
          name: item.name, kind: item.kind, currentVersion, channel, platform, updateAvailable,
          reason: !latest ? 'no-compatible-release' : comparison > 0 ? 'update-available' : comparison < 0 ? 'current-version-newer' : 'up-to-date',
          latestVersion: latest?.version ?? null,
          release: latest ? { version: latest.version, channel: latest.channel, notes: latest.notes, publishedAt: latest.publishedAt,
            artifact: publicArtifact(releaseArtifact(latest, platform)) } : null,
          changelog: changelogPage(updateAvailable ? releases.filter(release => compareVersions(release.version, currentVersion) > 0) : []),
        });
      }
      if (request.method === 'GET' && parts.length === 7 && parts[2] === 'products' && parts[4] === 'packages' && parts[6] === 'changelog') {
        const item = findPackage(parts[3], parts[5]);
        const channel = id(url.searchParams.get('channel') ?? 'stable', 'channel');
        const platform = url.searchParams.has('platform') ? id(url.searchParams.get('platform'), 'platform') : undefined;
        const since = url.searchParams.has('since') ? semanticVersion(url.searchParams.get('since'), 'since') : undefined;
        const until = url.searchParams.has('until') ? semanticVersion(url.searchParams.get('until'), 'until') : undefined;
        if (since && until && compareVersions(since, until) > 0) throw new HttpError(400, 'since must not be newer than until');
        const includeWithdrawn = url.searchParams.get('includeWithdrawn') ?? 'false';
        if (!['true', 'false'].includes(includeWithdrawn)) throw new HttpError(400, 'Invalid includeWithdrawn');
        const limit = pageNumber(url.searchParams.get('limit'), 50, 200, 'limit');
        if (limit < 1) throw new HttpError(400, 'limit must be positive');
        const offset = pageNumber(url.searchParams.get('offset'), 0, Number.MAX_SAFE_INTEGER, 'offset');
        return json(response, 200, { schemaVersion: 1, generatedAt: state.generatedAt, product: parts[3], package: item.id,
          name: item.name, channel, platform: platform ?? null, since: since ?? null, until: until ?? null,
          ...changelogPage(releaseHistory(item, { channel, platform, since, until, includeWithdrawn: includeWithdrawn === 'true' }), offset, limit) });
      }
      if (request.method === 'GET' && parts[2] === 'products' && parts[4] === 'packages' && (parts.length === 5 || parts.length === 6)) {
        const product = state.products.find(item => item.id === parts[3]);
        if (!product) throw new HttpError(404, 'Product not found');
        const packages = product.packages.filter(item => parts.length === 5 || item.id === parts[5]).map(item => publicPackage(product.id, item));
        if (parts.length === 6 && !packages.length) throw new HttpError(404, 'Package not found');
        return json(response, 200, { schemaVersion: 1, product: product.id, generatedAt: state.generatedAt, packages });
      }
      if ((request.method === 'GET' || request.method === 'HEAD') && parts[2] === 'artifacts' && parts.length === 5 && /^[a-f0-9]{64}$/.test(parts[3])) {
        const digest = parts[3];
        const artifact = state.products.flatMap(product => product.packages).flatMap(item => item.releases)
          .flatMap(release => release.artifacts).find(item => item.sha256 === digest && item.fileName === parts[4]);
        if (!artifact) throw new HttpError(404, 'Artifact not published');
        const file = path.join(blobs, digest);
        const info = await stat(file);
        if (info.size !== artifact.size) throw new HttpError(503, 'Stored artifact size mismatch');
        const etag = `"${digest}"`;
        if (request.headers['if-none-match'] === etag) { response.writeHead(304); response.end(); return; }
        let start = 0; let end = info.size - 1; let status = 200;
        if (request.headers.range) {
          const match = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range);
          if (!match) throw new HttpError(416, 'Only a single byte range is supported');
          start = Number(match[1]); end = match[2] ? Number(match[2]) : end;
          if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || end >= info.size) {
            response.setHeader('content-range', `bytes */${info.size}`); throw new HttpError(416, 'Invalid range');
          }
          status = 206;
        }
        response.writeHead(status, { 'content-type': 'application/octet-stream', 'content-length': end - start + 1,
          'content-disposition': `attachment; filename="${artifact.fileName.replaceAll('"', '')}"`,
          'accept-ranges': 'bytes', etag, 'cache-control': 'public, max-age=31536000, immutable',
          ...(status === 206 ? { 'content-range': `bytes ${start}-${end}/${info.size}` } : {}) });
        if (request.method === 'HEAD') response.end();
        else await pipeline(createReadStream(file, { start, end }), response);
        return;
      }
      if (request.method === 'POST' && parts[2] === 'publish' && parts.length === 3) {
        authorized(request);
        const productId = id(url.searchParams.get('product'), 'product');
        if (productId === WORKFLOW_PRODUCT) throw new HttpError(403, 'Publish workflows through the workflow space so validation and attribution cannot be bypassed');
        const packageId = id(url.searchParams.get('package'), 'package');
        const version = semanticVersion(url.searchParams.get('version'));
        const channel = id(url.searchParams.get('channel') ?? 'stable', 'channel');
        if (channel === 'stable' && version.includes('-')) throw new HttpError(400, 'A prerelease must use a non-stable channel');
        const platform = id(url.searchParams.get('platform') ?? 'any', 'platform');
        const kind = url.searchParams.get('kind') ?? 'plugin';
        if (!kinds.has(kind)) throw new HttpError(400, 'Invalid package kind');
        const fileName = text(url.searchParams.get('filename'), `${packageId}-${version}-${platform}.zip`, 200);
        if (!/^[a-zA-Z0-9._-]+$/.test(fileName) || !fileName.endsWith('.zip')) throw new HttpError(400, 'Expected a ZIP filename without path components');
        const name = text(url.searchParams.get('name'), packageId, 160);
        const notes = text(url.searchParams.get('notes'), '', 2000);
        const contentLength = Number(request.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > maxUploadBytes) throw new HttpError(413, 'Package exceeds upload limit');
        const scratch = path.join(temporary, `${randomUUID()}.part`);
        let size = 0; let prefix = Buffer.alloc(0);
        const hash = createHash('sha256');
        const meter = new Transform({ transform(chunk, _encoding, done) {
          size += chunk.length;
          if (size > maxUploadBytes) return done(new HttpError(413, 'Package exceeds upload limit'));
          if (prefix.length < 4) prefix = Buffer.concat([prefix, chunk]).subarray(0, 4);
          hash.update(chunk); done(null, chunk);
        } });
        try {
          await pipeline(request, meter, createWriteStream(scratch, { flags: 'wx', mode: 0o600, flush: true }));
          if (size < 4 || prefix.readUInt32LE(0) !== 0x04034b50) throw new HttpError(400, 'The upload is not a ZIP package');
          const sha256 = hash.digest('hex');
          // Place immutable bytes before exposing them in the catalog.
          const target = path.join(blobs, sha256);
          try { await link(scratch, target); }
          catch (error) { if (error.code !== 'EEXIST') throw error; }
          const result = await mutate(draft => {
            let product = draft.products.find(item => item.id === productId);
            if (!product) { product = { id: productId, name: productId, packages: [] }; draft.products.push(product); }
            let item = product.packages.find(candidate => candidate.id === packageId);
            if (!item) { item = { id: packageId, name, kind, releases: [] }; product.packages.push(item); }
            if (item.kind !== kind) throw new HttpError(409, 'Package kind cannot change');
            let release = item.releases.find(candidate => candidate.version === version && candidate.channel === channel);
            if (!release) { release = { version, channel, notes, publishedAt: new Date().toISOString(), artifacts: [] }; item.releases.push(release); }
            const existing = release.artifacts.find(artifact => artifact.platform === platform);
            if (existing) {
              if (existing.sha256 === sha256 && existing.fileName === fileName) return { sha256, size, alreadyPublished: true };
              throw new HttpError(409, 'This version/platform is immutable. Publish a new version.');
            }
            release.artifacts.push({ platform, fileName, sha256, size });
            return { sha256, size, alreadyPublished: false };
          });
          logger.info(JSON.stringify({ event: 'publish', product: productId, package: packageId, version, platform, sha256, size }));
          return json(response, 201, { ok: true, ...result });
        } finally { await rm(scratch, { force: true }); }
      }
      if (request.method === 'POST' && parts.length === 3 && parts[2] === 'release-notes') {
        authorized(request);
        const body = await jsonBody(request);
        const productId = id(body?.product, 'product'); const packageId = id(body?.package, 'package');
        const version = semanticVersion(body?.version); const channel = id(body?.channel ?? 'stable', 'channel');
        if (typeof body?.notes !== 'string') throw new HttpError(400, 'notes must be a string');
        const notes = text(body.notes, '', 2000);
        await mutate(draft => {
          const release = draft.products.find(item => item.id === productId)?.packages.find(item => item.id === packageId)?.releases
            .find(item => item.version === version && item.channel === channel);
          if (!release) throw new HttpError(404, 'Release not found');
          release.notes = notes;
        });
        logger.info(JSON.stringify({ event: 'release-notes', product: productId, package: packageId, version, channel }));
        return json(response, 200, { ok: true });
      }
      if (request.method === 'POST' && parts[2] === 'withdraw' && parts.length === 3) {
        authorized(request);
        const body = await jsonBody(request);
        const productId = id(body?.product, 'product'); const packageId = id(body?.package, 'package');
        const version = semanticVersion(body?.version);
        const channel = id(body?.channel ?? 'stable', 'channel');
        await mutate(draft => {
          const release = draft.products.find(item => item.id === productId)?.packages.find(item => item.id === packageId)?.releases
            .find(item => item.version === version && item.channel === channel);
          if (!release) throw new HttpError(404, 'Release not found');
          release.withdrawn = true;
        });
        return json(response, 200, { ok: true });
      }
      if (request.method === 'POST' && parts[2] === 'delete-release' && parts.length === 3) {
        authorized(request);
        return json(response, 200, await deleteRelease(await jsonBody(request)));
      }
      throw new HttpError(404, 'Not found');
    } catch (error) {
      if (response.headersSent || response.destroyed) { response.destroy(); return; }
      const status = error instanceof HttpError ? error.status : error instanceof URIError ? 400 : 500;
      if (status >= 500) logger.error(error);
      json(response, status, { ok: false, message: status < 500 ? error.message : 'Registry operation failed; check server logs' });
    } finally {
      // URLs may contain release notes; omit query strings and credentials.
      logger.info(JSON.stringify({ event: 'request', method: request.method, path: request.url?.split('?')[0], status: response.statusCode, durationMs: Date.now() - started }));
    }
  });
  server.requestTimeout = 10 * 60 * 1000;
  server.headersTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  server.maxRequestsPerSocket = 1000;
  server.once('close', () => { void unlock(); });
  return { server, root, publicUrl, deleteRelease, close: async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(() => resolve()));
    await unlock();
  } };
}

/** A one-time, explicit administrator plan; never run arbitrary commands. */
export async function applyCleanupPlan(registry, planFile, logger = console) {
  let plan;
  try { plan = JSON.parse(await readFile(planFile, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
  if (plan.schemaVersion !== 1 || plan.action !== 'delete-withdrawn-releases' || !Array.isArray(plan.releases)
    || plan.releases.length > 100) throw new Error('Invalid cleanup plan');
  const releases = plan.releases.map(entry => ({ product: id(entry?.product, 'product'), package: id(entry?.package, 'package'),
    version: semanticVersion(entry?.version), channel: id(entry?.channel ?? 'stable', 'channel') }));
  let deleted = 0; let alreadyMissing = 0;
  for (const entry of releases) {
    try { await registry.deleteRelease(entry); deleted++; }
    catch (error) { if (error instanceof HttpError && error.status === 404) alreadyMissing++; else throw error; }
  }
  const completedFile = `${planFile}.completed-${Date.now()}.json`;
  await rename(planFile, completedFile);
  logger.info(JSON.stringify({ event: 'cleanup-plan-completed', deleted, alreadyMissing }));
  return { deleted, alreadyMissing };
}

async function main() {
  const configFile = path.resolve(process.env.TEAM_REGISTRY_CONFIG ?? path.join(directory, 'config.json'));
  let config;
  try { config = JSON.parse(await readFile(configFile, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    config = { host: '0.0.0.0', port: 8787, dataDirectory: './data', maxUploadMB: 512, adminToken: randomBytes(32).toString('base64url') };
    await atomicJson(configFile, config);
    console.log(`Created ${configFile}. Publisher token is stored in this file.`);
  }
  const port = Number(process.env.TEAM_REGISTRY_PORT ?? config.port ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be 1–65535');
  const registry = await createRegistry({ dataDirectory: path.resolve(path.dirname(configFile), config.dataDirectory ?? './data'),
    adminToken: process.env.TEAM_REGISTRY_ADMIN_TOKEN ?? config.adminToken,
    maxUploadBytes: (config.maxUploadMB ?? 512) * 1024 * 1024, workflowSpace: config.workflowSpace ?? {} });
  // The plan is placed beside config.json by an administrator. The storage lock
  // is held, and the public listener has not started during these mutations.
  try { await applyCleanupPlan(registry, path.join(path.dirname(configFile), 'cleanup-plan.json')); }
  catch (error) { console.error(`Cleanup plan pending: ${error.message}`); }
  const { server } = registry;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, config.host ?? '0.0.0.0', resolve); });
  console.log(`Team Package Registry: http://localhost:${port}`);
  for (const addresses of Object.values(os.networkInterfaces())) for (const address of addresses ?? []) {
    if (address.family === 'IPv4' && !address.internal) console.log(`LAN: http://${address.address}:${port}`);
  }
  let closing = false;
  const close = () => {
    if (closing) return; closing = true;
    server.close(() => { process.exitCode = 0; });
    server.closeIdleConnections();
    setTimeout(() => { server.closeAllConnections(); }, 15_000).unref();
  };
  process.on('SIGINT', close); process.on('SIGTERM', close);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
