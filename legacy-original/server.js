/**
 * 数独世界 · 对战服务器（零依赖，Node.js 18+）
 *
 * 用法：
 *   1. 把本文件和 index.html 放在同一个文件夹
 *   2. 运行：node server.js        （可用环境变量 PORT 修改端口，默认 8080）
 *   3. 本机打开 http://localhost:8080 ；同一 Wi-Fi 下的其他设备打开启动日志里显示的 http://<局域网IP>:8080
 *   4. 部署到公网服务器后，所有人访问该服务器地址即可进行「世界对战」
 *
 * 功能：提供 index.html 页面；WebSocket(/ws) 负责匹配、房间设置同步、进度/道具转发和胜负判定。
 * 局域网对战只匹配同一网络（私有 IP 或相同公网出口 IP）的玩家；世界对战匹配所有在线玩家。
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const PORT = Number(process.env.PORT) || 8080;
const INDEX = path.join(__dirname, 'index.html');
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MSG = 4096;          // 单条消息最大字节数
const TIE_WINDOW_MS = 1000;    // 两人完成时间相差 1 秒内判为平局
const PROP_KEYS = new Set(['smokeS', 'smokeM', 'smokeL', 'swap', 'peek', 'shield', 'freeze', 'cleanse', 'hint']);
const SELF_PROPS = new Set(['shield', 'cleanse', 'hint']);   // 自用道具：只计入上限，不转发给对手
// 跑马灯全服广播：客户端只发结构化事件，服务器用该连接登记的昵称拼装，防止伪造他人或注入任意文字
const NEWS_KINDS = new Set(['levelup', 'win', 'lose', 'tie', 'peak', 'pet', 'petlv', 'tier']);
const NEWS_GAP_MS = 3000, NEWS_KEEP = 20;
const recentNews = [];
const EMOTE_COUNT = 8, EMOTE_GAP_MS = 1500;   // 快捷表情：8 种，每人每 1.5 秒最多 1 条
const PROP_LIMITS = new Set([0, 3, 5, 10]);   // 每局每人道具上限，0 = 不限
// 等级匹配：初始只匹配等级差 ≤3 的玩家，每等待 MATCH_STEP_MS 毫秒放宽一档，最后不限等级
const MATCH_STEP_MS = Number(process.env.MATCH_STEP_MS) || 10000;
const LEVEL_RANGES = [3, 6, 10, 50];
const RATING_RANGES = [100, 200, 400, 99999];   // 对战段位分（ELO）差距，与等级同步放宽
const stepOf = waitMs => Math.min(LEVEL_RANGES.length - 1, Math.floor(waitMs / MATCH_STEP_MS));
const levelRange = waitMs => LEVEL_RANGES[stepOf(waitMs)];

/* ---------------- HTTP：只提供 index.html ---------------- */
const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
    fs.readFile(INDEX, (err, data) => {
      if (err) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('找不到 index.html，请把 server.js 和 index.html 放在同一文件夹'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
    return;
  }
  if (url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(stats())); }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404');
});

/* ---------------- WebSocket（RFC 6455 最小实现） ---------------- */
let nextId = 1;
const clients = new Set();

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if ((req.url || '').split('?')[0] !== '/ws' || !key || String(req.headers.upgrade).toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return;
  }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const c = { id: nextId++, socket, ip, net: networkKey(ip), name: '玩家', level: 1, rating: 1000, avatar: '', lastNews: 0, lastEmote: 0, queue: null, room: null, idx: 0, buf: Buffer.alloc(0), frags: [], alive: Date.now(), closed: false };
  clients.add(c);
  socket.on('data', d => onData(c, d));
  socket.on('close', () => drop(c));
  socket.on('error', () => drop(c));
  send(c, { t: 'welcome', id: c.id });
  if (recentNews.length) send(c, { t: 'news_list', list: recentNews });
  broadcastStats();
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
function drop(c) {
  if (c.closed) return;
  c.closed = true; clients.delete(c);
  leaveQueue(c); leaveRoom(c);
  broadcastStats();
}
// 心跳：每 25 秒 ping，60 秒无响应则断开
setInterval(() => {
  const now = Date.now();
  for (const c of clients) {
    if (now - c.alive > 60000) { c.socket.destroy(); drop(c); }
    else writeFrame(c, 0x9, Buffer.alloc(0));
  }
}, 25000);

