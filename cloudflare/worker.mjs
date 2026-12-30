import { DurableObject } from 'cloudflare:workers';
import { Buffer } from 'node:buffer';
import { createHash, timingSafeEqual } from 'node:crypto';
import storeModule from '../backend/store.cjs';
import apiModule from '../backend/api.cjs';
import worldModule from '../backend/world.cjs';
import { CloudflareSQLite } from './sqlite.mjs';

const { GameStore } = storeModule;
const { createApi } = apiModule;
const { createWorld } = worldModule;
const MAX_BODY = 1024 * 1024;
const headersJSON = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' };
const json = (body, status = 200) => Response.json(body, { status, headers: headersJSON });
const digest = value => createHash('sha256').update(value).digest();
const matchesSecret = (given, expected) => typeof given === 'string' && typeof expected === 'string' && expected.length >= 32 && timingSafeEqual(digest(given), digest(expected));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws' && request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ error: '需要 WebSocket 连接' }, 426);
    if (url.pathname.startsWith('/api/') || url.pathname === '/health' || url.pathname === '/ws') {
      return env.SUDOKU_WORLD.getByName('world-v1').fetch(request);
    }
    if (!['GET', 'HEAD'].includes(request.method)) return json({ error: '找不到此页面' }, 404);
    let path;
    try { path = decodeURIComponent(url.pathname); } catch { return json({ error: '地址格式无效' }, 400); }
    if (path === '/') url.pathname = '/index.html';
    if (path === '/admin' || path.startsWith('/admin/')) url.pathname = '/admin.html';
    const response = await env.ASSETS.fetch(new Request(url, request));
    const headers = new Headers(response.headers);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'same-origin');
    headers.set('X-Frame-Options', 'DENY');
    headers.set('Cache-Control', url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    return new Response(response.body, { status: response.status, headers });
  }
};

