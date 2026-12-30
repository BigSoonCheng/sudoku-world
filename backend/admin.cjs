'use strict';
const crypto = require('node:crypto');
const { makePasswordHash, verifyPassword, safeProfile } = require('./store.cjs');
const CATALOG = [
  ['smokeS', '小烟雾弹', '💨'], ['smokeM', '中型烟雾弹', '🌫️'], ['smokeL', '大型烟雾弹', '☁️'],
  ['swap', '斗转星移', '🌀'], ['peek', '开天眼', '👁️'], ['freeze', '冰冻', '❄️'],
  ['shield', '防护罩', '🛡️'], ['cleanse', '净化', '✨'], ['hint', '妙手', '🎯']
].map(([key, name, icon]) => ({ key, name, icon }));
const UNITS = { copper: { name: '铜板', factor: 1 }, silver: { name: '银币', factor: 100 }, gold: { name: '金币', factor: 10000 } };
const fail = (status, message) => Object.assign(new Error(message), { status });
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
function loopback(req) {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return false;
  try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL('http://' + req.headers.host).hostname); }
  catch { return false; }
}
function integer(value, max, label) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw fail(400, label + '必须是 1–' + max + ' 之间的整数');
  return value;
}
function reasonOf(input) {
  if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.trim().length > 200)) throw fail(400, '操作说明最长 200 字');
  return (input.reason || '').trim();
}
function pageOf(value) {
  const number = Number(value || 1);
  return integer(number, 1000000, '页码');
}

