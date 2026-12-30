'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GameDatabase } = require('../backend/database.cjs');
const { AdminStore } = require('../backend/admin.cjs');
const { createApi } = require('../backend/api.cjs');

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sudoku-admin-test-'));
  const filename = path.join(dir, 'test.sqlite'), database = new GameDatabase(filename), disabled = [];
  const server = http.createServer(createApi({ database, onUserDisabled: id => disabled.push(id) }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  async function call(route, method = 'GET', body, token, extraHeaders) {
    if (extraHeaders?.Host) return new Promise((resolve, reject) => {
      const req = http.request(base + route, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders } }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); } catch (e) { reject(e); } });
      });
      req.on('error', reject); req.end(body ? JSON.stringify(body) : undefined);
    });
    const response = await fetch(base + route, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...extraHeaders }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  }
  const setup = () => call('/api/admin/setup', 'POST', { username: '站长', password: 'admin-test-password' });
  const register = name => call('/api/auth/register', 'POST', { username: name, password: 'player-password' });
  t.after(async () => { await new Promise(resolve => server.close(resolve)); database.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { call, setup, register, database, filename, disabled };
}

test('admin bootstrap is one-time, rejects cross-site writes and separates administrator and player sessions', async t => {
  const { call, setup, register, database } = await fixture(t);
  assert.deepEqual((await call('/api/admin/bootstrap')).data, { initialized: false, canSetup: true });
  assert.equal((await call('/api/admin/bootstrap', 'GET', undefined, undefined, { Host: 'unrelated.example' })).data.canSetup, false);
  assert.equal((await call('/api/admin/setup', 'POST', { username: 'bad-host', password: 'valid-password' }, undefined, { Host: 'unrelated.example' })).status, 403);
  assert.equal((await call('/api/admin/setup', 'POST', { username: 'admin', password: 'short' })).status, 400);
  assert.equal((await call('/api/admin/setup', 'POST', { username: 'admin', password: 'valid-password' }, undefined, { Origin: 'https://unrelated.example' })).status, 403);
  assert.equal((await call('/api/admin/setup', 'POST', { username: 'admin', password: 'valid-password' }, undefined, { Origin: 'null' })).status, 403);
  const first = await setup();
  assert.equal(first.status, 200);
  assert.equal(first.data.admin.username, '站长');
  assert.equal(first.data.catalog.length, 9);
  assert.equal(first.data.admin.password_hash, undefined);
  assert.equal((await setup()).status, 409);
  const player = await register('普通玩家');
  assert.equal((await call('/api/admin/users', 'GET', undefined, player.data.token)).status, 401);
  assert.equal((await call('/api/me', 'GET', undefined, first.data.token)).status, 401);
  assert.equal((await call('/api/admin/users')).status, 401);
  assert.equal((await call('/api/admin/login', 'POST', { username: '站长', password: 'wrong' })).status, 401);
  const login = await call('/api/admin/login', 'POST', { username: '站长', password: 'admin-test-password' });
  assert.equal(login.status, 200);
  assert.equal((await call('/api/admin/session', 'GET', undefined, login.data.token)).data.admin.username, '站长');
  assert.equal((await call('/api/admin/session', 'DELETE', undefined, login.data.token)).status, 200);
  assert.equal((await call('/api/admin/session', 'GET', undefined, login.data.token)).status, 401);
  const secret = database.db.prepare('SELECT * FROM administrators').get();
  assert.equal(secret.password_hash.length, 128);
  assert.notEqual(secret.password_hash, 'admin-test-password');
});

test('currency and item grants use atomic additions, convert units, persist audit records and resist stale clients', async t => {
  const { call, setup, register, database, filename } = await fixture(t);
  const admin = (await setup()).data, player = (await register('礼物玩家')).data;
  let user = (await call('/api/admin/users/' + player.user.id, 'GET', undefined, admin.token)).data.user;
  const mutate = (action, body) => call('/api/admin/users/' + user.id + '/' + action, 'POST', { ...body, version: user.version }, admin.token);
  user = (await mutate('currency', { amount: 2, unit: 'gold', reason: '活动奖励' })).data.user;
  assert.equal(user.coins, 20100);
  user = (await mutate('currency', { amount: 3, unit: 'silver' })).data.user;
  user = (await mutate('currency', { amount: 7, unit: 'copper' })).data.user;
  assert.equal(user.coins, 20407);
  user = (await mutate('items', { item: 'hint', amount: 5, reason: '补发道具' })).data.user;
  assert.equal(user.items.hint, 5);
  const current = (await call('/api/me', 'GET', undefined, player.token)).data.user;
  assert.equal(current.coins, 20407);
  assert.equal(current.items.hint, 5);
  assert.equal((await call('/api/me', 'PUT', { user: { ...player.user, coins: 1 } }, player.token)).status, 409);
  user = (await mutate('profile', { username: '新的昵称' })).data.user;
  assert.equal(user.username, '新的昵称');
  assert.equal((await call('/api/auth/login', 'POST', { username: '新的昵称', password: 'player-password' })).status, 200);
  const audit = (await call('/api/admin/audit?userId=' + user.id, 'GET', undefined, admin.token)).data;
  assert.equal(audit.total, 5);
  assert.equal(audit.records[0].action, 'profile');
  assert.equal(audit.records[4].detail.before, 100);
  assert.equal(audit.records[4].detail.after, 20100);
  assert.equal(audit.records[4].adminName, '站长');
  const reopened = new GameDatabase(filename);
  try {
    const store = new AdminStore(reopened);
    assert.equal(store.session(admin.token).username, '站长');
    assert.equal(store.user(reopened.findUser(user.id)).items.hint, 5);
    assert.equal(store.audit(new URLSearchParams()).total, 5);
  } finally { reopened.close(); }
  assert.equal(database.publicUser(database.findUser(user.id)).coins, 20407);
});

test('asset revocations convert units, reject overdrafts and races, persist at zero and block stale player saves', async t => {
  const { call, setup, register, filename } = await fixture(t);
  const admin = (await setup()).data, player = (await register('收回玩家')).data;
  const route = '/api/admin/users/' + player.user.id;
  let user = player.user;
  const mutate = (action, body, token = admin.token) => call(route + '/' + action, 'POST', { ...body, version: user.version }, token);
  user = (await mutate('currency', { unit: 'gold', amount: 2 })).data.user;
  user = (await mutate('items', { item: 'hint', amount: 5 })).data.user;
  const beforeRevoke = { ...user };
  assert.equal((await mutate('currency', { operation: 'revoke', unit: 'gold', amount: 1 }, player.token)).status, 401);
  for (const action of ['currency', 'items']) {
    const asset = action === 'currency' ? { unit: 'gold' } : { item: 'hint' };
    for (const amount of [0, -1, 1.5, '1']) assert.equal((await mutate(action, { ...asset, operation: 'revoke', amount })).status, 400);
    for (const operation of ['unknown', null, '']) assert.equal((await mutate(action, { ...asset, operation, amount: 1 })).status, 400);
  }
  assert.equal((await mutate('currency', { operation: 'revoke', unit: 'gold', amount: 3 })).status, 400);
  assert.equal((await mutate('items', { operation: 'revoke', item: 'hint', amount: 6 })).status, 400);
  assert.equal((await call(route, 'GET', undefined, admin.token)).data.user.version, user.version);
  assert.equal((await call('/api/admin/audit', 'GET', undefined, admin.token)).data.total, 2);
  user = (await mutate('currency', { operation: 'revoke', unit: 'gold', amount: 1, reason: '纠正金币' })).data.user;
  assert.equal(user.coins, 10100);
  user = (await mutate('currency', { operation: 'revoke', unit: 'silver', amount: 1 })).data.user;
  assert.equal(user.coins, 10000);
  user = (await mutate('currency', { operation: 'revoke', unit: 'copper', amount: 10000 })).data.user;
  assert.equal(user.coins, 0);
  assert.equal((await mutate('currency', { operation: 'revoke', unit: 'copper', amount: 1 })).status, 400);
  const races = await Promise.all([1, 2].map(() => mutate('items', { operation: 'revoke', item: 'hint', amount: 3, reason: '纠正道具' })));
  assert.deepEqual(races.map(r => r.status).sort(), [200, 409]);
  user = races.find(r => r.status === 200).data.user;
  assert.equal(user.items.hint, 2);
  const stale = await call('/api/me', 'PUT', { user: beforeRevoke }, player.token);
  assert.equal(stale.status, 409);
  user = (await mutate('items', { operation: 'revoke', item: 'hint', amount: 2 })).data.user;
  assert.equal(user.items.hint, 0);
  assert.equal((await mutate('items', { operation: 'revoke', item: 'hint', amount: 1 })).status, 400);
  const actual = (await call('/api/me', 'GET', undefined, player.token)).data.user;
  assert.equal(actual.coins, 0); assert.equal(actual.items.hint, 0);
  assert.match(actual.activities[0].text, /管理员收回 妙手/);
  const audit = (await call('/api/admin/audit?userId=' + user.id, 'GET', undefined, admin.token)).data;
  assert.equal(audit.total, 7);
  assert.equal(audit.records[0].detail.operation, 'revoke');
  assert.equal(audit.records[0].detail.before, 2); assert.equal(audit.records[0].detail.after, 0);
  assert.equal(audit.records[4].detail.unit, 'gold');
  assert.equal(audit.records[4].detail.before, 20100); assert.equal(audit.records[4].detail.after, 10100);
  assert.equal(audit.records[4].detail.reason, '纠正金币');
  const reopened = new GameDatabase(filename);
  try {
    const store = new AdminStore(reopened), saved = store.user(reopened.findUser(user.id));
    assert.equal(saved.coins, 0); assert.equal(saved.items.hint, 0);
    assert.equal(store.audit(new URLSearchParams()).total, 7);
  } finally { reopened.close(); }
});

test('disable immediately revokes sessions, blocks login and save, hides the leaderboard and can be reversed', async t => {
  const { call, setup, register, database, disabled } = await fixture(t);
  const admin = (await setup()).data, player = (await register('禁用玩家')).data;
  const route = '/api/admin/users/' + player.user.id + '/status';
  assert.equal((await call(route, 'POST', { version: player.user.version, disabled: true }, admin.token)).status, 400);
  const ban = await call(route, 'POST', { version: player.user.version, disabled: true, reason: '违规测试' }, admin.token);
  assert.equal(ban.status, 200);
  assert.equal(ban.data.user.isDisabled, true);
  assert.deepEqual(disabled, [player.user.id]);
  assert.equal((await call('/api/me', 'GET', undefined, player.token)).status, 401);
  assert.equal((await call('/api/me', 'PUT', { user: player.user }, player.token)).status, 401);
  assert.equal((await call('/api/auth/login', 'POST', { username: player.user.username, password: 'player-password' })).status, 403);
  assert.equal((await call('/api/leaderboard')).data.users.some(u => u.id === player.user.id), false);
  assert.throws(() => database.newSession(player.user.id), e => e.status === 403);
  const restore = await call(route, 'POST', { version: ban.data.user.version, disabled: false, reason: '复核通过' }, admin.token);
  assert.equal(restore.status, 200);
  assert.equal(restore.data.user.isDisabled, false);
  assert.equal((await call('/api/auth/login', 'POST', { username: player.user.username, password: 'player-password' })).status, 200);
  assert.equal((await call('/api/me', 'GET', undefined, player.token)).status, 401, 'old revoked session stays revoked after restoration');
});

test('invalid and racing grants never partially update balances or audit records; search and pagination are bounded', async t => {
  const { call, setup, register } = await fixture(t);
  const admin = (await setup()).data, player = (await register('边界玩家')).data;
  const route = '/api/admin/users/' + player.user.id;
  for (const amount of [0, -1, 1.5, '2', 100000001]) assert.equal((await call(route + '/currency', 'POST', { version: 1, amount, unit: 'gold' }, admin.token)).status, 400);
  assert.equal((await call(route + '/currency', 'POST', { version: 1, amount: 1, unit: '__proto__' }, admin.token)).status, 400);
  assert.equal((await call(route + '/items', 'POST', { version: 1, amount: 1, item: '__proto__' }, admin.token)).status, 400);
  assert.equal((await call(route + '/items', 'POST', { version: 1, amount: 1000001, item: 'hint' }, admin.token)).status, 400);
  assert.equal((await call(route + '/currency', 'POST', { version: 1, amount: 100000000, unit: 'gold' }, admin.token)).status, 400);
  const responses = await Promise.all([1, 2].map(() => call(route + '/currency', 'POST', { version: 1, amount: 10, unit: 'copper' }, admin.token)));
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  assert.equal((await call(route, 'GET', undefined, admin.token)).data.user.coins, 110);
  assert.equal((await call('/api/admin/audit', 'GET', undefined, admin.token)).data.total, 1);
  const list = (await call('/api/admin/users?search=' + encodeURIComponent('边界'), 'GET', undefined, admin.token)).data;
  assert.equal(list.total, 1); assert.equal(list.users[0].password_hash, undefined);
  assert.equal((await call('/api/admin/users?page=-1', 'GET', undefined, admin.token)).status, 400);
  assert.equal((await call('/api/admin/users?status=invalid', 'GET', undefined, admin.token)).status, 400);
});
