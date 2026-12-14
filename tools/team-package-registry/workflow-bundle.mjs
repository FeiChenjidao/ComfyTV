/** A small, bounded ZIP format for JSON workflows and passive media only. */
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import path from 'node:path';

const MAX_JSON = 16 * 1024 * 1024;
const MAX_EXPANDED = 256 * 1024 * 1024;
const MAX_FILES = 4096;
const media = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.exr', '.hdr', '.psd', '.psb',
  '.mp4', '.webm', '.mov', '.mkv', '.avi', '.mp3', '.wav', '.flac', '.ogg', '.m4a']);
const table = Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(data) {
  let result = 0xffffffff;
  for (const value of data) result = table[(result ^ value) & 255] ^ (result >>> 8);
  return (result ^ 0xffffffff) >>> 0;
}
function safeName(name) {
  if (!name || name.includes('\\') || Buffer.byteLength(name) > 1024) throw new Error('ZIP 路径无效');
  for (const part of name.split('/')) {
    if (!part || part === '.' || part === '..' || /[\x00-\x1f:<>"|?*]/.test(part) || /[. ]$/.test(part)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) throw new Error('ZIP 中包含不安全路径');
  }
}

export function readZip(bytes) {
  let eocd = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (bytes.readUInt32LE(offset) === 0x06054b50 && offset + 22 + bytes.readUInt16LE(offset + 20) === bytes.length) { eocd = offset; break; }
  }
  if (eocd < 0) throw new Error('ZIP 目录损坏');
  const count = bytes.readUInt16LE(eocd + 10);
  const centralSize = bytes.readUInt32LE(eocd + 12), centralStart = bytes.readUInt32LE(eocd + 16);
  if (bytes.readUInt16LE(eocd + 4) || bytes.readUInt16LE(eocd + 6)
      || bytes.readUInt16LE(eocd + 8) !== count || !count || count > MAX_FILES
      || centralStart + centralSize !== eocd) throw new Error('不支持分卷、ZIP64 或过多文件');
  let cursor = centralStart, expanded = 0;
  const entries = [], seen = new Set(), ranges = [];
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > eocd || bytes.readUInt32LE(cursor) !== 0x02014b50) throw new Error('ZIP 目录无效');
    const flags = bytes.readUInt16LE(cursor + 8), method = bytes.readUInt16LE(cursor + 10);
    const crc = bytes.readUInt32LE(cursor + 16), compressed = bytes.readUInt32LE(cursor + 20), size = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28), extraLength = bytes.readUInt16LE(cursor + 30), commentLength = bytes.readUInt16LE(cursor + 32);
    const local = bytes.readUInt32LE(cursor + 42), unixType = (bytes.readUInt32LE(cursor + 38) >>> 16) & 0xf000;
    if (flags & ~0x080e || flags & 1 || ![0, 8].includes(method) || bytes.readUInt16LE(cursor + 34)
        || cursor + 46 + nameLength + extraLength + commentLength > eocd
        || compressed === 0xffffffff || size === 0xffffffff || local === 0xffffffff) throw new Error('不支持加密或特殊 ZIP 条目');
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    if (!(flags & 0x800) && nameBytes.some(value => value > 127)) throw new Error('非 ASCII 文件名必须使用 UTF-8');
    const name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes);
    cursor += 46 + nameLength + extraLength + commentLength;
    const directory = name.endsWith('/');
    safeName(directory ? name.slice(0, -1) : name);
    const key = (directory ? name.slice(0, -1) : name).toLowerCase();
    if (seen.has(key)) throw new Error('ZIP 文件名重复');
    seen.add(key);
    if (unixType && unixType !== (directory ? 0x4000 : 0x8000)) throw new Error('ZIP 不能包含链接或设备文件');
    if (local + 30 > centralStart || bytes.readUInt32LE(local) !== 0x04034b50
        || bytes.readUInt16LE(local + 6) !== flags || bytes.readUInt16LE(local + 8) !== method) throw new Error('ZIP 文件头不一致');
    const localName = bytes.readUInt16LE(local + 26), localExtra = bytes.readUInt16LE(local + 28);
    const start = local + 30 + localName + localExtra, end = start + compressed;
    if (end > centralStart || !bytes.subarray(local + 30, local + 30 + localName).equals(nameBytes)) throw new Error('ZIP 条目越界');
    ranges.push([local, end]);
    expanded += size;
    if (expanded > MAX_EXPANDED || (directory && size)) throw new Error('ZIP 解压大小超出限制');
    if (directory) continue;
    if (path.extname(name).toLowerCase() === '.json' && size > MAX_JSON) throw new Error('工作流 JSON 过大');
    const data = method === 0 ? bytes.subarray(start, end) : inflateRawSync(bytes.subarray(start, end), { maxOutputLength: Math.min(MAX_EXPANDED, Math.max(1, size)) });
    if (data.length !== size || crc32(data) !== crc) throw new Error('ZIP 文件校验失败');
    entries.push({ name, data });
  }
  if (cursor !== eocd) throw new Error('ZIP 目录长度不一致');
  ranges.sort((a, b) => a[0] - b[0]);
  if (ranges.some((range, index) => index && range[0] < ranges[index - 1][1])) throw new Error('ZIP 条目重叠');
  return entries;
}

