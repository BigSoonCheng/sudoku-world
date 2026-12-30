/**
 * 数独世界 · 数据与实时对战服务（Node.js 22.12+，SQLite）
 *
 * 用法：
 *   1. 运行 npm install 和 npm run build 安装依赖并构建 React 前端
 *   2. 运行 npm start              （可用环境变量 PORT 修改端口，默认 8080）
 *   3. 本机打开 http://localhost:8080 ；同一 Wi-Fi 下的其他设备打开启动日志里显示的 http://<局域网IP>:8080
 *   4. 部署到公网服务器后，所有人访问该服务器地址即可进行「世界对战」
 *
 * 功能：提供 dist 前端、/api 数据接口与 SQLite 存储；/ws 负责实时对战。
 * 世界对战匹配连接到本服务器的所有在线玩家。
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { spawn } = require('node:child_process');
const { createApi } = require('./backend/api.cjs');
const { GameDatabase } = require('./backend/database.cjs');
const { createWorld } = require('./backend/world.cjs');

const PORT = process.env.PORT === undefined ? 8080 : Number(process.env.PORT);
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) throw new Error('PORT 必须是 0–65535 之间的整数');
const DIST = path.join(__dirname, 'dist');
const apiRequest = createApi({ database: new GameDatabase(), onUserDisabled(id, reason) {
  for (const client of clients) if (client.accountId === id) {
    send(client, { t: 'account_disabled', reason: reason || '' });
    closeClient(client, 1008);
  }
} });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MSG = 4096;          // 单条消息最大字节数
const world = createWorld({ database: apiRequest.database, sendRaw: send, closeRaw: closeClient, matchStepMs: Number(process.env.MATCH_STEP_MS) || 10000 });
const stats = world.stats;
const onMessage = world.message;
const drop = world.disconnect;
setInterval(world.tick, 200);

/* ---------------- HTTP：API 与构建后的前端 ---------------- */
const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url.startsWith('/api/')) { void apiRequest(req, res); return; }
  if (req.method === 'GET' && url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ...stats(), database: 'sqlite' }));
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404');
  }
  let pathname;
  try { pathname = decodeURIComponent(url); } catch { res.writeHead(400); return res.end('400'); }
  const isAdminPage = pathname === '/admin.html' || /^\/admin(?:\/|$)/.test(pathname);
  const entryFile = isAdminPage ? 'admin.html' : 'index.html';
  const relative = isAdminPage || pathname === '/' ? entryFile : pathname.replace(/^\/+/, '');
  const filename = path.resolve(DIST, relative);
  if (!filename.startsWith(DIST + path.sep) && filename !== path.join(DIST, 'index.html')) {
    res.writeHead(403); return res.end('403');
  }
  fs.readFile(filename, (err, data) => {
    if (err && (relative === entryFile || path.extname(relative) === '')) {
      return fs.readFile(path.join(DIST, entryFile), (indexErr, html) => {
        if (indexErr) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('请先运行 npm install 和 npm run build 构建前端。'); }
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
        res.end(req.method === 'HEAD' ? undefined : html);
      });
    }
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404'); }
    const type = MIME[path.extname(filename).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': filename.includes(path.sep + 'assets' + path.sep) ? 'public, max-age=31536000, immutable' : 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
});

/* ---------------- WebSocket（RFC 6455 最小实现） ---------------- */
const clients = world.clients;

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if ((req.url || '').split('?')[0] !== '/ws' || !key || String(req.headers.upgrade).toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return;
  }
  const protocols = String(req.headers['sec-websocket-protocol'] || '').split(',').map(value => value.trim());
  const authProtocol = protocols.find(value => value.startsWith('auth.'));
  const token = authProtocol ? authProtocol.slice(5) : '';
  const account = apiRequest.database.resolveSession(token);
  if (!account || !protocols.includes('sudoku-world')) { socket.end('HTTP/1.1 401 Unauthorized' + String.fromCharCode(13,10,13,10)); return; }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade',
    'Sec-WebSocket-Accept: ' + accept, 'Sec-WebSocket-Protocol: sudoku-world', '', ''].join(String.fromCharCode(13,10)));
  socket.setNoDelay(true);
  const c = world.open(account, token, socket);
  c.buf = Buffer.alloc(0); c.frags = [];
  socket.on('data', d => onData(c, d));
  socket.on('close', () => drop(c));
  socket.on('error', () => drop(c));
});

function onData(c, chunk) {
  c.buf = Buffer.concat([c.buf, chunk]);
  c.alive = Date.now();
  while (c.buf.length >= 2) {
    const b0 = c.buf[0], b1 = c.buf[1], op = b0 & 0x0f, fin = (b0 & 0x80) !== 0, masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f, off = 2;
    if (len === 126) { if (c.buf.length < 4) return; len = c.buf.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (c.buf.length < 10) return; len = Number(c.buf.readBigUInt64BE(2)); off = 10; }
    if (len > MAX_MSG) return closeClient(c, 1009);
    if (!masked) return closeClient(c, 1002);                  // 客户端帧必须带掩码
    if (c.buf.length < off + 4 + len) return;
    const mask = c.buf.subarray(off, off + 4), payload = Buffer.from(c.buf.subarray(off + 4, off + 4 + len));
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    c.buf = c.buf.subarray(off + 4 + len);
    if (op === 0x8) return closeClient(c, 1000);
    if (op === 0x9) { writeFrame(c, 0xA, payload); continue; }
    if (op === 0xA) continue;
    if (op === 0x1 || op === 0x0) {
      c.frags.push(payload);
      if (c.frags.reduce((a, b) => a + b.length, 0) > MAX_MSG) return closeClient(c, 1009);
      if (fin) { const text = Buffer.concat(c.frags).toString('utf8'); c.frags = []; onMessage(c, text); }
    }
  }
}
function writeFrame(c, op, payload) {
  if (c.closed || c.socket.destroyed) return;
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | op, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | op; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  c.socket.write(Buffer.concat([head, payload]));
}
function send(c, obj) { if (c) writeFrame(c, 0x1, Buffer.from(JSON.stringify(obj))); }
function closeClient(c, code) {
  const p = Buffer.alloc(2); p.writeUInt16BE(code, 0);
  writeFrame(c, 0x8, p); c.socket.end(); drop(c);
}
// 心跳：每 25 秒 ping，60 秒无响应则断开
setInterval(() => {
  const now = Date.now();
  for (const c of clients) {
    if (now - c.alive > 60000) { c.socket.destroy(); drop(c); }
    else writeFrame(c, 0x9, Buffer.alloc(0));
  }
}, 25000);

server.listen(PORT, '0.0.0.0', () => {
  const port = server.address().port;
  console.log(`\n数独世界数据与对战服务已启动，端口 ${port}`);
  console.log(`  本机访问：      http://localhost:${port}`);
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  局域网设备访问：http://${a.address}:${port}`);
  console.log('按 Ctrl+C 停止服务器\n');
  if (process.argv.includes('--open') && process.env.SUDOKU_NO_BROWSER !== '1') {
    const url = `http://localhost:${port}/`;
    const command = process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : (process.platform === 'darwin' ? 'open' : 'xdg-open');
    const args = process.platform === 'win32' ? ['/d', '/c', 'start', '""', url] : [url];
    const browser = spawn(command, args, { windowsHide: true, windowsVerbatimArguments: process.platform === 'win32', stdio: 'ignore' });
    browser.on('error', () => console.warn(`无法自动打开浏览器，请手动访问 ${url}`));
    browser.on('exit', code => { if (code) console.warn(`无法自动打开浏览器，请手动访问 ${url}`); });
  }
});
