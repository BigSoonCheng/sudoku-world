'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { GameDatabase } = require('../backend/database.cjs');
const { startServer, connectSocket } = require('./helpers/server.cjs');

test('production server retains accounts across process restarts and authenticates live matches', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sudoku-server-test-'));
  const filename = path.join(dir, 'test.sqlite');
  let service;
  const sockets = [];
  t.after(async () => {
    sockets.forEach(socket => socket.ws.close());
    if (service) await service.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  service = await startServer(filename);
  async function call(route, method = 'GET', body, token) {
    const res = await fetch(service.base + route, {
      method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, data: await res.json() };
  }
  assert.equal((await call('/api/health')).data.database, 'sqlite');
  const index = await fetch(service.base + '/');
  if (fs.existsSync(path.join(__dirname, '..', 'dist', 'index.html'))) {
    assert.equal(index.status, 200);
    const gameHtml = await index.text();
    assert.match(gameHtml, /assets\//);
    assert.doesNotMatch(gameHtml, /管理后台/);
    const adminPage = await fetch(service.base + '/admin.html');
    assert.equal(adminPage.status, 200);
    const adminHtml = await adminPage.text();
    assert.match(adminHtml, /数独世界 · 管理后台/);
    assert.notEqual(gameHtml.match(/src="([^"]+\.js)"/)[1], adminHtml.match(/src="([^"]+\.js)"/)[1], 'game and admin have distinct script entries');
    for (const route of ['/admin', '/admin/', '/admin/users']) {
      const response = await fetch(service.base + route);
      assert.equal(response.status, 200);
      assert.equal(await response.text(), adminHtml, route + ' serves only the admin page');
    }
    const head = await fetch(service.base + '/admin.html', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  } else assert.equal(index.status, 503);
  const first = (await call('/api/auth/register', 'POST', { username: '重启账号', password: 'persist-pass' })).data;
  const updated = await call('/api/me', 'PUT', { user: { ...first.user, coins: 987, items: { hint: 4 } } }, first.token);
  assert.equal(updated.status, 200);
  const backupFile = path.join(dir, 'backup.sqlite');
  execFileSync(process.execPath, ['scripts/backup.cjs', backupFile], { cwd: path.join(__dirname, '..'), env: { ...process.env, SUDOKU_DB_PATH: filename }, windowsHide: true });
  const backup = new GameDatabase(backupFile);
  assert.equal(backup.publicUser(backup.findUser(first.user.id)).items.hint, 4);
  assert.equal(backup.db.pragma('integrity_check', { simple: true }), 'ok');
  backup.close();
  await service.stop();
  service = await startServer(filename);
  const restored = await call('/api/me', 'GET', undefined, first.token);
  assert.equal(restored.data.user.coins, 987);
  assert.equal(restored.data.user.items.hint, 4);
  const second = (await call('/api/auth/register', 'POST', { username: '实时对手', password: 'match-pass' })).data;
  const a = connectSocket(service.base, first.token), b = connectSocket(service.base, second.token);
  sockets.push(a, b);
  await Promise.all([a.ready, b.ready]);
  // 已移除的模式不能排队或匹配，旧客户端随后仍可进入世界对战。
  a.send({ t: 'queue', scope: 'lan', level: 1, rating: 1000 });
  b.send({ t: 'queue', scope: 'lan', level: 1, rating: 1000 });
  await Promise.all([assert.rejects(a.next('queued', 250)), assert.rejects(b.next('queued', 250))]);
  await Promise.all([assert.rejects(a.next('matched', 150)), assert.rejects(b.next('matched', 150))]);
  const emptyQueue = (await call('/health')).data;
  assert.equal(emptyQueue.waitingWorld, 0);
  assert.equal(Object.hasOwn(emptyQueue, 'waitingLan'), false);
  a.send({ t: 'queue', scope: 'world', name: '冒用昵称', level: 1, rating: 1000 });
  assert.equal((await a.next('queued')).scope, 'world');
  assert.equal((await call('/health')).data.waitingWorld, 1);
  a.send({ t: 'cancel' });
  a.send({ t: 'queue', scope: 'world', level: 1, rating: 1000 });
  assert.equal((await a.next('queued')).scope, 'world');
  assert.equal((await call('/health')).data.waitingWorld, 1, 'cancel and rejoin must not duplicate the player');
  b.send({ t: 'queue', scope: 'world', name: '伪造昵称', level: 1, rating: 1000 });
  const [ma, mb] = await Promise.all([a.next('matched'), b.next('matched')]);
  assert.equal(ma.scope, 'world');
  assert.equal(mb.scope, 'world');
  assert.equal((await call('/health')).data.waitingWorld, 0);
  assert.equal(ma.opp.name, second.user.username);
  assert.equal(mb.opp.name, first.user.username);
  a.send({ t: 'confirm' }); b.send({ t: 'confirm' });
  await Promise.all([a.next('start'), b.next('start')]);
  a.send({ t: 'progress', solved: 20 });
  assert.equal((await b.next('opp_progress')).solved, 20);
  a.send({ t: 'finish', seconds: 52 });
  assert.equal((await a.next('result')).outcome, 'win');
  assert.equal((await b.next('result')).outcome, 'lose');
  const guest = (await call('/api/auth/guest', 'POST', {})).data;
  const g = connectSocket(service.base, guest.token); sockets.push(g);
  await g.ready;
  g.send({ t: 'queue', scope: 'world', level: 1, rating: 1000 });
  const rejectedQueue = g.next('queued', 150).then(() => false, () => true);
  assert.equal(await rejectedQueue, true);
  const denied = connectSocket(service.base, 'invalid-session-token'); sockets.push(denied);
  await assert.rejects(denied.ready, /authentication/);
});