/* ---------------- 匹配与房间 ---------------- */
// 私有/回环地址视为同一局域网；公网地址按出口 IP 区分（同一路由器后的设备出口 IP 相同）
function networkKey(ip) {
  if (/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip) || ip === '::1' || /^f[cd]/i.test(ip) || /^fe80/i.test(ip)) return 'private';
  return ip;
}
const queues = new Map();      // queueKey -> [client]
const queueKey = (c, scope) => scope === 'world' ? 'world' : 'lan|' + c.net;
function leaveQueue(c) {
  if (!c.queue) return;
  const q = queues.get(c.queue);
  if (q) { const i = q.indexOf(c); if (i >= 0) q.splice(i, 1); if (!q.length) queues.delete(c.queue); }
  c.queue = null;
}
function joinQueue(c, scope) {
  leaveQueue(c);
  const key = queueKey(c, scope), q = queues.get(key) || [];
  c.queuedAt = Date.now();
  q.push(c); queues.set(key, q); c.queue = key;
  send(c, { t: 'queued', scope, ranges: LEVEL_RANGES, ratingRanges: RATING_RANGES, stepMs: MATCH_STEP_MS });
  tryMatch(key);
  broadcastStats();
}
// 在一个队列里按「等级差、段位分差都在双方当前可接受范围内，且差距最小」配对
function tryMatch(key) {
  const q = queues.get(key); if (!q || q.length < 2) return;
  const now = Date.now();
  q.sort((a, b) => a.queuedAt - b.queuedAt);
  for (let i = 0; i < q.length; i++) {
    const a = q[i]; let best = null, bestDiff = Infinity;
    for (let j = 0; j < q.length; j++) {
      const b = q[j]; if (b === a || b.closed) continue;
      const step = Math.max(stepOf(now - a.queuedAt), stepOf(now - b.queuedAt));
      const dl = Math.abs(a.level - b.level), dr = Math.abs(a.rating - b.rating);
      if (dl > LEVEL_RANGES[step] || dr > RATING_RANGES[step]) continue;
      const diff = dl * 30 + dr;                          // 1 级约等于 30 段位分
      if (diff < bestDiff) { best = b; bestDiff = diff; }
    }
    if (best) {
      leaveQueue(a); leaveQueue(best);
      createRoom(a, best, key === 'world' ? 'world' : 'lan');
      return tryMatch(key);
    }
  }
}
setInterval(() => { for (const key of [...queues.keys()]) tryMatch(key); }, 1000);
function createRoom(a, b, scope) {
  const room = { scope, players: [a, b], levelIdx: 2, propRoom: true, propLimit: 5, peekPending: [false, false], conf: [false, false], state: 'setup', finish: [null, null], solved: [0, 0], timer: null };
  [a, b].forEach((p, i) => { p.room = room; p.idx = i; });
  [a, b].forEach((p, i) => send(p, { t: 'matched', scope, opp: { name: room.players[1 - i].name, level: room.players[1 - i].level, rating: room.players[1 - i].rating, avatar: room.players[1 - i].avatar } }));
  sendRoom(room, -1);
}
const opponent = c => c.room ? c.room.players[1 - c.idx] : null;
function sendRoom(room, by) {
  room.players.forEach((p, i) => send(p, {
    t: 'room', levelIdx: room.levelIdx, propRoom: room.propRoom, propLimit: room.propLimit,
    meConf: room.conf[i], oppConf: room.conf[1 - i], by: by < 0 ? 'system' : (by === i ? 'me' : 'opp')
  }));
}
function leaveRoom(c) {
  const room = c.room; if (!room) return;
  const opp = opponent(c);
  c.room = null;
  if (room.timer) clearTimeout(room.timer);
  if (opp && opp.room === room) {
    if (room.state === 'playing') {
      room.state = 'done';
      send(opp, { t: 'result', outcome: 'win', reason: 'opp_quit', oppSolved: room.solved[c.idx] });
    } else send(opp, { t: 'opp_left' });
    opp.room = null;
  }
}
function decide(room) {
  room.timer = null;
  if (room.state !== 'playing') return;
  room.state = 'done';
  const [f0, f1] = room.finish;
  let outcomes;
  if (f0 && f1 && Math.abs(f0.at - f1.at) <= TIE_WINDOW_MS) outcomes = ['tie', 'tie'];
  else if (f0 && (!f1 || f0.at < f1.at)) outcomes = ['win', 'lose'];
  else outcomes = ['lose', 'win'];
  room.players.forEach((p, i) => {
    const o = room.finish[1 - i];
    send(p, { t: 'result', outcome: outcomes[i], oppSeconds: o ? o.seconds : null, oppSolved: room.solved[1 - i] });
  });
}