export class SudokuWorld extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.database = new GameStore(new CloudflareSQLite(ctx.storage));
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS world_state (id INTEGER PRIMARY KEY CHECK(id=1), data_json TEXT NOT NULL); CREATE TABLE IF NOT EXISTS request_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL)');
    this.world = createWorld({
      database: this.database,
      sendRaw: (c, data) => c.socket.send(JSON.stringify(data)),
      closeRaw: (c, code) => { try { c.socket.close(code); } catch {} }
    });
    const sockets = new Map(ctx.getWebSockets().map(ws => [ws.deserializeAttachment()?.id, ws]));
    const saved = this.sql.exec('SELECT data_json FROM world_state WHERE id=1').toArray()[0];
    if (saved) this.world.restore(JSON.parse(saved.data_json), sockets);
    this.api = createApi({
      database: this.database,
      setupMode: 'cloudflare',
      canSetupAdmin: req => req.method === 'GET' ? !!env.ADMIN_SETUP_KEY : matchesSecret(req.headers['x-admin-setup-key'], env.ADMIN_SETUP_KEY),
      onUserDisabled: (id, reason) => { this.world.disable(id, reason); }
    });
  }

  limit(request) {
    const url = new URL(request.url);
    const auth = request.method === 'POST' && (url.pathname.startsWith('/api/auth/') || ['/api/admin/login', '/api/admin/setup'].includes(url.pathname));
    const socket = url.pathname === '/ws';
    if (!auth && !socket) return null;
    const ip = request.headers.get('CF-Connecting-IP') || 'local-development';
    const key = createHash('sha256').update((socket ? 'ws:' : 'auth:') + ip).digest('hex');
    const now = Date.now();
    this.sql.exec('DELETE FROM request_limits WHERE until <= ?', now);
    this.sql.exec('INSERT INTO request_limits(key,count,until) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1', key, now + 60000);
    const count = this.sql.exec('SELECT count FROM request_limits WHERE key=?', key).one().count;
    return count > (socket ? 60 : 30) ? json({ error: '请求过于频繁，请稍后再试' }, 429) : null;
  }

  async saveWorld() {
    this.sql.exec('INSERT INTO world_state(id,data_json) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data_json=excluded.data_json', JSON.stringify(this.world.snapshot()));
    const alarm = this.world.nextAlarm();
    if (alarm) await this.ctx.storage.setAlarm(Math.max(Date.now() + 1, alarm));
    else await this.ctx.storage.deleteAlarm();
  }

  async fetch(request) {
    try {
      const url = new URL(request.url);
      const limited = this.limit(request);
      if (limited) return limited;
      if (url.pathname === '/ws') return await this.connect(request);
      if (request.method === 'GET' && url.pathname === '/health') return json({ ...this.world.stats(), database: 'sqlite', hosting: 'cloudflare', storage: 'durable-object-sqlite' });
      if (url.pathname.startsWith('/api/')) {
        if (request.method === 'POST' && url.pathname === '/api/auth/migrate-login') return json({ error: '此服务器全新开服，不接受旧版资料导入' }, 403);
        if (request.method === 'POST' && url.pathname === '/api/auth/guest') request = new Request(request, { body: '{}' });
        const response = await this.handleAPI(request);
        await this.saveWorld();
        return response;
      }
      return json({ error: '找不到此接口' }, 404);
    } catch (error) {
      console.error('[cloudflare]', error.stack || error.message);
      return json({ error: error.status ? error.message : '服务器暂时无法处理请求' }, error.status || 500);
    }
  }

  async handleAPI(request) {
    const url = new URL(request.url);
    const incomingHeaders = Object.fromEntries(request.headers);
    incomingHeaders.host = url.host;
    const req = {
      url: url.pathname + url.search, method: request.method, headers: incomingHeaders,
      socket: { remoteAddress: request.headers.get('CF-Connecting-IP') || 'local-development' },
      async *[Symbol.asyncIterator]() {
        if (!request.body) return;
        const reader = request.body.getReader();
        let total = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > MAX_BODY) { await reader.cancel(); throw Object.assign(new Error('提交的数据过大'), { status: 413 }); }
            yield Buffer.from(value);
          }
        } finally { reader.releaseLock(); }
      }
    };
    let response;
    const res = {
      headersSent: false, status: 200, headers: {},
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(body) { this.headersSent = true; response = new Response(body, { status: this.status, headers: this.headers }); },
      destroy() { response = json({ error: '服务器暂时无法处理请求' }, 500); }
    };
    await this.api(req, res);
    return response || json({ error: '服务器暂时无法处理请求' }, 500);
  }

  async connect(request) {
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ error: '需要 WebSocket 连接' }, 426);
    const origin = request.headers.get('Origin');
    if (origin && origin !== new URL(request.url).origin) return json({ error: '请从本网站进入对战' }, 403);
    const protocols = (request.headers.get('Sec-WebSocket-Protocol') || '').split(',').map(p => p.trim());
    const token = protocols.find(p => p.startsWith('auth.'))?.slice(5) || '';
    const account = this.database.resolveSession(token);
    if (!account || !protocols.includes('sudoku-world')) return json({ error: '请先登录游戏' }, 401);
    const existing = [...this.world.clients].filter(c => c.accountId === account.id);
    if (existing.length >= 3) return json({ error: '此账号打开的游戏窗口过多' }, 429);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const connection = this.world.open(account, token, server);
    server.serializeAttachment({ id: connection.id, token });
    await this.saveWorld();
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'sudoku-world' } });
  }

  async webSocketMessage(ws, message) {
    const c = [...this.world.clients].find(c => c.socket === ws);
    if (!c) { ws.close(1008, '请重新连接'); return; }
    if (typeof message !== 'string' || Buffer.byteLength(message) > 4096) { ws.close(1009, '消息过大'); this.world.disconnect(c); }
    else {
      const now = Date.now();
      if (!c.windowUntil || c.windowUntil <= now) { c.windowUntil = now + 1000; c.messageCount = 0; }
      if (++c.messageCount > 40) { ws.close(1008, '消息过于频繁'); this.world.disconnect(c); }
      else this.world.message(c, message);
    }
    await this.saveWorld();
  }

  async webSocketClose(ws, code) {
    const c = [...this.world.clients].find(c => c.socket === ws);
    if (c) this.world.disconnect(c);
    try { ws.close(code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code) ? code : 1000); } catch {}
    await this.saveWorld();
  }
  async webSocketError(ws) { await this.webSocketClose(ws, 1011); }
  async alarm() { this.world.tick(); await this.saveWorld(); }
}