class AdminStore {
  constructor(game) {
    this.game = game;
    this.db = game.db;
    this.db.exec([
      'CREATE TABLE IF NOT EXISTS administrators (id TEXT PRIMARY KEY, username TEXT NOT NULL, username_key TEXT NOT NULL UNIQUE, password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);',
      'CREATE TABLE IF NOT EXISTS admin_sessions (token_hash TEXT PRIMARY KEY, admin_id TEXT NOT NULL REFERENCES administrators(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);',
      'CREATE TABLE IF NOT EXISTS admin_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id TEXT NOT NULL, admin_name TEXT NOT NULL, user_id TEXT NOT NULL, user_name TEXT NOT NULL, action TEXT NOT NULL, detail_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);',
      'CREATE INDEX IF NOT EXISTS admin_audit_user ON admin_audit(user_id, id DESC);'
    ].join('\n'));
    this.db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').run(Date.now());
  }
  initialized() { return this.db.prepare('SELECT COUNT(*) AS count FROM administrators').get().count > 0; }
  session(token) {
    if (typeof token !== 'string' || token.length < 32 || token.length > 128) return null;
    return this.db.prepare('SELECT a.id, a.username FROM admin_sessions s JOIN administrators a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires_at>?').get(digest(token), Date.now()) || null;
  }
  issue(admin) {
    const token = crypto.randomBytes(32).toString('base64url');
    this.db.prepare('INSERT INTO admin_sessions(token_hash,admin_id,expires_at) VALUES(?,?,?)').run(digest(token), admin.id, Date.now() + 8 * 3600000);
    return { token, admin: { id: admin.id, username: admin.username }, catalog: CATALOG };
  }
  async setup(input) {
    if (this.initialized()) throw fail(409, '管理员已创建，请直接登录');
    const username = typeof input.username === 'string' ? input.username.normalize('NFKC').trim() : '';
    if (!username || username.length > 32) throw fail(400, '管理员账号需为 1–32 个字符');
    if (typeof input.password !== 'string' || input.password.length < 8 || input.password.length > 128) throw fail(400, '管理员密码需为 8–128 个字符');
    const credentials = await makePasswordHash(input.password);
    return this.db.transaction(() => {
      if (this.initialized()) throw fail(409, '管理员已创建，请直接登录');
      const admin = { id: crypto.randomUUID(), username };
      this.db.prepare('INSERT INTO administrators(id,username,username_key,password_salt,password_hash) VALUES(?,?,?,?,?)').run(admin.id, username, username.toLowerCase(), credentials.salt, credentials.hash);
      return this.issue(admin);
    })();
  }
  async login(input) {
    const name = typeof input.username === 'string' ? input.username.normalize('NFKC').trim().toLowerCase() : '';
    const admin = this.db.prepare('SELECT * FROM administrators WHERE username_key=?').get(name);
    if (!admin || !await verifyPassword(input.password, admin.password_salt, admin.password_hash)) throw fail(401, '管理员账号或密码不正确');
    return this.issue(admin);
  }
  revoke(token) { if (token) this.db.prepare('DELETE FROM admin_sessions WHERE token_hash=?').run(digest(token)); }
  user(row) {
    if (!row) throw fail(404, '用户不存在');
    const p = this.game.publicUser(row);
    return { id: p.id, username: p.username, isGuest: p.isGuest, isDisabled: !!row.is_disabled, disabledReason: row.disabled_reason,
      createdAt: row.created_at, updatedAt: row.updated_at, version: row.version, coins: p.coins, totalScore: p.totalScore,
      gamesPlayed: p.gamesPlayed, wins: p.wins, rating: p.rating, items: p.items, food: p.food, activities: p.activities };
  }
  users(params) {
    const search = (params.get('search') || '').normalize('NFKC').trim();
    if (search.length > 80) throw fail(400, '搜索内容过长');
    const status = params.get('status') || 'all', page = pageOf(params.get('page'));
    if (!['all', 'active', 'disabled'].includes(status)) throw fail(400, '账号状态无效');
    const where = ' WHERE (instr(lower(username),lower(@search))>0 OR instr(lower(id),lower(@search))>0)' + (status === 'all' ? '' : ' AND is_disabled=' + (status === 'disabled' ? '1' : '0'));
    const total = this.db.prepare('SELECT COUNT(*) AS n FROM users' + where).get({ search }).n;
    const users = this.db.prepare('SELECT * FROM users' + where + ' ORDER BY created_at DESC,id LIMIT 20 OFFSET @offset').all({ search, offset: (page - 1) * 20 }).map(row => this.user(row));
    const summary = this.db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(is_disabled=0),0) AS active, COALESCE(SUM(is_disabled=1),0) AS disabled, COALESCE(SUM(is_guest=0),0) AS registered FROM users').get();
    return { users, total, page, pageSize: 20, summary };
  }
  audit(params) {
    const page = pageOf(params.get('page')), userId = params.get('userId') || '';
    const where = userId ? ' WHERE user_id=@userId' : ' WHERE @userId=\'\'';
    const total = this.db.prepare('SELECT COUNT(*) AS n FROM admin_audit' + where).get({ userId }).n;
    const rows = this.db.prepare('SELECT * FROM admin_audit' + where + ' ORDER BY id DESC LIMIT 20 OFFSET @offset').all({ userId, offset: (page - 1) * 20 });
    return { records: rows.map(row => ({ id: row.id, adminName: row.admin_name, userId: row.user_id, username: row.user_name, action: row.action, detail: JSON.parse(row.detail_json), createdAt: row.created_at })), total, page, pageSize: 20 };
  }
  mutate(admin, id, action, input) {
    const reason = reasonOf(input);
    integer(input.version, Number.MAX_SAFE_INTEGER, '资料版本');
    return this.db.transaction(() => {
      const row = this.game.findUser(id);
      if (!row) throw fail(404, '用户不存在');
      if (row.version !== input.version) throw fail(409, '用户资料刚刚发生变化，请刷新用户资料后重试');
      const profile = this.game.publicUser(row);
      let detail = { reason }, text = '';
      const operation = input.operation === undefined ? 'grant' : input.operation;
      if (['currency', 'items'].includes(action) && !['grant', 'revoke'].includes(operation)) throw fail(400, '请选择有效的资产操作');
      const revoke = operation === 'revoke';
      if (action === 'currency') {
        const unit = UNITS[input.unit];
        if (!Object.hasOwn(UNITS, input.unit) || !unit) throw fail(400, '请选择有效的货币单位');
        const amount = integer(input.amount, 100000000, revoke ? '收回数量' : '发放数量'), copper = amount * unit.factor;
        if (revoke && copper > profile.coins) throw fail(400, '余额不足，无法收回指定数量的货币');
        const after = profile.coins + (revoke ? -copper : copper);
        if (after > 1000000000000) throw fail(400, '发放后余额超过上限');
        detail = { reason, operation, amount, unit: input.unit, copper, before: profile.coins, after };
        profile.coins = after;
        text = '管理员' + (revoke ? '收回 ' : '赠送 ') + amount + ' ' + unit.name;
      } else if (action === 'items') {
        const item = CATALOG.find(item => item.key === input.item);
        if (!item) throw fail(400, '请选择有效的道具');
        const amount = integer(input.amount, 1000000, revoke ? '收回数量' : '赠送数量'), before = profile.items[item.key] || 0;
        if (revoke && amount > before) throw fail(400, '道具数量不足，无法收回指定数量');
        const after = before + (revoke ? -amount : amount);
        if (after > 1000000000) throw fail(400, '赠送后道具数量超过上限');
        profile.items[item.key] = after;
        detail = { reason, operation, item: item.key, itemName: item.name, amount, before, after };
        text = '管理员' + (revoke ? '收回 ' : '赠送 ') + item.name + ' ×' + amount;
      } else if (action === 'status') {
        if (typeof input.disabled !== 'boolean') throw fail(400, '账号状态无效');
        if (input.disabled === !!row.is_disabled) throw fail(409, '账号状态已经变化，请刷新后重试');
        if (input.disabled && !reason) throw fail(400, '请填写禁用原因');
        detail = { reason, before: !!row.is_disabled, after: input.disabled };
        this.db.prepare('UPDATE users SET is_disabled=?,disabled_reason=? WHERE id=?').run(input.disabled ? 1 : 0, input.disabled ? reason : '', id);
        if (input.disabled) this.db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
        text = input.disabled ? '管理员已禁用账号' : '管理员已恢复账号';
      } else if (action === 'profile') {
        const username = typeof input.username === 'string' ? input.username.normalize('NFKC').trim() : '';
        if (row.is_guest) throw fail(400, '游客账号不支持修改昵称');
        if (!username || username.length > 12 || username.startsWith('游客_')) throw fail(400, '昵称需为 1–12 个字符，且不能以“游客_”开头');
        const existing = this.game.findByUsername(username);
        if (existing && existing.id !== id) throw fail(409, '昵称已被占用');
        detail = { reason, before: row.username, after: username };
        this.db.prepare('UPDATE users SET username=?,username_key=? WHERE id=?').run(username, username.toLowerCase(), id);
        profile.username = username;
        text = '管理员将昵称修改为 ' + username;
      } else throw fail(404, '找不到此管理操作');
      profile.activities.unshift({ t: Date.now(), text });
      profile.activities = profile.activities.slice(0, 20);
      const safe = safeProfile(profile, id, profile.username, !!row.is_guest);
      const saved = this.db.prepare('UPDATE users SET data_json=?,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND version=?').run(JSON.stringify(safe), id, row.version);
      if (!saved.changes) throw fail(409, '用户资料发生变化，请刷新后重试');
      this.db.prepare('INSERT INTO admin_audit(admin_id,admin_name,user_id,user_name,action,detail_json) VALUES(?,?,?,?,?,?)').run(admin.id, admin.username, id, profile.username, action, JSON.stringify(detail));
      return this.user(this.game.findUser(id));
    })();
  }
}

