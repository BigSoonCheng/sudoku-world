'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { GameDatabase } = require('../backend/database.cjs');
const { createApi } = require('../backend/api.cjs');

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sudoku-api-test-'));
  const filename = path.join(dir, 'test.sqlite');
  const database = new GameDatabase(filename);
  const api = createApi({ database });
  const server = http.createServer(api);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  async function call(route, method = 'GET', body, token) {
    const response = await fetch(base + route, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: response.status, data: await response.json() };
  }
  t.after(async () => { await new Promise(resolve => server.close(resolve)); database.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { database, filename, call };
}

test('accounts persist to SQLite; auth data is not exposed; private profiles require a session', async t => {
  const { filename, call } = await fixture(t);
  assert.equal((await call('/api/me')).status, 401);
  const created = await call('/api/auth/register', 'POST', { username: '测试一号', password: 'first-pass' });
  assert.equal(created.status, 201);
  assert.equal(created.data.user.coins, 100);
  assert.equal(created.data.user.passwordHash, undefined);
  assert.equal(created.data.user.passwordSalt, undefined);
  const token = created.data.token;
  const updated = await call('/api/me', 'PUT', { user: { ...created.data.user, coins: 240, items: { hint: 3 }, totalScore: 1234, avatar: { seed: 'tester1' } } }, token);
  assert.equal(updated.status, 200);
  assert.equal(updated.data.user.items.hint, 3);
  assert.equal(updated.data.user.coins, 240);
  const secondConnection = new GameDatabase(filename);
  assert.equal(secondConnection.publicUser(secondConnection.findUser(created.data.user.id)).coins, 240);
  secondConnection.close();
  const loggedIn = await call('/api/auth/login', 'POST', { username: '测试一号', password: 'first-pass' });
  assert.equal(loggedIn.status, 200);
  assert.equal(loggedIn.data.user.totalScore, 1234);
  assert.equal((await call('/api/auth/login', 'POST', { username: '测试一号', password: 'wrong' })).status, 401);
  const board = await call('/api/leaderboard');
  assert.equal(board.status, 200);
  assert.equal(board.data.users[0].coins, undefined);
  assert.equal(board.data.users[0].items, undefined);
  assert.equal(board.data.users[0].passwordHash, undefined);
  assert.equal(board.data.users[0].totalScore, 1234);
});

test('profile versions prevent silent data loss; identity and passwords cannot be overwritten', async t => {
  const { call } = await fixture(t);
  const first = await call('/api/auth/register', 'POST', { username: 'VersionUser', password: 'test-pass' });
  const a = first.data.user;
  const saved = await call('/api/me', 'PUT', { user: { ...a, id: 'someone_else', username: 'changed', password: 'injected', coins: 123 } }, first.data.token);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.user.id, a.id);
  assert.equal(saved.data.user.username, 'VersionUser');
  assert.equal(saved.data.user.password, undefined);
  assert.equal((await call('/api/me', 'PUT', { user: a }, first.data.token)).status, 409);
  assert.equal((await call('/api/me', 'PUT', { user: { ...saved.data.user, coins: -5 } }, first.data.token)).status, 400);
  assert.equal((await call('/api/me', 'PUT', { user: { coins: 2 } }, first.data.token)).status, 400);
  assert.equal((await call('/api/me', 'GET', undefined, first.data.token)).data.user.coins, 123);
});