export function writeZip(entries) {
  const body = [], directory = [];
  let offset = 0;
  for (const { name, data } of entries) {
    safeName(name);
    const filename = Buffer.from(name), compressed = path.extname(name) === '.json' ? deflateRawSync(data) : data;
    const method = path.extname(name) === '.json' ? 8 : 0, crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(filename.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50); central.writeUInt16LE(0x0314, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8); central.writeUInt16LE(method, 10); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(filename.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38); central.writeUInt32LE(offset, 42);
    body.push(local, filename, compressed); directory.push(central, filename);
    offset += local.length + filename.length + compressed.length;
  }
  const central = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, central, end]);
}

export function parseWorkflow(bytes, contentType) {
  let entries;
  if (contentType === 'application/json') {
    if (bytes.length > MAX_JSON) throw new Error('工作流 JSON 不能超过 16 MB');
    entries = [{ name: 'workflow.json', data: bytes }];
  } else if (contentType === 'application/zip') entries = readZip(bytes);
  else throw new Error('仅支持 GUI 工作流 JSON 或 ZIP');
  const candidates = entries.filter(item => !item.name.includes('/') && item.name.toLowerCase().endsWith('.json') && item.name !== 'workflow-space.json');
  if (candidates.length !== 1) throw new Error('ZIP 根目录必须包含且只包含一个工作流 JSON');
  const workflow = candidates[0];
  let document;
  try { document = JSON.parse(workflow.data.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('工作流 JSON 无法解析'); }
  if (!document || typeof document !== 'object' || Array.isArray(document) || !Array.isArray(document.nodes)
      || document.nodes.length > 50000 || document.nodes.some(node => !node || typeof node !== 'object' || typeof node.type !== 'string')) {
    throw new Error('请上传 ComfyUI GUI 格式工作流，不能使用 API Format');
  }
  const assets = entries.filter(item => item !== workflow && item.name !== 'workflow-space.json');
  for (const entry of assets) {
    if (!/^(assets|_assets)\//.test(entry.name) || !media.has(path.extname(entry.name).toLowerCase())) {
      throw new Error(`仅允许 assets/ 或 _assets/ 下的图片、音频和视频：${entry.name}`);
    }
  }
  return { document, entries: [{ name: 'workflow.json', data: Buffer.from(JSON.stringify(document)) }, ...assets], nodeCount: document.nodes.length, assetCount: assets.length };
}

export function sealWorkflow(parsed, metadata) {
  const files = parsed.entries.map(item => ({ path: item.name, size: item.data.length, sha256: createHash('sha256').update(item.data).digest('hex') }));
  return writeZip([{ name: 'workflow-space.json', data: Buffer.from(JSON.stringify({ schemaVersion: 1, ...metadata, files })) }, ...parsed.entries]);
}
