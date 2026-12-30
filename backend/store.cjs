'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 30;
const PROFILE_FIELDS = [
  'totalScore', 'gamesPlayed', 'wins', 'bestScore', 'expLevel', 'totalTime', 'coins',
  'activities', 'lastLogin', 'completedCount', 'highScores', 'bestTimes', 'rating', 'history',
  'signin', 'daily', 'bought', 'avatar', 'pets', 'petActive', 'food', 'items', 'peakSave'
];

function invalid(message) { const err = new Error(message); err.status = 400; throw err; }
function safeInt(value, fallback = 0, max = 1000000000000) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 0 || value > max) invalid('游戏数据中的数值无效');
  return value;
}
function record(value, fallback = {}) {
  if (value === undefined) return fallback;
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('游戏数据格式无效');
  return value;
}
const ITEM_KEYS = ['smokeS', 'smokeM', 'smokeL', 'swap', 'peek', 'freeze', 'shield', 'cleanse', 'hint'];

function usernameKey(name) { return name.normalize('NFKC').trim().toLocaleLowerCase('en-US'); }
function tokenHash(token) { return crypto.createHash('sha256').update(token).digest('hex'); }
function safeProfile(input, id, username, isGuest) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const result = { id, username, isGuest };
  for (const key of PROFILE_FIELDS) if (Object.hasOwn(source, key)) result[key] = source[key];
  for (const key of ['totalScore', 'gamesPlayed', 'wins', 'bestScore', 'totalTime']) result[key] = safeInt(result[key]);
  result.expLevel = safeInt(result.expLevel, 0, 3);
  result.coins = safeInt(result.coins, 100);
  result.rating = safeInt(result.rating, 1000, 1000000);
  for (const key of ['completedCount', 'highScores', 'bestTimes']) {
    const list = result[key] === undefined ? Array(7).fill(0) : result[key];
    if (!Array.isArray(list) || list.length !== 7) invalid('难度进度格式无效');
    result[key] = list.map(value => safeInt(value));
  }
  const inventory = record(result.items), food = record(result.food);
  result.items = Object.fromEntries(ITEM_KEYS.map(key => [key, safeInt(inventory[key], 0, 1000000000)]));
  result.food = Object.fromEntries(['biscuit', 'meat', 'fruit'].map(key => [key, safeInt(food[key], 0, 1000000000)]));
  for (const key of ['activities', 'history']) {
    if (result[key] === undefined) result[key] = [];
    if (!Array.isArray(result[key]) || result[key].length > 100) invalid('游戏记录格式无效');
    result[key] = result[key].slice(0, 20);
  }
  result.signin = record(result.signin, { last: '', streak: 0 });
  result.daily = record(result.daily, { date: '', prog: {}, claimed: {} });
  result.bought = record(result.bought);
  result.pets = record(result.pets);
  if (Object.keys(result.pets).length > 20) invalid('宠物资料过大');
  for (const pet of Object.values(result.pets)) {
    record(pet);
    safeInt(pet.lv, 1, 10); safeInt(pet.exp); record(pet.fed, { d: '', n: 0 });
  }
  if (result.avatar !== undefined && result.avatar !== null) {
    const av = record(result.avatar);
    if (av.img && (typeof av.img !== 'string' || av.img.length > 250000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(av.img))) invalid('头像图片格式无效');
    if (av.seed && (typeof av.seed !== 'string' || !/^[a-z0-9]{1,16}$/i.test(av.seed))) invalid('头像标识无效');
    result.avatar = av.img ? { img: av.img } : av.seed ? { seed: av.seed } : null;
  }
  if (result.peakSave !== undefined && result.peakSave !== null) {
    const save = record(result.peakSave);
    safeInt(save.levelIdx, 0, 6);
    const grid = list => Array.isArray(list) && list.length === 9 && list.every(row => Array.isArray(row) && row.length === 9 && row.every(n => Number.isInteger(n) && n >= 0 && n <= 9));
    if (!grid(save.board) || !grid(save.solution) || !grid(save.initial)) invalid('个人巅峰存档无效');
    safeInt(save.seconds, 0, 31536000); safeInt(save.errors, 0, 1000000);
  }
  return result;
}
function passwordValid(password) { return typeof password === 'string' && password.length >= 1 && password.length <= 256; }
async function makePasswordHash(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = await scrypt(password, Buffer.from(salt, 'hex'), 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return { salt, hash: derived.toString('hex') };
}
async function verifyPassword(password, salt, expected) {
  if (!passwordValid(password) || typeof salt !== 'string' || !/^[0-9a-f]{32}$/i.test(salt) || typeof expected !== 'string' || !/^[0-9a-f]{128}$/i.test(expected)) return false;
  const { hash } = await makePasswordHash(password, salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(expected, 'hex'));
}
function verifyLegacyPassword(password, user) {
  if (!passwordValid(password) || !user || user.isGuest) return false;
  if (typeof user.password === 'string' && user.password) {
    const supplied = Buffer.from(password), expected = Buffer.from(user.password);
    return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
  }
  const salt = user.passwordSalt, expected = user.passwordHash;
  if (typeof salt !== 'string' || !/^[0-9a-f]{32}$/i.test(salt) || typeof expected !== 'string' || !/^[0-9a-f]{64}$/i.test(expected)) return false;
  const actual = crypto.pbkdf2Sync(password, Buffer.from(salt, 'hex'), 160000, 32, 'sha256');
  return crypto.timingSafeEqual(actual, Buffer.from(expected, 'hex'));
}

class GameStore {
  constructor(adapter) {
    this.db = adapter;
    this.db.exec([
      'CREATE TABLE IF NOT EXISTS users (',
      'id TEXT PRIMARY KEY, username TEXT NOT NULL, username_key TEXT UNIQUE,',
      'is_guest INTEGER NOT NULL DEFAULT 0, password_salt TEXT, password_hash TEXT,',
      'data_json TEXT NOT NULL, total_score INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1,',
      'created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);',
      'CREATE INDEX IF NOT EXISTS users_leaderboard ON users(is_guest, total_score DESC, updated_at ASC);',
      'CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY,',
      'user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL,',
      'created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);',
      'CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);'
    ].join('\n'));
    const columns = this.db.prepare('PRAGMA table_info(users)').all().map(row => row.name);
    if (!columns.includes('username_key')) this.db.exec('ALTER TABLE users ADD COLUMN username_key TEXT');
    if (!columns.includes('is_disabled')) this.db.exec('ALTER TABLE users ADD COLUMN is_disabled INTEGER NOT NULL DEFAULT 0');
    if (!columns.includes('disabled_reason')) this.db.exec("ALTER TABLE users ADD COLUMN disabled_reason TEXT NOT NULL DEFAULT ''");
    const backfill = this.db.prepare('UPDATE users SET username_key = ? WHERE id = ?');
    for (const row of this.db.prepare('SELECT id, username FROM users WHERE username_key IS NULL').all()) backfill.run(usernameKey(row.username), row.id);
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  }
  publicUser(row) {
    if (!row) return null;
    const profile = safeProfile(JSON.parse(row.data_json), row.id, row.username, !!row.is_guest);
    return { ...profile, version: row.version };
  }
  findUser(id) { return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) || null; }
  findByUsername(name) { return this.db.prepare('SELECT * FROM users WHERE username_key = ? AND is_guest = 0').get(usernameKey(name)) || null; }
  leaderboard(limit = 50) {
    return this.db.prepare('SELECT id, username, total_score, data_json FROM users WHERE is_guest = 0 AND is_disabled = 0 ORDER BY total_score DESC, updated_at ASC LIMIT ?')
      .all(limit).map(row => {
        let avatar = null;
        try {
          const saved = JSON.parse(row.data_json).avatar;
          if (saved && typeof saved.seed === 'string' && /^[a-z0-9]{1,16}$/i.test(saved.seed)) avatar = { seed: saved.seed };
        } catch { /* malformed legacy avatar: omit it from the public board */ }
        return { id: row.id, username: row.username, totalScore: row.total_score, avatar, isGuest: false };
      });
  }
  insertUser({ id = 'usr_' + crypto.randomUUID().replaceAll('-', ''), username, isGuest, profile, credentials = null }) {
    const safe = safeProfile(profile, id, username, isGuest);
    this.db.prepare('INSERT INTO users (id, username, username_key, is_guest, password_salt, password_hash, data_json, total_score) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, username, isGuest ? null : usernameKey(username), isGuest ? 1 : 0,
        credentials ? credentials.salt : null, credentials ? credentials.hash : null, JSON.stringify(safe), safe.totalScore);
    return this.findUser(id);
  }
  newSession(userId, expectedPasswordHash) {
    const token = crypto.randomBytes(32).toString('base64url');
    return this.db.transaction(() => {
      const current = this.findUser(userId);
      if (current?.is_disabled) { const error = new Error('该账号已被禁用，请联系管理员'); error.status = 403; throw error; }
      if (!current || (expectedPasswordHash !== undefined && current.password_hash !== expectedPasswordHash)) {
        const error = new Error('密码已更新，请重新登录'); error.status = 401; throw error;
      }
      this.db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
        .run(tokenHash(token), userId, Date.now() + SESSION_DAYS * 86400000);
      return token;
    })();
  }
  resolveSession(token) {
    if (typeof token !== 'string' || token.length < 32 || token.length > 128) return null;
    return this.db.prepare('SELECT users.* FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND users.is_disabled = 0')
      .get(tokenHash(token), Date.now()) || null;
  }
  register(username, credentials, profile) {
    return this.db.transaction(() => this.insertUser({ username, isGuest: false, profile, credentials }))();
  }
  createGuest(profile = {}) {
    // A caller cannot recover an existing guest by guessing a public user id.
    return this.insertUser({ username: '游客_' + crypto.randomInt(1000, 10000), isGuest: true, profile });
  }
  async migrateLegacy(user, password, peakSave) {
    const username = user && typeof user.username === 'string' ? user.username.normalize('NFKC').trim() : '';
    if (!user || user.isGuest !== false || !username || username.length > 12 || username.startsWith('游客_')) {
      const error = new Error('旧账号资料无效'); error.status = 400; throw error;
    }
    if (this.findByUsername(user.username)) { const error = new Error('该账号已在数据库中，请直接登录'); error.status = 409; throw error; }
    if (!verifyLegacyPassword(password, user)) { const error = new Error('旧账号密码不正确，无法迁移资料'); error.status = 401; throw error; }
    const id = typeof user.id === 'string' && /^usr_[a-z0-9_-]{6,48}$/i.test(user.id) && !this.findUser(user.id)
      ? user.id : 'usr_' + crypto.randomUUID().replaceAll('-', '');
    const credentials = await makePasswordHash(password);
    const profile = { ...user, ...(peakSave == null ? {} : { peakSave }) };
    return this.insertUser({ id, username, isGuest: false, credentials, profile });
  }
  saveProfile(userId, input, expectedVersion) {
    const row = this.findUser(userId);
    if (!row) return null;
    if (row.is_disabled) { const error = new Error('该账号已被禁用，请联系管理员'); error.status = 403; throw error; }
    if (expectedVersion !== undefined && expectedVersion !== row.version) {
      const conflict = new Error('账号资料已在其他页面更新，请刷新后继续'); conflict.status = 409; throw conflict;
    }
    const profile = safeProfile(input, row.id, row.username, !!row.is_guest);
    const saved = this.db.prepare('UPDATE users SET data_json = ?, total_score = ?, version = version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND version = ?')
      .run(JSON.stringify(profile), profile.totalScore, userId, row.version);
    if (!saved.changes) { const error = new Error('账号资料已在其他页面更新，请刷新后继续'); error.status = 409; throw error; }
    return this.findUser(userId);
  }
  async changePassword(userId, oldPassword, newPassword) {
    const user = this.findUser(userId);
    if (!user || user.is_guest || user.is_disabled) { const error = new Error('该账号不能修改密码'); error.status = 403; throw error; }
    if (!await verifyPassword(oldPassword, user.password_salt, user.password_hash)) { const error = new Error('当前密码不正确'); error.status = 401; throw error; }
    if (!passwordValid(newPassword) || newPassword === oldPassword) { const error = new Error('新密码无效'); error.status = 400; throw error; }
    const next = await makePasswordHash(newPassword);
    this.db.transaction(() => {
      const changed = this.db.prepare('UPDATE users SET password_salt = ?, password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND password_hash = ? AND is_disabled = 0').run(next.salt, next.hash, userId, user.password_hash);
      if (!changed.changes) { const error = new Error('密码已在其他页面更新，请重新登录'); error.status = 409; throw error; }
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    })();
    return next;
  }
  revokeSession(token) { if (token) this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token)); }
  close() { this.db.close(); }
}

module.exports = { GameStore, makePasswordHash, passwordValid, verifyPassword, verifyLegacyPassword, safeProfile };
