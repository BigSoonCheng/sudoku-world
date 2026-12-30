'use strict';
function createWorld({ database, sendRaw, closeRaw, matchStepMs = 10000 }) {
let nextId = 1;
const clients = new Set();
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
const MATCH_STEP_MS = matchStepMs;
const LEVEL_RANGES = [3, 6, 10, 50];
const RATING_RANGES = [100, 200, 400, 99999];   // 对战段位分（ELO）差距，与等级同步放宽
const stepOf = waitMs => Math.min(LEVEL_RANGES.length - 1, Math.floor(waitMs / MATCH_STEP_MS));
const levelRange = waitMs => LEVEL_RANGES[stepOf(waitMs)];

/* ---------------- 匹配与房间 ---------------- */
const worldQueue = [];
function leaveQueue(c) {
  if (!c.queue) return;
  const i = worldQueue.indexOf(c);
  if (i >= 0) worldQueue.splice(i, 1);
  c.queue = null;
}
function joinQueue(c) {
  leaveQueue(c);
  c.queuedAt = Date.now();
  worldQueue.push(c); c.queue = 'world';
  send(c, { t: 'queued', scope: 'world', ranges: LEVEL_RANGES, ratingRanges: RATING_RANGES, stepMs: MATCH_STEP_MS });
  tryMatch();
  broadcastStats();
}
// 在一个队列里按「等级差、段位分差都在双方当前可接受范围内，且差距最小」配对
function tryMatch() {
  const q = worldQueue; if (q.length < 2) return;
  const now = Date.now();
  q.sort((a, b) => a.queuedAt - b.queuedAt);
  for (let i = 0; i < q.length; i++) {
    const a = q[i]; let best = null, bestDiff = Infinity;
    for (let j = 0; j < q.length; j++) {
      const b = q[j]; if (b === a || b.closed || b.accountId === a.accountId) continue;
      const step = Math.max(stepOf(now - a.queuedAt), stepOf(now - b.queuedAt));
      const dl = Math.abs(a.level - b.level), dr = Math.abs(a.rating - b.rating);
      if (dl > LEVEL_RANGES[step] || dr > RATING_RANGES[step]) continue;
      const diff = dl * 30 + dr;                          // 1 级约等于 30 段位分
      if (diff < bestDiff) { best = b; bestDiff = diff; }
    }
    if (best) {
      leaveQueue(a); leaveQueue(best);
      createRoom(a, best);
      return tryMatch();
    }
  }
}

function createRoom(a, b) {
  const scope = 'world';
  const room = { scope, players: [a, b], levelIdx: 2, propRoom: true, propLimit: 5, peekPending: [false, false], conf: [false, false], state: 'setup', finish: [null, null], solved: [0, 0], finishAt: null };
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
  room.finishAt = null;
  if (opp && opp.room === room) {
    if (room.state === 'playing') {
      room.state = 'done';
      send(opp, { t: 'result', outcome: 'win', reason: 'opp_quit', oppSolved: room.solved[c.idx] });
    } else send(opp, { t: 'opp_left' });
    opp.room = null;
  }
}
function decide(room) {
  room.finishAt = null;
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
  const account = database.findUser(c.accountId);
  if (account) c.name = account.username;
  if (typeof m.avatar === 'string' && /^[a-z0-9]{1,16}$/.test(m.avatar)) c.avatar = m.avatar;   // 只接受预设头像的种子，不转发上传图片
}
function onMessage(c, text) {
  if (!database.resolveSession(c.token)) return closeClient(c, 1008);
  let m;
  try { m = JSON.parse(text); } catch (e) { return; }
  if (!m || typeof m.t !== 'string') return;
  const room = c.room;
  switch (m.t) {
    case 'queue':
      if (c.isGuest || !database.resolveSession(c.token)) return;
      if (room || m.scope !== 'world') return;
      setProfile(c, m);
      if (int(m.level, 1, 50)) c.level = m.level;
      if (int(m.rating, 0, 5000)) c.rating = m.rating;
      return joinQueue(c);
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
      if (!room.finishAt) room.finishAt = Date.now() + TIE_WINDOW_MS;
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
  let playing = 0;
  for (const c of clients) if (c.room) playing++;
  return { online: clients.size, waitingWorld: worldQueue.length, playing };
}

  function send(c, obj) {
    if (c && !c.closed) { try { sendRaw(c, obj); } catch { drop(c); } }
  }
  function closeClient(c, code = 1000) { closeRaw(c, code); drop(c); }
  function drop(c) {
    if (!c || c.closed) return;
    c.closed = true; clients.delete(c); leaveQueue(c); leaveRoom(c); broadcastStats();
  }
  function open(account, token, socket) {
    const c = { id: nextId++, token, accountId: account.id, isGuest: !!account.is_guest, socket,
      name: account.username, level: 1, rating: 1000, avatar: '', lastNews: 0, lastEmote: 0,
      queue: null, room: null, idx: 0, alive: Date.now(), closed: false };
    clients.add(c);
    send(c, { t: 'welcome', id: c.id });
    if (recentNews.length) send(c, { t: 'news_list', list: recentNews });
    broadcastStats();
    return c;
  }
  function broadcastStats() {
    const s = { t: 'stats', ...stats() };
    for (const c of clients) if (!c.room) send(c, s);
  }
  function tick() {
    const rooms = new Set([...clients].map(c => c.room).filter(Boolean));
    for (const room of rooms) if (room.finishAt && room.finishAt <= Date.now()) decide(room);
    tryMatch();
  }
  function nextAlarm() {
    const deadlines = [...clients].map(c => c.room?.finishAt).filter(Boolean);
    const now = Date.now();
    for (const c of worldQueue) {
      const step = stepOf(now - c.queuedAt);
      if (step < LEVEL_RANGES.length - 1 && worldQueue.some(other => other.accountId !== c.accountId)) deadlines.push(c.queuedAt + (step + 1) * MATCH_STEP_MS);
    }
    return deadlines.length ? Math.min(...deadlines) : null;
  }
  function snapshot() {
    const rooms = [...new Set([...clients].map(c => c.room).filter(Boolean))];
    return { nextId, recentNews, queue: worldQueue.map(c => c.id),
      clients: [...clients].map(c => { const { socket, token, room, buf, frags, ...fields } = c; return { ...fields, room: rooms.indexOf(room) }; }),
      rooms: rooms.map(room => ({ ...room, players: room.players.map(c => c.id) })) };
  }
  function restore(saved, sockets) {
    if (!saved) return;
    nextId = saved.nextId || 1;
    recentNews.splice(0, recentNews.length, ...(saved.recentNews || []));
    const byId = new Map();
    for (const fields of saved.clients || []) {
      const socket = sockets.get(fields.id);
      if (!socket) continue;
      const c = { ...fields, token: socket.deserializeAttachment?.()?.token || '', socket, room: null, queue: null, closed: false };
      clients.add(c); byId.set(c.id, c);
    }
    for (const raw of saved.rooms || []) {
      const players = raw.players.map(id => byId.get(id));
      if (players.some(p => !p)) { for (const p of players) if (p) send(p, { t: 'opp_left' }); continue; }
      const room = { ...raw, players };
      players.forEach((p, i) => { p.room = room; p.idx = i; });
    }
    for (const id of saved.queue || []) {
      const c = byId.get(id);
      if (c && !c.room) { worldQueue.push(c); c.queue = 'world'; }
    }
  }
  function disable(id, reason) {
    for (const c of [...clients]) if (c.accountId === id) { send(c, { t: 'account_disabled', reason: reason || '' }); closeClient(c, 1008); }
  }
  return { clients, open, message: onMessage, disconnect: drop, stats, tick, nextAlarm, snapshot, restore, disable };
}
module.exports = { createWorld };
