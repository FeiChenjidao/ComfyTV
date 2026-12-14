const $ = id => document.getElementById(id);
let workflows = [], user = null, registration = false, registrationOpen = true, selectedBase = '', uploadLimit = 128 * 1024 * 1024;
const date = value => new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const size = value => value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(value / 1024)} KB`;
function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}
function message(id, content = '', type = '') {
  const node = $(id); node.textContent = content; node.className = `message ${type}`;
}
async function api(route, options = {}) {
  const response = await fetch(`/api/v1/workflow-space/${route}`, { credentials: 'same-origin', ...options,
    headers: { 'X-Workflow-Space': '1', ...options.headers } });
  let data;
  try { data = await response.json(); } catch { throw new Error(`服务器响应异常（${response.status}）`); }
  if (!response.ok) { const error = new Error(data.message || `请求失败（${response.status}）`); error.status = response.status; throw error; }
  return data;
}
function identity(value) {
  user = value;
  $('account-panel').hidden = Boolean(user); $('publish-panel').hidden = !user;
  $('logout').hidden = !user; $('identity').hidden = !user;
  $('identity').textContent = user ? user.displayName : '';
  render();
}
function targetOptions() {
  const selected = $('target').value;
  $('target').replaceChildren(new Option('创建新工作流', ''));
  for (const item of workflows) $('target').append(new Option(`${item.name} · v${item.releases[0].version}`, item.id));
  $('target').value = workflows.some(item => item.id === selected) ? selected : '';
  if (selected && !$('target').value) selectTarget('');
}
function selectTarget(id) {
  $('target').value = id;
  const item = workflows.find(item => item.id === id);
  selectedBase = item?.releases[0]?.version || '';
  $('base-version').textContent = selectedBase ? `基于 v${selectedBase} 发布新版本，历史版本会保留。` : '首次发布为 v1.0.0，之后自动递增版本。';
  if (item) $('publish-form').elements.name.value = item.name;
  $('publish-submit').textContent = item ? '发布新版本' : '发布到团队';
}
function download(label, value) {
  const link = element('a', '', label);
  const url = new URL(value, location.origin);
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/v1/')) throw new Error('无效下载地址');
  link.href = url.href; return link;
}
function render() {
  const search = $('search').value.trim().toLocaleLowerCase();
  const filtered = workflows.filter(item => [item.name, item.releases[0].notes, item.releases[0].publisher?.displayName, item.releases[0].publisher?.username].join(' ').toLocaleLowerCase().includes(search));
  $('count').textContent = filtered.length;
  const container = $('workflows'); container.replaceChildren();
  if (!filtered.length) {
    container.append(element('div', 'empty', search ? '没有匹配的工作流，试试其他关键词。' : '空间已经准备好。\n发布第一个工作流，让团队从这里开始。'));
    return;
  }
  for (const item of filtered) {
    const release = item.releases[0], card = element('article', 'card');
    const top = element('div', 'card-top'); top.append(element('span', 'workflow-icon', '⌘'), element('span', '', `v${release.version}`));
    card.append(top, element('h3', '', item.name), element('p', 'description', release.notes || '发布者暂未填写说明。'));
    const publisher = release.publisher ? `${release.publisher.displayName} · ${release.publisher.username}` : '团队发布';
    card.append(element('div', 'meta', publisher), element('div', 'meta', `${date(release.publishedAt)} · ${release.nodeCount} 个节点 · ${release.assetCount} 个素材`));
    const actions = element('div', 'card-actions');
    actions.append(download('下载 JSON', release.jsonUrl));
    if (release.artifact) actions.append(download(`完整包 · ${size(release.artifact.size)}`, release.artifact.url));
    if (user) {
      const update = element('button', '', '发布新版本'); update.type = 'button';
      update.addEventListener('click', () => { selectTarget(item.id); $('publish-panel').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('workflow-file').focus({ preventScroll: true }); });
      actions.append(update);
    }
    card.append(actions);
    if (item.releases.length > 1) {
      const details = element('details'), summary = element('summary', '', `历史版本（${item.releases.length - 1}）`); details.append(summary);
      for (const old of item.releases.slice(1)) {
        const entry = element('div', 'history-entry'), info = element('div');
        info.append(element('div', '', `v${old.version} · ${old.publisher?.displayName || '团队'} · ${date(old.publishedAt)}`), element('div', 'history-notes', old.notes));
        entry.append(info, download('下载 ZIP', old.artifact.url)); details.append(entry);
      }
      card.append(details);
    }
    container.append(card);
  }
}
async function refresh() {
  $('refresh').disabled = true;
  try {
    const data = await api('workflows'); workflows = data.workflows;
    targetOptions(); render(); message('library-status');
  } catch (error) { message('library-status', error.message, 'error'); }
  finally { $('refresh').disabled = false; }
}
function accountMode(value) {
  registration = value && registrationOpen;
  $('login-tab').setAttribute('aria-pressed', String(!registration)); $('register-tab').setAttribute('aria-pressed', String(registration));
  $('display-label').hidden = !registration; $('password-hint').hidden = !registration;
  $('password').minLength = registration ? 12 : 1;
  $('password').autocomplete = registration ? 'new-password' : 'current-password';
  $('password').placeholder = registration ? '至少 12 个字符的独立密码' : '请输入密码';
  $('account-submit').textContent = registration ? '注册并进入空间' : '登录'; message('account-status');
}
$('login-tab').addEventListener('click', () => accountMode(false));
$('register-tab').addEventListener('click', () => accountMode(true));
$('refresh').addEventListener('click', refresh);
$('search').addEventListener('input', render);
$('target').addEventListener('change', () => selectTarget($('target').value));
$('account-form').addEventListener('submit', async event => {
  event.preventDefault(); $('account-submit').disabled = true; message('account-status', '正在验证账号…');
  const fields = new FormData(event.currentTarget);
  try {
    const data = await api(registration ? 'register' : 'login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: fields.get('username'), password: fields.get('password'), displayName: fields.get('displayName') || fields.get('username') }) });
    $('password').value = ''; identity(data.user); message('account-status');
  } catch (error) { message('account-status', error.message, 'error'); }
  finally { $('account-submit').disabled = false; }
});
$('logout').addEventListener('click', async () => {
  $('logout').disabled = true;
  try { await api('logout', { method: 'POST' }); identity(null); message('publish-status'); }
  catch (error) { message('publish-status', error.message, 'error'); }
  finally { $('logout').disabled = false; }
});
$('publish-form').addEventListener('submit', async event => {
  event.preventDefault();
  const file = $('workflow-file').files[0];
  if (!file) return;
  const jsonFile = file.name.toLowerCase().endsWith('.json');
  if (!jsonFile && !file.name.toLowerCase().endsWith('.zip')) { message('publish-status', '请选择 JSON 或 ZIP 文件。', 'error'); return; }
  if (file.size > (jsonFile ? 16 * 1024 * 1024 : uploadLimit)) { message('publish-status', '文件大小超出空间限制。', 'error'); return; }
  const form = event.currentTarget, query = new URLSearchParams({ name: form.elements.name.value.trim(), notes: form.elements.notes.value });
  const id = $('target').value;
  if (id) { query.set('id', id); query.set('baseVersion', selectedBase); }
  $('publish-submit').disabled = true; $('target').disabled = true; message('publish-status', '正在校验并发布，请保持页面打开…');
  try {
    const result = await api(`publish?${query}`, { method: 'POST', headers: { 'Content-Type': jsonFile ? 'application/json' : 'application/zip' }, body: file });
    $('workflow-file').value = ''; form.elements.notes.value = '';
    await refresh(); selectTarget(result.id);
    message('publish-status', `已发布 v${result.version}，团队现在可以下载。`, 'success');
  } catch (error) {
    message('publish-status', error.message, 'error');
    if (error.status === 401) { identity(null); message('account-status', '登录已过期或账号已停用，请重新登录。', 'error'); }
  } finally { $('publish-submit').disabled = false; $('target').disabled = false; }
});
async function start() {
  try {
    const config = await api('config'); registrationOpen = config.registrationOpen; uploadLimit = config.maxUploadBytes;
    $('register-tab').hidden = !registrationOpen;
    $('upload-limit').textContent = `JSON 最大 16 MB · ZIP 最大 ${size(uploadLimit)}`;
    $('connection').textContent = '团队空间已连接 · 浏览和下载无需登录';
    try { identity((await api('me')).user); } catch { identity(null); }
    accountMode(false); selectTarget(''); await refresh();
  } catch (error) { $('connection').textContent = '空间连接失败'; message('library-status', error.message, 'error'); }
}
void start();
