'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const root = path.join(__dirname, '..');
async function main() {
  const deployment = JSON.parse(fs.readFileSync(path.join(root, '.cloudflare', 'deployment.json'), 'utf8'));
  const credentials = JSON.parse(fs.readFileSync(path.join(root, '.cloudflare', 'admin-credentials.json'), 'utf8'));
  const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p => fs.existsSync(p));
  const proxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
  const browser = await chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : {}), ...(proxy ? { proxy: { server: proxy } } : {}) });
  const screenshots = path.join(root, 'test-results'); fs.mkdirSync(screenshots, { recursive: true });
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(deployment.url, { waitUntil: 'networkidle', timeout: 45000 });
    await page.getByRole('button', { name: '注册并开始', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '导入旧版游戏数据' }).count(), 0);
    assert.equal(await page.locator('a[href*="admin"]').count(), 0);
    const health = await context.request.get(deployment.url + '/health');
    assert.equal(health.status(), 200); assert.equal((await health.json()).hosting, 'cloudflare');
    await page.screenshot({ path: path.join(screenshots, 'cloudflare-game-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 393, height: 852 });
    await page.screenshot({ path: path.join(screenshots, 'cloudflare-game-mobile.png'), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(deployment.adminUrl, { waitUntil: 'networkidle', timeout: 45000 });
    await page.getByLabel('管理员账号', { exact: true }).fill(credentials.username);
    await page.getByLabel('管理员密码', { exact: true }).fill(credentials.password);
    await page.getByRole('button', { name: '登录管理后台', exact: true }).click();
    await page.getByRole('heading', { name: '用户管理', exact: true }).waitFor();
    await page.getByText('正在加载用户…', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(await page.getByRole('alert').count(), 0);
    assert.equal(await page.locator('#app').count(), 0);
    assert.equal(await page.evaluate(() => typeof window.SudokuGame), 'undefined');
    await page.screenshot({ path: path.join(screenshots, 'cloudflare-admin-desktop.png'), fullPage: true });
    const manage = page.getByRole('button', { name: /^管理用户 / });
    if (await manage.count()) {
      await manage.first().click();
      await page.getByRole('tab', { name: '货币管理', exact: true }).click();
      await page.getByLabel('货币操作', { exact: true }).selectOption('revoke');
      await page.getByLabel('货币单位', { exact: true }).selectOption('gold');
      assert.equal(await page.getByRole('button', { name: '收回货币', exact: true }).count(), 1);
      await page.screenshot({ path: path.join(screenshots, 'cloudflare-admin-revoke-currency.png'), fullPage: true });
      await page.getByRole('tab', { name: '道具管理', exact: true }).click();
      await page.getByLabel('道具操作', { exact: true }).selectOption('revoke');
      await page.getByLabel('收回道具', { exact: true }).selectOption('hint');
      assert.equal(await page.getByRole('button', { name: '收回道具', exact: true }).count(), 1);
      await page.screenshot({ path: path.join(screenshots, 'cloudflare-admin-revoke-items.png'), fullPage: true });
    }
    const assets = await page.evaluate(() => [...document.querySelectorAll('script[src],link[rel="stylesheet"]')].map(e => e.src || e.href));
    for (const asset of assets) assert.equal((await context.request.get(asset)).status(), 200);
    const missing = await context.request.get(deployment.url + '/.cloudflare/secrets.json');
    assert.equal(missing.status(), 404);
    await page.getByRole('button', { name: '退出管理后台', exact: true }).click();
    await page.getByRole('button', { name: '登录管理后台', exact: true }).waitFor();
    assert.deepEqual(errors, [], 'no uncaught browser errors');
    console.log('线上浏览器检查通过：游戏入口、手机页面、后台登录、货币与道具收回入口、页面分离、资源加载、私有文件隔离。');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
