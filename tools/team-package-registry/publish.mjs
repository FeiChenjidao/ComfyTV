import { openAsBlob } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const values = new Map();
for (let index = 2; index < process.argv.length; index += 2) values.set(process.argv[index].replace(/^--/, ''), process.argv[index + 1]);
const { server, product, package: packageId, version, file, platform = 'any', channel = 'stable', kind = 'plugin', name, notes } = Object.fromEntries(values);
if (!server || !product || !packageId || !version || !file || !process.env.TEAM_REGISTRY_ADMIN_TOKEN) {
  console.error('Set TEAM_REGISTRY_ADMIN_TOKEN, then run: node publish.mjs --server http://server:8787 --product jspace --package com.team.plugin --version 1.0.0 --file plugin.zip [--platform win32-x64]');
  process.exitCode = 1;
} else {
  try {
    const url = new URL('/api/v1/publish', server);
    const releaseNotes = values.has('notes-file') ? await readFile(values.get('notes-file'), 'utf8') : notes;
    for (const [key, value] of Object.entries({ product, package: packageId, version, platform, channel, kind, name, notes: releaseNotes, filename: path.basename(file) })) if (value !== undefined) url.searchParams.set(key, value);
    const response = await fetch(url, { method: 'POST', body: await openAsBlob(file),
      headers: { Authorization: `Bearer ${process.env.TEAM_REGISTRY_ADMIN_TOKEN}`, 'Content-Type': 'application/zip' }, signal: AbortSignal.timeout(600_000) });
    if (!response.ok) throw new Error(await response.text());
    console.log(await response.text());
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