test('legacy PBKDF2 accounts migrate only after their password is verified, including the peak save', async t => {
  const { call, database } = await fixture(t);
  const salt = crypto.randomBytes(16).toString('hex');
  const password = 'legacy-pass';
  const passwordHash = crypto.pbkdf2Sync(password, Buffer.from(salt, 'hex'), 160000, 32, 'sha256').toString('hex');
  const legacy = { id: 'usr_legacy_12345', username: '迁移用户', isGuest: false, passwordSalt: salt, passwordHash, coins: 777, totalScore: 900, items: { hint: 7 } };
  const grid = Array.from({ length: 9 }, () => Array(9).fill(0));
  const peakSave = { levelIdx: 2, board: grid, initial: grid, solution: grid, seconds: 91, errors: 0 };
  assert.equal((await call('/api/auth/migrate-login', 'POST', { user: legacy, password: 'wrong' })).status, 401);
  const imported = await call('/api/auth/migrate-login', 'POST', { user: legacy, password, peakSave });
  assert.equal(imported.status, 201);
  assert.equal(imported.data.user.coins, 777);
  assert.equal(imported.data.user.items.hint, 7);
  assert.equal(imported.data.user.peakSave.seconds, 91);
  assert.equal(database.findByUsername(legacy.username).password_hash.length, 128);
  assert.equal((await call('/api/auth/migrate-login', 'POST', { user: legacy, password })).status, 409);
  assert.equal((await call('/api/auth/login', 'POST', { username: legacy.username, password })).status, 200);
});

test('password changes revoke old sessions and survive restart', async t => {
  const { call, database } = await fixture(t);
  const { data } = await call('/api/auth/register', 'POST', { username: '改密用户', password: 'old-pass' });
  const oldHash = database.findUser(data.user.id).password_hash;
  assert.equal((await call('/api/auth/password', 'POST', { oldPassword: 'bad', newPassword: 'new-pass' }, data.token)).status, 401);
  const changed = await call('/api/auth/password', 'POST', { oldPassword: 'old-pass', newPassword: 'new-pass' }, data.token);
  assert.equal(changed.status, 200);
  assert.throws(() => database.newSession(data.user.id, oldHash), error => error.status === 401);
  assert.equal((await call('/api/session', 'GET', undefined, data.token)).status, 401);
  assert.equal((await call('/api/session', 'GET', undefined, changed.data.token)).status, 200);
  assert.equal((await call('/api/auth/login', 'POST', { username: '改密用户', password: 'old-pass' })).status, 401);
  assert.equal((await call('/api/auth/login', 'POST', { username: '改密用户', password: 'new-pass' })).status, 200);
  assert.equal((await call('/api/session', 'DELETE', undefined, changed.data.token)).status, 200);
  assert.equal((await call('/api/session', 'GET', undefined, changed.data.token)).status, 401);
});

test('JSON request bodies must be objects', async t => {
  const { call } = await fixture(t);
  assert.equal((await call('/api/auth/register', 'POST', [])).status, 400);
  assert.equal((await call('/api/auth/register', 'POST', { username: 123, password: 'test-pass' })).status, 400);
});

test('guest ids cannot be used to access another guest; canonical duplicate usernames are rejected', async t => {
  const { call } = await fixture(t);
  const one = await call('/api/auth/guest', 'POST', {});
  const two = await call('/api/auth/guest', 'POST', { user: { ...one.data.user, isGuest: true } });
  assert.equal(one.status, 201);
  assert.equal(two.status, 201);
  assert.notEqual(one.data.user.id, two.data.user.id);
  assert.equal((await call('/api/auth/register', 'POST', { username: 'CaseUser', password: 'test-pass' })).status, 201);
  assert.equal((await call('/api/auth/register', 'POST', { username: 'caseuser', password: 'test-pass' })).status, 409);
});

test('a rejected legacy save never leaves a partially imported account', async t => {
  const { call, database } = await fixture(t);
  const user = { id: 'usr_legacy_atomic', username: '完整迁移', isGuest: false, password: 'legacy-pass', coins: 321 };
  const rejected = await call('/api/auth/migrate-login', 'POST', { user, password: 'legacy-pass', peakSave: { board: [] } });
  assert.equal(rejected.status, 400);
  assert.equal(database.findByUsername(user.username), null);
  const accepted = await call('/api/auth/migrate-login', 'POST', { user, password: 'legacy-pass' });
  assert.equal(accepted.status, 201);
  assert.equal(accepted.data.user.coins, 321);
  const guestBefore = database.db.prepare('SELECT count(*) AS n FROM users WHERE is_guest = 1').get().n;
  assert.equal((await call('/api/auth/guest', 'POST', { peakSave: { board: [] } })).status, 400);
  assert.equal(database.db.prepare('SELECT count(*) AS n FROM users WHERE is_guest = 1').get().n, guestBefore);
});
