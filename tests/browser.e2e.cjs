'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { startServer } = require('./helpers/server.cjs');
const artifacts = path.join(__dirname, '..', 'test-results');

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sudoku-browser-test-'));
  const service = await startServer(path.join(dir, 'browser.sqlite'));
  const chrome = process.env.SUDOKU_BROWSER_PATH || [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  ].find(filename => fs.existsSync(filename));
  let browser;
  const errors = [];
  t.after(async () => {
    if (browser) await browser.close();
    await service.stop();
    fs.rmSync(dir, { recursive: true, force: true });
    assert.deepEqual(errors, [], 'No uncaught browser exceptions');
  });
  browser = await chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : {}) });
  async function newContext(options = {}) {
    const context = await browser.newContext(options);
    context.setDefaultTimeout(7000);
    context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
    return context;
  }
  const context = await newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  fs.mkdirSync(artifacts, { recursive: true });
  return { browser, page, context, service, newContext };
}

async function register(page, base, name = '页面测试') {
  await page.goto(base);
  await page.getByRole('textbox', { name: '昵称', exact: true }).fill(name);
  await page.getByLabel('密码', { exact: true }).fill('test-pass');
  await page.getByRole('button', { name: '注册并开始', exact: true }).click();
  await page.locator('#expPage:not(.hidden) [data-exp="1"]').click();
  await page.locator('#page-me.active').waitFor();
}

async function login(page, base, name, password = 'test-pass') {
  await page.goto(base);
  try { await page.getByRole('textbox', { name: '昵称', exact: true }).fill(name); }
  catch (error) {
    await page.screenshot({ path: path.join(artifacts, 'login-failure.png') });
    process.stderr.write('Login page state: ' + await page.locator('body').innerText() + '\n');
    throw error;
  }
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
}

async function currentUser(page) {
  return page.evaluate(async () => {
    await window.SudokuApi.flushProfile();
    const res = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + localStorage.getItem('sudoku_world_session') } });
    return (await res.json()).user;
  });
}

