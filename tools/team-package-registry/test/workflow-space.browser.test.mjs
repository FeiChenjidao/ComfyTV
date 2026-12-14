import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRegistry } from '../server.mjs';

const workspace = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));
test('browser: register, publish, publish a revision, search, mobile layout and logout', async t => {
  let chromium;
  try { ({ chromium } = await import('playwright')); }
  catch { t.skip('Optional Playwright browser QA is not installed'); return; }
  const candidates = [process.env.WORKFLOW_TEST_CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);
  let executablePath;
  for (const candidate of candidates) { try { await access(candidate); executablePath = candidate; break; } catch { /* Next installed browser. */ } }
  if (!executablePath) { t.skip('No installed headless browser'); return; }
  const tempRoot = path.join(workspace, '.tmp_registry_browser_tests');
  await mkdir(tempRoot, { recursive: true });
  const root = await mkdtemp(path.join(tempRoot, 'ui-'));
  const registry = await createRegistry({ dataDirectory: path.join(root, 'data'), adminToken: 'test-only-admin-token-123456789012345', logger: { info() {}, error(error) { throw error; } } });
  await new Promise(resolve => registry.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${registry.server.address().port}`;
  let context;
  try {
    context = await chromium.launchPersistentContext(path.join(root, 'browser-profile'), { executablePath, headless: true,
      env: { ...process.env, TEMP: tempRoot, TMP: tempRoot }, viewport: { width: 1440, height: 1000 } });
    const page = context.pages()[0], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/workflows');
    await page.getByText('团队空间已连接 · 浏览和下载无需登录').waitFor();
    await page.getByRole('button', { name: '注册账号', exact: true }).click();
    await page.locator('input[name="username"]').fill('qa.member');
    await page.locator('input[name="displayName"]').fill('林同学');
    await page.locator('#password').fill('browser-test-password-123');
    await page.getByRole('button', { name: '注册并进入空间' }).click();
    await page.getByRole('heading', { name: '发布工作流', exact: true }).waitFor();
    const file = { name: '产品图修复.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ nodes: [{ id: 1, type: 'LoadImage' }], links: [], version: 0.4 })) };
    await page.locator('#publish-form input[name="name"]').fill('产品图 · 高清修复');
    await page.locator('#publish-form textarea').fill('保留产品结构，修复边缘和细节。\n需要安装对应模型与自定义节点。');
    await page.locator('#workflow-file').setInputFiles(file);
    await page.getByRole('button', { name: '发布到团队', exact: true }).click();
    await page.getByText('已发布 v1.0.0，团队现在可以下载。').waitFor();
    assert.equal(await page.locator('.card').count(), 1);
    await page.locator('.card button').click();
    await page.locator('#workflow-file').setInputFiles(file);
    await page.locator('#publish-form textarea').fill('补充团队使用说明，保留第一版以便回退。');
    await page.locator('#publish-submit').click();
    await page.getByText('已发布 v1.0.1，团队现在可以下载。').waitFor();
    await page.locator('.card summary').click();
    assert.match(await page.locator('.card').innerText(), /历史版本（1）/);
    await page.locator('#search').fill('不存在的模板');
    await page.getByText('没有匹配的工作流，试试其他关键词。').waitFor();
    await page.locator('#search').fill('');
    await page.screenshot({ path: path.join(workspace, '.tmp_registry_space_desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.locator('.card h3').isVisible(), true);
    await page.screenshot({ path: path.join(workspace, '.tmp_registry_space_mobile.png'), fullPage: true });
    await page.getByRole('button', { name: '退出登录', exact: true }).click();
    await page.getByRole('heading', { name: '登录后即可发布' }).waitFor();
    assert.equal(await page.locator('.card button').count(), 0);
    await page.getByRole('navigation', { name: '发布空间' }).getByRole('link', { name: '软件包', exact: true }).click();
    await page.getByText('服务正常 · 1.3.2').waitFor();
    assert.equal(new URL(page.url()).pathname, '/');
    assert.equal(await page.getByRole('heading', { name: '工作流发布空间' }).count(), 0);
    await page.waitForFunction(() => document.querySelector('#products')?.options.length === 1);
    assert.equal(await page.locator('#products option[value="comfytv-workflows"]').count(), 0);
    await page.getByRole('navigation', { name: '发布空间' }).getByRole('link', { name: '工作流', exact: true }).click();
    await page.getByText('团队空间已连接 · 浏览和下载无需登录').waitFor();
    assert.equal(new URL(page.url()).pathname, '/workflows');
    assert.deepEqual(errors, []);
  } finally {
    if (context) await context.close();
    await registry.close();
    assert.ok(path.resolve(root).startsWith(tempRoot + path.sep));
    await rm(root, { recursive: true, force: true });
  }
});
