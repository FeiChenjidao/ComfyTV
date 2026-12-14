const $ = selector => document.querySelector(selector);
const node = (tag, value) => { const element = document.createElement(tag); if (value) element.textContent = value; return element; };
let supportsDeletion = false;
const message = value => { $('#catalog-status').textContent = value; };
function requireToken() {
  if ($('#token').value.trim()) return true;
  message('请先在上方填写发布 / 管理密钥，再执行此操作。'); $('#token').focus(); return false;
}
async function manage(action, body) {
  const result = await fetch(`/api/v1/${action}`, { method: 'POST', headers: { Authorization: `Bearer ${$('#token').value.trim()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (result.status === 401) throw new Error('发布 / 管理密钥无效，请核对服务器 config.json 中的 adminToken。');
  if (result.status === 403) throw new Error('服务器拒绝了此次操作，请使用服务器自己的网页地址。');
  if (!result.ok) {
    const error = await result.json();
    throw new Error(error.message ?? `操作失败（${result.status}）`);
  }
  return result.json();
}
async function catalog() {
  const selected = $('#products').value;
  const response = await fetch('/api/v1/products');
  if (!response.ok) throw new Error('无法读取目录');
  const data = await response.json();
  // Workflows have their own page and do not extend the software-package catalog.
  const products = data.products.filter(product => product.id !== 'comfytv-workflows');
  $('#products').replaceChildren(node('option', '选择产品'));
  $('#products').firstChild.value = '';
  for (const product of products) { const option = node('option', product.name); option.value = product.id; $('#products').append(option); }
  $('#products').value = products.some(product => product.id === selected) ? selected : products[0]?.id ?? '';
  await packages();
}
async function packages() {
  $('#catalog').replaceChildren();
  $('#hidden-count').textContent = '';
  if (!$('#products').value) { $('#catalog').append(node('p', '还没有发布的软件包。使用下方表单发布第一个版本。')); return; }
  const response = await fetch(`/api/v1/products/${encodeURIComponent($('#products').value)}/packages`);
  if (!response.ok) throw new Error('无法读取软件包');
  const data = await response.json();
  let hidden = 0;
  for (const item of data.packages) {
    hidden += item.releases.filter(release => release.withdrawn).length;
    const releases = item.releases.filter(release => $('#show-withdrawn').checked || !release.withdrawn);
    if (!releases.length) continue;
    const article = node('article'); article.append(node('h3', item.name), node('p', `${item.id} · ${item.kind}`));
    for (const release of [...releases].reverse()) {
      const row = node('div'); row.className = 'release';
      row.append(node('strong', release.version), node('span', `${release.channel}${release.withdrawn ? ' · 已撤回' : ''}`));
      for (const artifact of release.artifacts) {
        const link = node('a', `${artifact.platform} · ${(artifact.size / 1024 / 1024).toFixed(1)} MB`);
        link.href = artifact.url; row.append(link);
      }
      const editNotes = node('button', '编辑更新日志'); editNotes.type = 'button';
      editNotes.addEventListener('click', () => {
        if (!requireToken()) return;
        if (row.nextElementSibling?.classList.contains('notes-editor')) return;
        const editor = node('div'); editor.className = 'notes-editor';
        const label = node('label', `${release.version} 更新日志`); const input = node('textarea');
        input.value = release.notes; input.maxLength = 2000; input.rows = 5; label.append(input);
        const save = node('button', '保存更新日志'); save.type = 'button';
        const cancel = node('button', '取消'); cancel.type = 'button'; cancel.addEventListener('click', () => editor.remove());
        const status = node('p'); status.setAttribute('role', 'status');
        save.addEventListener('click', async () => {
          save.disabled = true; status.textContent = '正在保存…';
          try {
            await manage('release-notes', { product: data.product, package: item.id, version: release.version, channel: release.channel, notes: input.value });
            message('更新日志已保存。'); await packages();
          } catch (error) { status.textContent = error.message; save.disabled = false; }
        });
        editor.append(label, save, cancel, status); row.after(editor); input.focus();
      });
      row.append(editNotes);
      if (!release.withdrawn) {
        const withdraw = node('button', '撤回此版本'); withdraw.type = 'button';
        withdraw.addEventListener('click', async () => {
          if (!requireToken()) return;
          if (!confirm(`撤回 ${item.name} ${release.version}（${release.channel}）？此版本将停止新更新并从默认列表隐藏。`)) return;
          withdraw.disabled = true; message(`正在撤回 ${release.version}…`);
          try {
            await manage('withdraw', { product: data.product, package: item.id, version: release.version, channel: release.channel });
            message(`已撤回 ${release.version}（${release.channel}），客户端将不再获取此版本。`);
            await packages();
          } catch (error) { message(error.message); withdraw.disabled = false; }
        });
        row.append(withdraw);
      } else if (supportsDeletion) {
        const remove = node('button', '删除版本记录'); remove.type = 'button'; remove.className = 'danger';
        remove.addEventListener('click', async () => {
          if (!requireToken()) return;
          if (!confirm(`删除 ${item.name} ${release.version}（${release.channel}）的记录？会从目录和更新日志中移除，服务器保留归档和原安装文件。`)) return;
          remove.disabled = true; message(`正在删除 ${release.version}…`);
          try {
            await manage('delete-release', { product: data.product, package: item.id, version: release.version, channel: release.channel });
            message(`已删除 ${release.version}（${release.channel}）的版本记录。`); await catalog();
          } catch (error) { message(error.message); remove.disabled = false; }
        });
        row.append(remove);
      }
      article.append(row);
      if (release.notes) { const notes = node('p', release.notes); notes.className = 'release-notes'; article.append(notes); }
    }
    $('#catalog').append(article);
  }
  if (!$('#show-withdrawn').checked && hidden) $('#hidden-count').textContent = `已隐藏 ${hidden} 条撤回记录。勾选上方选项可查看。`;
  if (!$('#catalog').children.length) $('#catalog').append(node('p', '此产品暂无可获取的版本。'));
}
$('#products').addEventListener('change', () => packages().catch(error => message(error.message)));
$('#show-withdrawn').addEventListener('change', () => packages().catch(error => message(error.message)));
$('#refresh').addEventListener('click', () => catalog().catch(error => message(error.message)));
$('#publish').addEventListener('submit', async event => {
  event.preventDefault();
  if (!requireToken()) return;
  const file = $('#file').files[0]; if (!file) return;
  const params = new URLSearchParams(new FormData(event.currentTarget)); params.set('filename', file.name);
  $('#submit').disabled = true; $('#progress').hidden = false; $('#progress').removeAttribute('value'); $('#status').textContent = '正在上传并校验…';
  try {
    const result = await new Promise((resolve, reject) => {
      const upload = new XMLHttpRequest(); upload.open('POST', `/api/v1/publish?${params}`);
      upload.setRequestHeader('Authorization', `Bearer ${$('#token').value}`);
      upload.setRequestHeader('Content-Type', 'application/zip'); upload.timeout = 600_000;
      upload.upload.onprogress = progress => { if (progress.lengthComputable) { $('#progress').max = progress.total; $('#progress').value = progress.loaded; } };
      upload.onerror = () => reject(new Error('连接失败，请检查服务器与网络')); upload.ontimeout = () => reject(new Error('上传超时'));
      upload.onload = () => { try { const body = JSON.parse(upload.responseText); if (upload.status >= 400) reject(new Error(body.message)); else resolve(body); } catch { reject(new Error('服务器返回无效响应')); } };
      upload.send(file);
    });
    $('#status').textContent = `${result.alreadyPublished ? '该文件已发布' : '发布成功'}\nSHA-256: ${result.sha256}`;
    $('#products').value = params.get('product'); await catalog();
  } catch (error) { $('#status').textContent = `发布失败：${error.message}`; }
  finally { $('#submit').disabled = false; $('#progress').hidden = true; }
});
const downloadPages = {
  comfytv: { product: 'comfyui', packageId: 'comfytv', platform: 'any' },
  photoshop: { product: 'photoshop', packageId: 'com.comfytv.photoshop.uxp', platform: 'win32-x64', exe: /^ComfyTV-Setup-[\d.]+\.exe$/i },
  jspace: { product: 'jspace', packageId: 'com.serpent.desktop', platform: 'win32-x64', preview: 'update-retest-20261210', exe: /^JSpaceSetup\.exe$/i },
};

async function getDownloadRelease({ product, packageId, platform }, channel) {
  const params = new URLSearchParams({ product, package: packageId, currentVersion: '0.0.0', channel, platform });
  const response = await fetch(`/api/v1/update-check?${params}`);
  if (!response.ok) throw new Error('无法查询发布版本');
  const { release } = await response.json();
  if (!release) return null;
  const artifact = release.artifact;
  if (release.channel !== channel || !artifact || !Number.isSafeInteger(artifact.size) || artifact.size <= 0 ||
      !/^\/api\/v1\/artifacts\/[a-f0-9]{64}\/[a-zA-Z0-9._-]+\.zip$/.test(artifact.url)) throw new Error('发布包信息无效');
  return release;
}

async function packageRange(artifact, start, end) {
  const response = await fetch(artifact.url, { headers: { Range: `bytes=${start}-${end}` } });
  if (response.status !== 206 || response.headers.get('content-range') !== `bytes ${start}-${end}/${artifact.size}`) {
    void response.body?.cancel();
    throw new Error('无法读取安装程序');
  }
  return response;
}

async function findStandaloneExe(artifact, expectedName) {
  const archiveEndLength = 22;
  if (artifact.size < 54) return null;
  const endOffset = artifact.size - archiveEndLength;
  const [header, end] = await Promise.all([
    packageRange(artifact, 0, Math.min(511, endOffset - 1)),
    packageRange(artifact, endOffset, artifact.size - 1),
  ].map(async range => new DataView(await (await range).arrayBuffer())));

  // These installers are published as single-file ZIPs stored without compression.
  // Other ZIP layouts keep the regular package download available.
  if (end.getUint32(0, true) !== 0x06054b50 || end.getUint32(4, true) !== 0 ||
      end.getUint16(8, true) !== 1 || end.getUint16(10, true) !== 1 || end.getUint16(20, true) !== 0 ||
      header.getUint32(0, true) !== 0x04034b50 || (header.getUint16(6, true) & ~0x0800) !== 0 || header.getUint16(8, true) !== 0) return null;
  const length = header.getUint32(18, true);
  const nameLength = header.getUint16(26, true);
  const offset = 30 + nameLength + header.getUint16(28, true);
  const centralDirectoryOffset = end.getUint32(16, true);
  if (length < 2 || length !== header.getUint32(22, true) || offset + 2 > header.byteLength ||
      header.getUint16(offset, true) !== 0x5a4d || offset + length !== centralDirectoryOffset ||
      centralDirectoryOffset + end.getUint32(12, true) !== endOffset) return null;
  const name = new TextDecoder().decode(new Uint8Array(header.buffer, 30, nameLength));
  return expectedName.test(name) ? { name, length, offset } : null;
}

function enableExeDownload(view, artifact, entry) {
  const button = view.querySelector('[data-exe]');
  const status = view.querySelector('[data-download-status]');
  button.onclick = async () => {
    button.disabled = true;
    status.hidden = false;
    status.textContent = '正在下载安装程序，请保持页面打开。';
    try {
      const response = await packageRange(artifact, entry.offset, entry.offset + entry.length - 1);
      const file = await response.blob();
      if (file.size !== entry.length) throw new Error('文件大小与发布包不符');
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = entry.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      status.textContent = '已交给浏览器保存。';
    } catch {
      status.textContent = 'EXE 下载失败。可以重试或下载 ZIP。';
    } finally {
      button.disabled = false;
    }
  };
  button.textContent = `下载 ${entry.name}`;
  button.hidden = false;
}

async function loadDownload(page, view) {
  if (view.dataset.queried) return;
  view.dataset.queried = 'true';
  const link = view.querySelector('[data-package]');
  const status = view.querySelector('[data-release]');
  try {
    let release = await getDownloadRelease(page, 'stable');
    if (!release && page.preview) release = await getDownloadRelease(page, page.preview);
    if (!release) {
      status.textContent = '团队仓暂无可下载的版本。';
      return;
    }
    const { artifact } = release;
    link.href = artifact.url;
    link.hidden = false;
    const channel = release.channel === 'stable' ? '团队稳定版' : '团队测试版';
    status.textContent = `${channel} ${release.version} · ${(artifact.size / 1048576).toFixed(1)} MB`;
    if (page.exe) {
      const entry = await findStandaloneExe(artifact, page.exe).catch(() => null);
      if (entry) enableExeDownload(view, artifact, entry);
    }
  } catch {
    status.textContent = '暂时无法读取团队仓，请刷新页面重试。';
  }
}

function showRegistryPage(moveFocus = false) {
  const slug = location.hash.slice(1);
  const details = Object.hasOwn(downloadPages, slug);
  const downloads = slug === 'downloads' || details;
  $('#package-view').hidden = downloads;
  $('#downloads-view').hidden = !downloads || details;
  for (const name of Object.keys(downloadPages)) $(`#${name}-view`).hidden = slug !== name;
  $(downloads ? '#package-tab' : '#downloads-tab').removeAttribute('aria-current');
  $(downloads ? '#downloads-tab' : '#package-tab').setAttribute('aria-current', 'page');
  if (moveFocus && downloads) $(details ? `#${slug}-title` : '#downloads-title').focus();
  if (details) void loadDownload(downloadPages[slug], $(`#${slug}-view`));
}

if ($('#jspace-view')) {
  window.addEventListener('hashchange', () => showRegistryPage(true));
  showRegistryPage();
}
fetch('/healthz').then(async response => { if (!response.ok) throw new Error(); const health = await response.json(); supportsDeletion = health.capabilities?.includes('delete-release') ?? false; $('#health').textContent = `服务正常 · ${health.serverVersion}`; return catalog(); })
  .catch(() => { $('#health').textContent = '连接失败'; });