/* ---------------- 消息处理（所有字段都按不可信输入校验） ---------------- */
const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
function setProfile(c, m) {
  if (typeof m.name === 'string' && m.name.trim()) c.name = m.name.trim().slice(0, 12);
  if (typeof m.avatar === 'string' && /^[a-z0-9]{1,16}$/.test(m.avatar)) c.avatar = m.avatar;   // 只接受预设头像的种子，不转发上传图片
}
function onMessage(c, text) {
  let m;
  try { m = JSON.parse(text); } catch (e) { return; }
  if (!m || typeof m.t !== 'string') return;
  const room = c.room;
  switch (m.t) {
    case 'queue':
      if (room || (m.scope !== 'lan' && m.scope !== 'world')) return;
      setProfile(c, m);
      if (int(m.level, 1, 50)) c.level = m.level;
      if (int(m.rating, 0, 5000)) c.rating = m.rating;
      return joinQueue(c, m.scope);
    case 'hello':
      return setProfile(c, m);
    case 'news': {
      if (!NEWS_KINDS.has(m.kind)) return;
      const now = Date.now(); if (now - c.lastNews < NEWS_GAP_MS) return;
      c.lastNews = now;
      const item = { t: 'news', name: c.name, kind: m.kind, at: now };
      if (int(m.n, 0, 100)) item.n = m.n;
      if (typeof m.k === 'string' && /^[a-z]{1,10}$/.test(m.k)) item.k = m.k;
      recentNews.push(item); if (recentNews.length > NEWS_KEEP) recentNews.shift();
      for (const o of clients) if (o !== c) send(o, item);
      return;
    }
    case 'cancel':
      leaveQueue(c); broadcastStats(); return;
    case 'setting':
      if (!room || room.state !== 'setup') return;
      if (int(m.levelIdx, 0, 6)) room.levelIdx = m.levelIdx;
      if (typeof m.propRoom === 'boolean') room.propRoom = m.propRoom;
      if (PROP_LIMITS.has(m.propLimit)) room.propLimit = m.propLimit;
      room.conf = [false, false];
      return sendRoom(room, c.idx);
    case 'confirm':
      if (!room || room.state !== 'setup') return;
      room.conf[c.idx] = true;
      sendRoom(room, c.idx);
      if (room.conf[0] && room.conf[1]) {
        room.state = 'playing'; room.finish = [null, null]; room.solved = [0, 0]; room.used = [0, 0]; room.peekPending = [false, false];
        room.players.forEach(p => send(p, { t: 'start', levelIdx: room.levelIdx, propRoom: room.propRoom, propLimit: room.propLimit }));
      }
      return;
    case 'progress':
      if (!room || room.state !== 'playing' || !int(m.solved, 0, 81)) return;
      room.solved[c.idx] = m.solved;
      return send(opponent(c), { t: 'opp_progress', solved: m.solved });
    case 'prop':
      if (!room || room.state !== 'playing' || !room.propRoom || !PROP_KEYS.has(m.key)) return;
      if (!SELF_PROPS.has(m.key) && room.finish[1 - c.idx]) return;   // 对方已完成，攻击道具无效
      if (room.propLimit && room.used[c.idx] >= room.propLimit) return send(c, { t: 'prop_denied', reason: 'limit' });
      room.used[c.idx]++;
      if (SELF_PROPS.has(m.key)) return;
      if (m.key === 'peek') room.peekPending[1 - c.idx] = true; // 对方需要回传一次棋盘
      return send(opponent(c), { t: 'prop_hit', key: m.key });
    case 'blocked':
      // 我的防护罩挡住了对方的道具：通知对方；挡住开天眼时不再等待棋盘回传
      if (!room || room.state !== 'playing' || !PROP_KEYS.has(m.key)) return;
      if (m.key === 'peek') room.peekPending[c.idx] = false;
      return send(opponent(c), { t: 'prop_blocked', key: m.key });
    case 'emote': {
      if (!room || !int(m.i, 0, EMOTE_COUNT - 1)) return;
      const now = Date.now(); if (now - c.lastEmote < EMOTE_GAP_MS) return;
      c.lastEmote = now;
      return send(opponent(c), { t: 'emote', i: m.i });
    }
    case 'peek_reply':
      // 只有在对方使用了「开天眼」之后才转发一次棋盘，防止随意推送
      if (!room || room.state !== 'playing' || !room.peekPending[c.idx]) return;
      if (typeof m.board !== 'string' || !/^[0-9]{81}$/.test(m.board) || typeof m.givens !== 'string' || !/^[01]{81}$/.test(m.givens)) return;
      room.peekPending[c.idx] = false;
      return send(opponent(c), { t: 'peek_board', board: m.board, givens: m.givens });
    case 'finish':
      if (!room || room.state !== 'playing' || room.finish[c.idx]) return;
      room.finish[c.idx] = { at: Date.now(), seconds: int(m.seconds, 0, 86400) ? m.seconds : 0 };
      room.solved[c.idx] = 81;
      if (!room.timer) room.timer = setTimeout(() => decide(room), TIE_WINDOW_MS);
      return;
    case 'rematch':
      if (!room) return send(c, { t: 'opp_left' });
      if (room.state === 'done') { room.state = 'setup'; room.conf = [false, false]; room.finish = [null, null]; }
      if (room.state === 'setup') sendRoom(room, -1);
      return;
    case 'leave':
    case 'quit':
      leaveRoom(c); leaveQueue(c); broadcastStats(); return;
  }
}

/* ---------------- 在线统计 ---------------- */
function stats() {
  let lan = 0, world = 0, playing = 0;
  for (const [k, q] of queues) { if (k === 'world') world += q.length; else lan += q.length; }
  for (const c of clients) if (c.room) playing++;
  return { online: clients.size, waitingLan: lan, waitingWorld: world, playing };
}
let statsTimer = null;
function broadcastStats() {
  if (statsTimer) return;
  statsTimer = setTimeout(() => {
    statsTimer = null;
    const s = Object.assign({ t: 'stats' }, stats());
    for (const c of clients) if (!c.room) send(c, s);
  }, 200);
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n数独世界对战服务器已启动，端口 ${PORT}`);
  console.log(`  本机访问：      http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  局域网设备访问：http://${a.address}:${PORT}`);
  console.log('按 Ctrl+C 停止服务器\n');
});