test('game entry, settings and standalone admin pages stay separate', { timeout: 45000 }, async t => {
  const { page, service } = await fixture(t);
  const root = path.join(__dirname, '..');
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
  assert.equal(await page.getByRole('link', { name: '进入新版数独世界' }).count(), 1);
  assert.equal(await page.locator('a[href*="/admin"]').count(), 0);
  await page.screenshot({ path: path.join(artifacts, 'game-entry-independent.png'), animations: 'disabled' });
  await page.goto(pathToFileURL(path.join(root, 'migration-entry.html')).href);
  assert.equal(await page.locator('a[href*="/admin"]').count(), 0);
  await page.goto(pathToFileURL(path.join(root, '管理后台.html')).href);
  assert.equal(await page.getByRole('link', { name: '进入管理后台', exact: true }).getAttribute('href'), 'http://localhost:8080/admin.html');
  assert.equal(await page.locator('a').count(), 1);
  await page.screenshot({ path: path.join(artifacts, 'admin-entry-independent.png'), animations: 'disabled' });
  await register(page, service.base, '页面分离测试');
  assert.equal(await page.locator('a[href*="/admin"]').count(), 0);
  await page.locator('#page-me button[aria-label="设置"]').click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.waitFor();
  assert.equal(await settings.locator('a[href*="/admin"]').count(), 0);
  await page.screenshot({ path: path.join(artifacts, 'game-settings-independent.png'), animations: 'disabled' });
  await page.goto(service.base + '/admin.html');
  await page.getByRole('heading', { name: '创建首位管理员' }).waitFor();
  assert.equal(await page.locator('#app').count(), 0, 'the game is not mounted in the admin document');
  assert.equal(await page.evaluate(() => typeof window.SudokuGame), 'undefined');
  assert.equal(await page.evaluate(() => typeof window.SudokuApi), 'undefined');
  await page.screenshot({ path: path.join(artifacts, 'admin-independent-desktop.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 393, height: 852 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: path.join(artifacts, 'admin-independent-mobile.png'), animations: 'disabled' });
  await page.goto(service.base + '/admin');
  await page.getByRole('heading', { name: '创建首位管理员' }).waitFor();
  await page.goto(service.base);
  await page.locator('#page-me.active').waitFor();
  assert.equal(await page.locator('body.admin-mode').count(), 0);
  assert.equal(await page.locator('a[href*="/admin"]').count(), 0);
});

test('register, inventory, settings, password, save restore and a second device work in the real browser', { timeout: 90000 }, async t => {
  const { newContext, page, service } = await fixture(t);
  await register(page, service.base);
  await page.screenshot({ path: path.join(artifacts, 'profile-desktop.png'), animations: 'disabled' });
  await page.locator('#meShop').click();
  await page.getByText('背包里还没有道具', { exact: true }).waitFor();
  assert.equal(await page.locator('.react-inventory .shop-item').count(), 0);
  await page.getByRole('button', { name: '🛒 前往商城', exact: true }).click();
  await page.locator('#page-shop.active [data-buy="hint"][data-n="1"]').click();
  await page.locator('.tab[data-tab="me"]').click();
  await page.locator('#meShop').click();
  await page.locator('.react-inventory .own').filter({ hasText: '已拥有 ×1' }).waitFor();
  assert.equal(await page.locator('.react-inventory .shop-item').count(), 1);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.waitForFunction(() => document.querySelector('#tabbar').getBoundingClientRect().bottom <= innerHeight);
  await page.screenshot({ path: path.join(artifacts, 'inventory-mobile.png'), animations: 'disabled' });
  await page.getByRole('button', { name: '‹ 返回', exact: true }).filter({ visible: true }).click();
  await page.locator('#page-me button[aria-label="设置"]').click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  const music = settings.locator('.settings-row').filter({ hasText: '背景音乐' }).getByRole('button');
  const wasMusic = await music.getAttribute('aria-pressed');
  await music.click();
  assert.notEqual(await music.getAttribute('aria-pressed'), wasMusic);
  const sound = settings.locator('.settings-row').filter({ hasText: '游戏音效' }).getByRole('button');
  const wasSound = await sound.getAttribute('aria-pressed');
  await sound.click();
  assert.notEqual(await sound.getAttribute('aria-pressed'), wasSound);
  await settings.getByRole('button', { name: '修改密码', exact: true }).click();
  await page.getByLabel('当前密码', { exact: true }).fill('wrong-password');
  await page.getByLabel('新密码', { exact: true }).fill('changed-pass');
  await page.getByLabel('确认新密码', { exact: true }).fill('changed-pass');
  await page.getByRole('button', { name: '保存新密码', exact: true }).click();
  await page.getByRole('dialog', { name: '修改密码', exact: true }).getByRole('alert').filter({ hasText: '当前密码不正确' }).waitFor();
  assert.ok(await page.evaluate(() => localStorage.getItem('sudoku_world_session')), 'wrong old password does not log the user out');
  assert.equal(await page.getByRole('alertdialog', { name: '账号状态' }).count(), 0);
  await page.getByLabel('当前密码', { exact: true }).fill('test-pass');
  await page.getByLabel('新密码', { exact: true }).fill('changed-pass');
  await page.getByLabel('确认新密码', { exact: true }).fill('changed-pass');
  await page.getByRole('button', { name: '保存新密码', exact: true }).click();
  await page.getByRole('dialog', { name: '修改密码', exact: true }).waitFor({ state: 'hidden' });
  await page.locator('.tab[data-tab="peak"]').click();
  await page.locator('#peakSelect [data-lv="0"]').click();
  await page.locator('#peakGame:not(.hidden)').waitFor();
  let user = await currentUser(page);
  const initialCoins = user.coins;
  const save = user.peakSave;
  assert.ok(save && save.board.length === 9);
  let empty;
  for (let r = 0; r < 9 && !empty; r++) for (let c = 0; c < 9; c++) if (!save.board[r][c]) { empty = { r, c, value: save.solution[r][c] }; break; }
  await page.locator('#peakBoard [data-r="' + empty.r + '"][data-c="' + empty.c + '"]').click();
  await page.locator('#peakNumpad [data-n="' + empty.value + '"]').click();
  user = await currentUser(page);
  assert.equal(user.peakSave.board[empty.r][empty.c], empty.value);
  assert.equal(user.gamesPlayed, 0);
  await page.screenshot({ path: path.join(artifacts, 'peak-mobile.png'), animations: 'disabled' });
  await page.reload();
  await page.locator('#page-me.active').waitFor();
  await page.locator('.tab[data-tab="peak"]').click();
  await page.locator('#btnResume').click();
  assert.equal((await currentUser(page)).peakSave.board[empty.r][empty.c], empty.value);
  const remaining = (await currentUser(page)).peakSave;
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) if (!remaining.board[r][c]) {
    await page.locator('#peakBoard [data-r="' + r + '"][data-c="' + c + '"]').click();
    await page.locator('#peakNumpad [data-n="' + remaining.solution[r][c] + '"]').click();
  }
  const completed = await currentUser(page);
  assert.equal(completed.completedCount[0], 1);
  assert.equal(completed.gamesPlayed, 0);
  assert.equal(completed.wins, 0);
  await page.getByRole('button', { name: '返回', exact: true }).filter({ visible: true }).click({ timeout: 12000 });
  await page.locator('.tab[data-tab="me"]').click();
  const other = await newContext();
  const second = await other.newPage();
  await login(second, service.base, '页面测试', 'changed-pass');
  await second.locator('#page-me.active').waitFor();
  const fromOther = await currentUser(second);
  assert.equal(fromOther.items.hint, 1);
  assert.ok(fromOther.coins > initialCoins);
  assert.equal(fromOther.peakSave.board[empty.r][empty.c], empty.value);
  assert.equal(await second.evaluate(() => localStorage.getItem('sudoku_world_users')), null);
  await second.locator('#page-me button[aria-label="设置"]').click();
  await second.getByRole('button', { name: '退出当前账号', exact: true }).click();
  await second.getByRole('button', { name: '确认退出', exact: true }).click();
  await second.getByRole('button', { name: '登录', exact: true }).waitFor();
  assert.equal(await second.evaluate(() => localStorage.getItem('sudoku_world_session')), null);
  await login(second, service.base, '页面测试', 'changed-pass');
  await second.locator('#page-me.active').waitFor();
  assert.equal((await currentUser(second)).completedCount[0], 1);
});

test('only world battle is offered and AI battle survives tab changes and rematching', { timeout: 45000 }, async t => {
  const { page, service } = await fixture(t);
  await register(page, service.base, '世界人机测试');
  assert.deepEqual(await page.locator('#tabbar .tab').evaluateAll(tabs => tabs.map(tab => tab.dataset.tab)), ['me', 'world', 'peak', 'shop']);
  assert.equal(await page.locator('#page-lan, [data-tab="lan"]').count(), 0);
  await page.locator('.tab[data-tab="world"]').click();
  assert.match(await page.locator('#page-world .page-title').first().innerText(), /世界对战/);
  assert.doesNotMatch(await page.locator('#app').innerText(), /局域网/);
  await page.screenshot({ path: path.join(artifacts, 'world-lobby-desktop.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 393, height: 852 });
  await page.waitForFunction(() => {
    const bar = document.querySelector('#tabbar').getBoundingClientRect();
    return bar.top > 0 && Math.abs(bar.bottom - innerHeight) < 1;
  });
  await page.locator('#tabbar').screenshot({ path: path.join(artifacts, 'world-nav-mobile.png'), animations: 'disabled' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const widths = await page.locator('#tabbar .tab').evaluateAll(tabs => tabs.map(tab => tab.getBoundingClientRect().width));
  assert.ok(Math.max(...widths) - Math.min(...widths) < 1, 'four tabs share the available width');
  await page.screenshot({ path: path.join(artifacts, 'world-lobby-mobile.png'), animations: 'disabled' });
  await page.locator('#lanLobby [data-vs="ai"]').click();
  await page.locator('#lanMatch').click();
  await page.locator('#lanConfirm').waitFor();
  await page.locator('#lanLobby .chip.lv[data-lv="0"]').click();
  await page.locator('#lanLobby .chip.room[data-room="0"]').click();
  await page.locator('#lanConfirm').click();
  await page.locator('#page-world.active #lanGame:not(.hidden)').waitFor({ timeout: 12000 });
  assert.equal(await page.locator('#lanBoard .cell').count(), 81);
  assert.equal(await page.locator('#lanProps .prop').count(), 0);
  await page.locator('.tab[data-tab="me"]').click();
  await page.locator('.tab[data-tab="world"]').click();
  await page.locator('#lanGame:not(.hidden)').waitFor();
  await page.screenshot({ path: path.join(artifacts, 'world-game-mobile.png'), animations: 'disabled' });
  await page.locator('#lanExit').click();
  await page.getByRole('button', { name: '认输退出', exact: true }).click();
  await page.locator('#lanMatch').waitFor();
  const user = await currentUser(page);
  assert.equal(user.gamesPlayed, 1);
  assert.equal(user.history[0].scope, 'world');
  assert.equal(user.history[0].vs, 'ai');
  await page.locator('#lanMatch').click();
  await page.locator('#lanConfirm').waitFor();
  await page.locator('#lanLeave').click();
  await page.locator('#lanMatch').waitFor();
  await page.locator('.tab[data-tab="me"]').click();
  await page.locator('#meHelpBtn').click();
  assert.doesNotMatch(await page.locator('#page-me').innerText(), /局域网/);
  await page.locator('.tab[data-tab="shop"]').click();
  assert.doesNotMatch(await page.locator('#page-shop').innerText(), /局域网/);
});

test('world human battle matches two browsers and keeps room settings, props, progress and results', { timeout: 60000 }, async t => {
  const { newContext, page, service } = await fixture(t);
  await register(page, service.base, '世界玩家甲');
  const other = await newContext({ viewport: { width: 393, height: 852 } });
  const second = await other.newPage();
  await register(second, service.base, '世界玩家乙');
  for (const p of [page, second]) {
    await p.locator('.tab[data-tab="world"]').click();
    await p.locator('#lanLobby [data-vs="human"]').click();
    await p.locator('#lanMatch').click();
  }
  await Promise.all([page.locator('#lanConfirm').waitFor(), second.locator('#lanConfirm').waitFor()]);
  assert.match(await page.locator('#lanLobby .vs-player.p2').innerText(), /世界玩家乙/);
  assert.match(await second.locator('#lanLobby .vs-player.p2').innerText(), /世界玩家甲/);
  await page.locator('#lanLobby .chip.lv[data-lv="0"]').click();
  await second.locator('#lanLobby .chip.lv.on[data-lv="0"]').waitFor();
  await page.locator('#lanLobby .chip.plim[data-plim="3"]').click();
  await second.locator('#lanLobby .chip.plim.on[data-plim="3"]').waitFor();
  await page.locator('#lanConfirm').click();
  await second.locator('#lanConfirm').click();
  for (const p of [page, second]) {
    await p.locator('#page-world.active #lanGame:not(.hidden)').waitFor({ timeout: 12000 });
    assert.equal(await p.locator('#lanBoard .cell').count(), 81);
    assert.equal(await p.locator('#lanProps .prop').count(), 9);
  }
  const initialProgress = await page.locator('#lanMyPct').innerText();
  await page.locator('#lanProps [data-prop="hint"]').click();
  await page.waitForFunction(before => document.querySelector('#lanMyPct').textContent !== before, initialProgress);
  const nextProgress = await page.locator('#lanMyPct').innerText();
  await second.waitForFunction(progress => document.querySelector('#lanOppPct').textContent === progress, nextProgress);
  await page.locator('#lanProps [data-prop="smokeS"]').click();
  await second.locator('#lanBoard .cell.smoke').first().waitFor();
  await page.locator('#lanEmoteBtn').click();
  await page.locator('#lanEmotes [data-emo="0"]').click();
  await second.locator('#lanVs .emote-bubble').first().waitFor();
  await second.screenshot({ path: path.join(artifacts, 'world-human-mobile.png'), animations: 'disabled' });
  await page.locator('#lanExit').click();
  await page.getByRole('button', { name: '认输退出', exact: true }).click();
  await second.getByRole('button', { name: '返回大厅', exact: true }).waitFor({ timeout: 12000 });
  const [a, b] = await Promise.all([currentUser(page), currentUser(second)]);
  assert.equal(a.gamesPlayed, 1);
  assert.equal(a.history[0].scope, 'world');
  assert.equal(a.history[0].vs, 'human');
  assert.equal(a.history[0].result, 'quit');
  assert.equal(a.coins, 75);
  assert.equal(b.gamesPlayed, 1);
  assert.equal(b.wins, 1);
  assert.equal(b.history[0].scope, 'world');
  assert.equal(b.history[0].result, 'win');
  await second.getByRole('button', { name: '返回大厅', exact: true }).click();
  await second.locator('#lanMatch').waitFor();
});

test('legacy HTML export hashes the password and JSON import transfers the inventory and peak save', { timeout: 45000 }, async t => {
  const { page, context, service } = await fixture(t);
  const grid = Array.from({ length: 9 }, () => Array(9).fill(0));
  const notes = Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => []));
  const legacy = { id: 'usr_browser_legacy', username: '旧版账号', isGuest: false, password: 'old-pass', coins: 456, items: { shield: 3 }, expLevel: 1 };
  const payload = { format: 'sudoku-world-legacy', version: 1, users: [legacy], peakSaves: { [legacy.id]: { levelIdx: 0, board: grid, solution: grid, initial: grid, notes, seconds: 36, errors: 0, hints: 3 } } };
  const oldPage = await context.newPage();
  await oldPage.addInitScript(({ users, peakSaves }) => {
    localStorage.setItem('sudoku_world_users', JSON.stringify(users));
    for (const [id, save] of Object.entries(peakSaves)) localStorage.setItem('peak_save_' + id, JSON.stringify(save));
  }, payload);
  await oldPage.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  const downloading = oldPage.waitForEvent('download');
  await oldPage.locator('#export').click();
  const exported = JSON.parse(fs.readFileSync(await (await downloading).path(), 'utf8'));
  assert.equal(exported.users[0].password, undefined);
  assert.equal(exported.users[0].passwordHash, crypto.pbkdf2Sync('old-pass', Buffer.from(exported.users[0].passwordSalt, 'hex'), 160000, 32, 'sha256').toString('hex'));
  await oldPage.close();
  await page.goto(service.base);
  await page.locator('.react-auth input[type="file"]').setInputFiles({ name: 'legacy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
  await page.getByText('已读取 1 个旧账号。请使用旧昵称和密码登录完成迁移。', { exact: true }).waitFor();
  await page.getByRole('textbox', { name: '昵称', exact: true }).fill(legacy.username);
  await page.getByLabel('密码', { exact: true }).fill('old-pass');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.locator('#page-me.active').waitFor();
  const user = await currentUser(page);
  assert.equal(user.coins, 456);
  assert.equal(user.items.shield, 3);
  assert.equal(user.peakSave.seconds, 36);
  await page.locator('#meContinue').click();
  await page.locator('#peakGame:not(.hidden)').waitFor();
  assert.equal(await page.locator('#peakBoard .cell').count(), 81);
});

test('same-origin legacy guest data migrates to the database without reusing a public guest id', { timeout: 45000 }, async t => {
  const { page, service } = await fixture(t);
  await page.addInitScript(() => {
    if (localStorage.getItem('sudoku_world_session')) return;
    localStorage.setItem('sudoku_world_users', JSON.stringify([{ id: 'guest_original', username: '游客_1234', isGuest: true, coins: 234, completedCount: [1, 0, 0, 0, 0, 0, 0] }]));
    localStorage.setItem('sudoku_world_current', 'guest_original');
    localStorage.setItem('sudoku_world_guest', 'guest_original');
  });
  await page.goto(service.base);
  await page.locator('#page-peak.active').waitFor();
  const user = await currentUser(page);
  assert.equal(user.isGuest, true);
  assert.equal(user.coins, 234);
  assert.equal(user.completedCount[0], 1);
  assert.notEqual(user.id, 'guest_original');
  assert.equal(await page.evaluate(() => localStorage.getItem('sudoku_world_users')), null);
});

test('a stale page reports a conflict instead of overwriting another device inventory', { timeout: 45000 }, async t => {
  const { newContext, page, service } = await fixture(t);
  await register(page, service.base, '冲突账号');
  await currentUser(page);
  const other = await newContext();
  const second = await other.newPage();
  await login(second, service.base, '冲突账号');
  await second.locator('#page-me.active').waitFor();
  await second.locator('.tab[data-tab="shop"]').click();
  await second.locator('[data-buy="shield"][data-n="1"]').click();
  assert.equal((await currentUser(second)).items.shield, 1);
  await page.locator('.tab[data-tab="shop"]').click();
  await page.locator('[data-buy="hint"][data-n="1"]').click();
  await page.locator('.save-warning').filter({ hasText: '账号资料已在其他页面更新' }).waitFor();
  const latest = await currentUser(second);
  assert.equal(latest.items.shield, 1);
  assert.equal(latest.items.hint, 0);
});

test('an offline purchase retries after reconnection and reaches SQLite', { timeout: 45000 }, async t => {
  const { page, context, service } = await fixture(t);
  await register(page, service.base, '断网恢复');
  await currentUser(page);
  await page.locator('.tab[data-tab="shop"]').click();
  await context.setOffline(true);
  await page.locator('[data-buy="hint"][data-n="1"]').click();
  await page.locator('.save-warning').waitFor();
  await context.setOffline(false);
  await page.locator('.save-warning').waitFor({ state: 'hidden', timeout: 12000 });
  const user = await currentUser(page);
  assert.equal(user.items.hint, 1);
  assert.equal(user.coins, 85);
});

test('a legacy guest exported as JSON can explicitly migrate without a password', { timeout: 45000 }, async t => {
  const { page, service } = await fixture(t);
  await page.goto(service.base);
  const payload = { format: 'sudoku-world-legacy', users: [{ id: 'guest_from_file', username: '游客_5678', isGuest: true, coins: 125, completedCount: [2, 0, 0, 0, 0, 0, 0] }] };
  await page.locator('.react-auth input[type="file"]').setInputFiles({ name: 'guest.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
  await page.getByRole('button', { name: '迁移游客「游客_5678」的进度', exact: true }).click();
  await page.locator('#page-peak.active').waitFor();
  const user = await currentUser(page);
  assert.equal(user.isGuest, true);
  assert.equal(user.coins, 125);
  assert.equal(user.completedCount[0], 2);
});
