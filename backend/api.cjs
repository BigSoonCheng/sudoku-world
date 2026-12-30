'use strict';

const { makePasswordHash, passwordValid, verifyPassword, safeProfile } = require('./store.cjs');
const { createAdminHandler } = require('./admin.cjs');
const MAX_BODY_BYTES = 1024 * 1024;

function json(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin'
  });
  res.end(JSON.stringify(data));
}
function error(status, message) { const e = new Error(message); e.status = status; return e; }
function rateLimit(ip, loginWindows) {
  const now = Date.now(), key = ip || 'unknown';
  let state = loginWindows.get(key);
  if (!state || state.until < now) state = { count: 0, until: now + 60000 };
  state.count++;
  loginWindows.set(key, state);
  if (loginWindows.size > 10000) for (const [k, v] of loginWindows) if (v.until < now) loginWindows.delete(k);
  if (state.count > 30) throw error(429, '请求过于频繁，请稍后再试');
}
async function bodyJSON(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw error(413, '提交的数据过大');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('object required');
    return input;
  }
  catch { throw error(400, '请求内容格式不正确'); }
}
function bearer(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}
function requireSession(database, req) {
  const token = bearer(req), user = database.resolveSession(token);
  if (!user) throw error(401, '登录状态已过期，请重新登录');
  return { token, user };
}
function validUsername(value) {
  if (typeof value !== 'string') return false;
  const name = value.normalize('NFKC').trim();
  return name.length > 0 && name.length <= 12 && !name.startsWith('游客_');
}

function createApi({ database, onUserDisabled, canSetupAdmin, setupMode } = {}) {
  if (!database) throw new Error('createApi requires a database');
  const loginWindows = new Map();
  const handleAdmin = createAdminHandler({ database, bodyJSON, bearer, rateLimit, onUserDisabled, canSetupAdmin, setupMode });
  async function handleApiRequest(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname.startsWith('/api/admin/')) return json(res, 200, await handleAdmin(req, url));
      if (req.method === 'GET' && url.pathname === '/api/health') {
        return json(res, 200, { ok: true, database: 'sqlite' });
      }
      if (req.method === 'GET' && url.pathname === '/api/leaderboard') {
        return json(res, 200, { users: database.leaderboard(50) });
      }
      if (req.method === 'POST' && url.pathname.startsWith('/api/auth/')) rateLimit(req.socket.remoteAddress, loginWindows);

      if (req.method === 'POST' && url.pathname === '/api/auth/register') {
        const input = await bodyJSON(req);
        if (!validUsername(input.username) || !passwordValid(input.password)) throw error(400, '昵称或密码无效');
        if (database.findByUsername(input.username)) throw error(409, '昵称已被占用');
        const username = input.username.normalize('NFKC').trim();
        const credentials = await makePasswordHash(input.password);
        let user;
        try { user = database.register(username, credentials, { username, isGuest: false, lastLogin: new Date().toISOString() }); }
        catch (e) { if (String(e.code || '').startsWith('SQLITE_CONSTRAINT')) throw error(409, '昵称已被占用'); throw e; }
        const token = database.newSession(user.id);
        return json(res, 201, { user: database.publicUser(user), token });
      }

      if (req.method === 'POST' && url.pathname === '/api/auth/login') {
        const input = await bodyJSON(req);
        if (!validUsername(input.username) || !passwordValid(input.password)) throw error(400, '请输入有效的昵称和密码');
        const user = database.findByUsername(input.username);
        if (!user || !await verifyPassword(input.password, user.password_salt, user.password_hash)) throw error(401, '账号或密码不正确');
        const token = database.newSession(user.id, user.password_hash);
        return json(res, 200, { user: database.publicUser(user), token });
      }

      if (req.method === 'POST' && url.pathname === '/api/auth/migrate-login') {
        const input = await bodyJSON(req);
        let user;
        try { user = await database.migrateLegacy(input.user, input.password, input.peakSave); }
        catch (e) { if (String(e.code || '').startsWith('SQLITE_CONSTRAINT')) throw error(409, '昵称已被占用，请直接登录'); throw e; }
        const token = database.newSession(user.id);
        return json(res, 201, { user: database.publicUser(user), token, migrated: true });
      }

      if (req.method === 'POST' && url.pathname === '/api/auth/guest') {
        const input = await bodyJSON(req);
        const profile = { ...(input.user && input.user.isGuest === true ? input.user : {}), ...(input.peakSave == null ? {} : { peakSave: input.peakSave }) };
        let user;
        try { user = database.createGuest(profile); }
        catch (e) { if (String(e.code || '').startsWith('SQLITE_CONSTRAINT')) user = database.createGuest({}); else throw e; }
        const token = database.newSession(user.id);
        return json(res, 201, { user: database.publicUser(user), token });
      }

      if (req.method === 'GET' && url.pathname === '/api/session') {
        const { user } = requireSession(database, req);
        return json(res, 200, { user: database.publicUser(user) });
      }
      if (req.method === 'GET' && url.pathname === '/api/me') {
        const { user } = requireSession(database, req);
        return json(res, 200, { user: database.publicUser(user) });
      }
      if (req.method === 'PUT' && url.pathname === '/api/me') {
        const { user } = requireSession(database, req);
        const input = await bodyJSON(req);
        if (!input.user || !Number.isInteger(input.user.version)) throw error(400, '缺少资料版本号，请刷新页面');
        const saved = database.saveProfile(user.id, input.user, input.user.version);
        return json(res, 200, { user: database.publicUser(saved) });
      }
      if (req.method === 'POST' && url.pathname === '/api/auth/password') {
        const { token, user } = requireSession(database, req);
        const input = await bodyJSON(req);
        const nextPassword = await database.changePassword(user.id, input.oldPassword, input.newPassword);
        database.revokeSession(token);
        const nextToken = database.newSession(user.id, nextPassword.hash);
        return json(res, 200, { user: database.publicUser(database.findUser(user.id)), token: nextToken });
      }
      if (req.method === 'DELETE' && url.pathname === '/api/session') {
        const token = bearer(req);
        database.revokeSession(token);
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: '找不到此接口' });
    } catch (e) {
      if (res.headersSent) { res.destroy(); return; }
      json(res, e.status || 500, { error: e.status ? e.message : '服务器暂时无法处理请求' });
      if (!e.status) process.stderr.write('[api] ' + (e.stack || e.message) + '\n');
    }
  }
  handleApiRequest.database = database;
  return handleApiRequest;
}

module.exports = { createApi, bodyJSON, safeProfile };