function createAdminHandler({ database, bodyJSON, bearer, rateLimit, onUserDisabled = () => {}, canSetupAdmin = loopback, setupMode }) {
  const store = new AdminStore(database), attempts = new Map();
  return async (req, url) => {
    const route = url.pathname;
    if (!['GET', 'HEAD'].includes(req.method)) {
      const origin = req.headers.origin;
      let sameOrigin = !origin;
      try { if (origin) sameOrigin = new URL(origin).host === req.headers.host; } catch { sameOrigin = false; }
      if (req.headers['sec-fetch-site'] === 'cross-site' || !sameOrigin) throw fail(403, '请从本网站的管理页面进行操作');
      if (req.method === 'POST' && !(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) throw fail(415, '请使用管理页面提交操作');
    }
    if (req.method === 'GET' && route === '/api/admin/bootstrap') return { initialized: store.initialized(), canSetup: canSetupAdmin(req), ...(setupMode ? { setupMode } : {}) };
    if (req.method === 'POST' && (route === '/api/admin/setup' || route === '/api/admin/login')) {
      rateLimit(req.socket.remoteAddress, attempts);
      if (route.endsWith('/setup') && !canSetupAdmin(req)) throw fail(403, setupMode === 'cloudflare' ? '需要有效的后台初始化密钥' : '首次创建管理员需在运行游戏服务的电脑上进行');
      const input = await bodyJSON(req);
      return route.endsWith('/setup') ? store.setup(input) : store.login(input);
    }
    const token = bearer(req), admin = store.session(token);
    if (!admin) throw fail(401, '请先登录管理后台');
    if (req.method === 'GET' && route === '/api/admin/session') return { admin, catalog: CATALOG };
    if (req.method === 'DELETE' && route === '/api/admin/session') { store.revoke(token); return { ok: true }; }
    if (req.method === 'GET' && route === '/api/admin/users') return store.users(url.searchParams);
    if (req.method === 'GET' && route === '/api/admin/audit') return store.audit(url.searchParams);
    const match = route.match(/^\/api\/admin\/users\/([^/]+)(?:\/(currency|items|status|profile))?$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (req.method === 'GET' && !match[2]) return { user: store.user(database.findUser(id)) };
      if (req.method === 'POST' && match[2]) {
        const input = await bodyJSON(req), user = store.mutate(admin, id, match[2], input);
        if (match[2] === 'status' && input.disabled) onUserDisabled(id, input.reason);
        return { user, message: '操作已保存，用户刷新游戏后可查看最新资料' };
      }
    }
    throw fail(404, '找不到此管理接口');
  };
}
module.exports = { AdminStore, createAdminHandler, CATALOG };
