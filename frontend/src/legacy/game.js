import { petImageHTML, petSpriteBounds, drawPetSprite, mountPetMotionPreview, preparePetSprite } from './pet-art.js';
import { yardPetAction } from './pet-sequence-core.mjs';
import { projectPetSpace, unprojectPetSpace, createPetRoute, samplePetRoute, dampSpace, petFlightProgress } from './pet-space-core.mjs';
import { drawPetLandscape } from './pet-landscape.js';

export function startGame() {
'use strict';
/* ==================== 工具函数 ==================== */
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const pad2 = n => String(n).padStart(2, '0');
const fmtTime = s => { s = Math.max(0, Math.floor(s)); return pad2(Math.floor(s / 60)) + ':' + pad2(s % 60); };
const fmtTimeCN = s => { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 60)}分${pad2(s % 60)}秒`; };
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const copy2D = b => b.map(r => r.slice());
const to2D = flat => Array.from({ length: 9 }, (_, r) => flat.slice(r * 9, r * 9 + 9));
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function timeAgo(t) {
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return '刚刚'; if (m < 60) return m + '分钟前';
  const h = Math.floor(m / 60); if (h < 24) return h + '小时前';
  return Math.floor(h / 24) + '天前';
}

/* ==================== 难度配置 LEVELS ==================== */
const LEVELS = [
  { name: '入门', holes: 25, hints: 3, unlock: null, required: 0, color: '#22c55e' },
  { name: '容易', holes: 35, hints: 3, unlock: null, required: 0, color: '#10b981' },
  { name: '中等', holes: 45, hints: 2, unlock: null, required: 0, color: '#3b82f6' },
  { name: '困难', holes: 52, hints: 2, unlock: 2, required: 1, color: '#6366f1' },
  { name: '专家', holes: 58, hints: 1, unlock: 3, required: 1, color: '#a855f7' },
  { name: '大师', holes: 62, hints: 1, unlock: 4, required: 1, color: '#f97316' },
  { name: '极限', holes: 66, hints: 0, unlock: 5, required: 1, color: '#ef4444' }
];

/* ==================== 等级系统 LEVEL_DATA (1-50级) ==================== */
const TIERS = [
  { title: '青铜新星', icon: '🥉' }, { title: '白银先锋', icon: '🥈' }, { title: '黄金领主', icon: '🥇' },
  { title: '铂金战神', icon: '💎' }, { title: '璀璨传奇', icon: '👑' }
];
// 每段：[首级升级所需, 本段升级所需合计, 本段级数]，保证累计积分落在文档给出的节点
// Lv.11 = 26,400  Lv.21 = 104,800  Lv.31 = 260,800  Lv.41 = 497,600  Lv.50 = 821,600
const LEVEL_DATA = (() => {
  const segs = [[480, 26400, 10], [4800, 78400, 10], [11200, 156000, 10], [19200, 236800, 10], [28000, 324000, 9]];
  const data = []; let cum = 0, lv = 1;
  segs.forEach(([first, sum, n], si) => {
    const d = (sum - first * n) / (n * (n - 1) / 2);
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const req = i === n - 1 ? sum - acc : Math.round((first + d * i) / 10) * 10;
      acc += req;
      data.push({ level: lv++, title: TIERS[si].title, icon: TIERS[si].icon, req, cumulative: cum });
      cum += req;
    }
  });
  data.push({ level: 50, title: TIERS[4].title, icon: TIERS[4].icon, req: 0, cumulative: cum });
  return data;
})();

function getLevelInfo(score) {
  let cur = LEVEL_DATA[0];
  for (const d of LEVEL_DATA) { if (score >= d.cumulative) cur = d; else break; }
  const into = score - cur.cumulative;
  const progress = cur.req ? Math.min(into / cur.req, 1) : 1;
  return { level: cur.level, title: cur.title, icon: cur.icon, progress, req: cur.req, cumulative: cur.cumulative, nextReq: cur.req ? cur.req - into : 0, into };
}

/* ==================== 数独核心算法 ==================== */
function isValid(board, row, col, num) {
  for (let i = 0; i < 9; i++) {
    if (i !== col && board[row][i] === num) return false;
    if (i !== row && board[i][col] === num) return false;
  }
  const br = row - row % 3, bc = col - col % 3;
  for (let r = br; r < br + 3; r++)
    for (let c = bc; c < bc + 3; c++)
      if ((r !== row || c !== col) && board[r][c] === num) return false;
  return true;
}

// 回溯法填充完整解
function fillBoard(board) {
  for (let i = 0; i < 81; i++) {
    const r = Math.floor(i / 9), c = i % 9;
    if (board[r][c] !== 0) continue;
    for (const n of shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9])) {
      if (isValid(board, r, c, n)) {
        board[r][c] = n;
        if (fillBoard(board)) return true;
        board[r][c] = 0;
      }
    }
    return false;
  }
  return true;
}

// 位运算 + 最少候选优先的求解器：统计解的个数（最多 limit 个），out.sol 返回第一个解
const BOX_OF = Array.from({ length: 81 }, (_, i) => Math.floor(Math.floor(i / 9) / 3) * 3 + Math.floor((i % 9) / 3));
function popcount(m) { let c = 0; while (m) { m &= m - 1; c++; } return c; }
function solveCount(flat, limit = 2, out = null) {
  const g = flat.slice(), rows = new Array(9).fill(0), cols = new Array(9).fill(0), boxes = new Array(9).fill(0);
  for (let i = 0; i < 81; i++) {
    const v = g[i]; if (!v) continue;
    const bit = 1 << v, r = Math.floor(i / 9), c = i % 9, b = BOX_OF[i];
    if ((rows[r] | cols[c] | boxes[b]) & bit) return 0;
    rows[r] |= bit; cols[c] |= bit; boxes[b] |= bit;
  }
  let count = 0;
  (function rec() {
    let best = -1, bestMask = 0, bestCnt = 10;
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      const m = ~(rows[Math.floor(i / 9)] | cols[i % 9] | boxes[BOX_OF[i]]) & 0x3FE;
      const cnt = popcount(m);
      if (cnt < bestCnt) { best = i; bestMask = m; bestCnt = cnt; if (cnt <= 1) break; }
    }
    if (best < 0) { count++; if (out && !out.sol) out.sol = g.slice(); return; }
    if (bestCnt === 0) return;
    const r = Math.floor(best / 9), c = best % 9, b = BOX_OF[best];
    for (let n = 1; n <= 9; n++) {
      const bit = 1 << n; if (!(bestMask & bit)) continue;
      rows[r] |= bit; cols[c] |= bit; boxes[b] |= bit; g[best] = n;
      rec();
      rows[r] &= ~bit; cols[c] &= ~bit; boxes[b] &= ~bit; g[best] = 0;
      if (count >= limit) return;
    }
  })();
  return count;
}

// 生成数独：先回溯生成完整解，再按难度挖空。尽量保证唯一解；
// 挖空数超过唯一解上限时（如极限 66 空），剩余格子直接挖空，并标记 unique=false。
function generateSudoku(holes) {
  let best = null;
  for (let attempt = 0; attempt < 20; attempt++) {
    const board = Array.from({ length: 9 }, () => Array(9).fill(0));
    fillBoard(board);
    const puzzle = board.flat();
    let removed = 0;
    for (const i of shuffle([...Array(81).keys()])) {
      if (removed >= holes) break;
      const v = puzzle[i]; puzzle[i] = 0;
      if (solveCount(puzzle, 2) === 1) removed++; else puzzle[i] = v;
    }
    if (!best || removed > best.removed) best = { solution: board, puzzle, removed };
    if (removed >= holes) break;
  }
  const { solution, puzzle } = best;
  let removed = best.removed;
  const unique = removed >= holes;
  for (const i of shuffle([...Array(81).keys()])) {
    if (removed >= holes) break;
    if (puzzle[i]) { puzzle[i] = 0; removed++; }
  }
  return { solution, puzzle: to2D(puzzle), unique };
}

function countSolved(board, solution) {
  let n = 0;
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) if (board[r][c] && board[r][c] === solution[r][c]) n++;
  return n;
}

function candidatesOf(board, r, c) {
  const s = [];
  for (let n = 1; n <= 9; n++) if (isValid(board, r, c, n)) s.push(n);
  return s;
}

// 解题思路：只根据当前棋盘推理，不读取答案
function analyzeBoard(board) {
  const pos = (r, c) => `第${r + 1}行第${c + 1}列`;
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
    const v = board[r][c];
    if (v && !isValid(board, r, c, v))
      return { r, c, text: `${pos(r, c)}的 ${v} 与同一行、列或宫内的另一个 ${v} 冲突，请先修正这里。` };
  }
  const cands = Array.from({ length: 9 }, (_, r) => Array.from({ length: 9 }, (_, c) => board[r][c] ? null : candidatesOf(board, r, c)));
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
    if (cands[r][c] && cands[r][c].length === 0)
      return { r, c, text: `${pos(r, c)}已经没有任何可填的数字，说明之前某一步填错了，建议撤销几步再检查。` };
  }
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
    if (cands[r][c] && cands[r][c].length === 1) {
      const n = cands[r][c][0];
      return { r, c, text: `【裸单】${pos(r, c)}所在的行、列和宫已经出现了除 ${n} 以外的所有数字，所以这里只能填 ${n}。` };
    }
  }
  const units = [];
  for (let i = 0; i < 9; i++) {
    units.push({ name: `第${i + 1}行`, cells: Array.from({ length: 9 }, (_, j) => [i, j]) });
    units.push({ name: `第${i + 1}列`, cells: Array.from({ length: 9 }, (_, j) => [j, i]) });
    const br = Math.floor(i / 3) * 3, bc = (i % 3) * 3;
    units.push({ name: `第${i + 1}宫`, cells: Array.from({ length: 9 }, (_, j) => [br + Math.floor(j / 3), bc + j % 3]) });
  }
  for (const u of units) {
    for (let n = 1; n <= 9; n++) {
      if (u.cells.some(([r, c]) => board[r][c] === n)) continue;
      const spots = u.cells.filter(([r, c]) => cands[r][c] && cands[r][c].includes(n));
      if (spots.length === 1) {
        const [r, c] = spots[0];
        return { r, c, text: `【隐性唯一数】在${u.name}中，数字 ${n} 只能放在${pos(r, c)}，其他空格都被同行、同列或同宫的 ${n} 排除了。` };
      }
    }
  }
  return { text: '当前局面没有找到裸单或隐性唯一数。可以点「候选」重算所有空格的候选数，再尝试数对、区块排除等进阶技巧。' };
}

/* ==================== 数据持久化 ==================== */
const KEY_USERS = 'sudoku_world_users', KEY_CUR = 'sudoku_world_current', KEY_GUEST = 'sudoku_world_guest';
// 铜板：新账号赠送 100；个人巅峰通关按难度奖励；世界对战按结果奖励
const START_COINS = 100;
const PEAK_COIN_REWARD = [10, 15, 20, 25, 30, 40, 50];
const BATTLE_COIN_REWARD = { win: lv => 20 + lv * 5, tie: () => 10, lose: () => 5, quit: () => 0 };
/* ---------- 对战段位分（ELO） ---------- */
const ELO_K = 32;
function eloDelta(me, opp, result) {
  const expect = 1 / (1 + Math.pow(10, (opp - me) / 400));
  const score = result === 'win' ? 1 : result === 'tie' ? 0.5 : 0;
  return Math.round(ELO_K * (score - expect));
}
const RATING_TIERS = [[0, '青铜'], [1100, '白银'], [1250, '黄金'], [1400, '铂金'], [1600, '钻石'], [1800, '王者']];
const ratingTier = r => RATING_TIERS.filter(t => r >= t[0]).pop()[1];
/* ---------- 每日签到 / 每日任务 ---------- */
const SIGN_REWARD = [10, 15, 20, 30, 40, 50, 70];
const DAILY_TASKS = [
  { id: 'peak', name: '通关 1 局个人巅峰', need: 1, reward: 20 },
  { id: 'battle', name: '完成 2 局对战', need: 2, reward: 20 },
  { id: 'win', name: '赢得 1 局对战', need: 1, reward: 30 },
  { id: 'props', name: '对战中使用 3 个道具', need: 3, reward: 15 }
];
const dayStr = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const yesterdayStr = () => { const d = new Date(); d.setDate(d.getDate() - 1); return dayStr(d); };
function ensureDaily(u) {
  if (u.daily.date !== dayStr()) u.daily = { date: dayStr(), prog: {}, claimed: {} };
  return u.daily;
}
function trackDaily(id, n = 1) {
  const u = currentUser; if (!u || u.isGuest) return;
  const d = ensureDaily(u), T = DAILY_TASKS.find(t => t.id === id); if (!T) return;
  const before = d.prog[id] || 0;
  d.prog[id] = Math.min(T.need, before + n);
  if (before < T.need && d.prog[id] >= T.need) setTimeout(() => showToast(`📋 每日任务完成：${T.name}，去「我的」领取 ${T.reward} 铜板`), 2500);
}
// 签到：连续签到天数 1-7 循环，奖励递增；断签从第 1 天重新开始
function signStatus(u) {
  const signed = u.signin.last === dayStr();
  const cont = signed || u.signin.last === yesterdayStr();
  const streak = cont ? u.signin.streak : 0;
  return { signed, streak, nextDay: signed ? streak : (streak % 7) + 1 };
}
function doSignIn() {
  const u = currentUser; if (!u || u.isGuest) return;
  const st = signStatus(u); if (st.signed) return;
  const reward = SIGN_REWARD[st.nextDay - 1];
  u.signin = { last: dayStr(), streak: st.nextDay };
  u.coins += reward; addActivity(`每日签到第 ${st.nextDay} 天，+${reward} 铜板`);
  saveUsers(); SFX.coin(); showToast(`📅 签到成功！连续第 ${st.nextDay} 天，+${reward} 铜板`);
  renderMe();
}
function claimDaily(id) {
  const u = currentUser; if (!u || u.isGuest) return;
  const d = ensureDaily(u), T = DAILY_TASKS.find(t => t.id === id);
  if (!T || d.claimed[id] || (d.prog[id] || 0) < T.need) return;
  d.claimed[id] = true; u.coins += T.reward;
  addActivity(`完成每日任务「${T.name}」，+${T.reward} 铜板`);
  saveUsers(); SFX.coin(); showToast(`🪙 +${T.reward} 铜板`); renderMe();
}
let usersDB = [], currentUser = null;

function readJSON(key, def) {
  if (key === KEY_USERS) return window.__SUDOKU_BOOTSTRAP ? window.__SUDOKU_BOOTSTRAP.users : def;
  if (key.startsWith('peak_save_') && currentUser && key === 'peak_save_' + currentUser.id) return currentUser.peakSave || def;
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : def; } catch (e) { return def; }
}
function writeJSON(key, val) {
  if (key === KEY_USERS) return true;
  if (key.startsWith('peak_save_') && currentUser && key === 'peak_save_' + currentUser.id) {
    currentUser.peakSave = val; saveUsers(); return true;
  }
  try { localStorage.setItem(key, JSON.stringify(val)); return true; }
  catch (e) { showToast('本地存储空间不足，保存失败'); return false; }
}
function normalizeUser(u) {
  const o = Object.assign({
    totalScore: 0, gamesPlayed: 0, wins: 0, bestScore: 0, expLevel: 0, totalTime: 0, coins: START_COINS,
    isGuest: false, activities: [], lastLogin: new Date().toISOString()
  }, u);
  ['completedCount', 'highScores', 'bestTimes'].forEach(k => { if (!Array.isArray(o[k]) || o[k].length !== 7) o[k] = Array(7).fill(0); });
  if (!Array.isArray(o.activities)) o.activities = [];
  // 道具库存（商城购买）
  if (!Number.isFinite(o.rating)) o.rating = 1000;                       // 对战段位分
  if (!Array.isArray(o.history)) o.history = [];                          // 最近 20 场对战战报
  if (!o.signin || typeof o.signin !== 'object') o.signin = { last: '', streak: 0 };
  if (!o.daily || typeof o.daily !== 'object') o.daily = { date: '', prog: {}, claimed: {} };
  if (!o.bought || typeof o.bought !== 'object') o.bought = {};           // 限购礼包
  // 头像：注册用户没有头像时随机分配一个卡通头像
  if (!o.avatar || typeof o.avatar !== 'object' || !(o.avatar.img || (o.avatar.seed && AV_SEED_RE.test(o.avatar.seed)))) o.avatar = o.isGuest ? null : { seed: randSeed() };
  // 宠物
  if (!o.pets || typeof o.pets !== 'object') o.pets = {};
  Object.keys(o.pets).forEach(k => { const p = o.pets[k]; if (!PETS[k] || !p) delete o.pets[k]; else { p.lv = Math.max(1, Math.min(PET_MAX, p.lv | 0)); p.exp = Math.max(0, p.exp | 0); if (!p.fed || typeof p.fed.d !== 'string' || !Number.isInteger(p.fed.n)) p.fed = { d: '', n: 0 }; } });
  if (!o.pets[o.petActive]) o.petActive = Object.keys(o.pets)[0] || '';
  o.food = Object.assign({ biscuit: 0, meat: 0, fruit: 0 }, o.food && typeof o.food === 'object' ? o.food : {});
  o.items = Object.assign({ smokeS: 0, smokeM: 0, smokeL: 0, swap: 0, peek: 0, freeze: 0, shield: 0, cleanse: 0, hint: 0 },o.items && typeof o.items === 'object' ? o.items : {});
  return o;
}
function loadUsers() { const arr = readJSON(KEY_USERS, []); usersDB = Array.isArray(arr) ? arr.filter(u => u && u.id).map(normalizeUser) : []; return usersDB; }
function saveUsers() {
  if (!currentUser || !window.SudokuApi) return;
  window.SudokuApi.saveUser(currentUser);
}
function getCurrentUser() { const id = localStorage.getItem(KEY_CUR); return usersDB.find(u => u.id === id) || null; }
function setCurrentUser(userId) { localStorage.setItem(KEY_CUR, userId); currentUser = getCurrentUser(); }
function createUser(username, isGuest, credentials = {}) {
  return normalizeUser({ id: 'usr_' + Date.now() + Math.random().toString(36).slice(2, 6), username, isGuest,
    passwordSalt: credentials.salt || '', passwordHash: credentials.hash || '' });
}
function addActivity(text) {
  if (!currentUser) return;
  currentUser.activities.unshift({ t: Date.now(), text });
  if (currentUser.activities.length > 20) currentUser.activities.length = 20;
}
function isUnlocked(i) {
  const L = LEVELS[i];
  return L.unlock === null || (currentUser && currentUser.completedCount[L.unlock] >= L.required);
}
function recommendedLevel() { return currentUser ? ({ 1: 0, 2: 1, 3: 2 }[currentUser.expLevel] ?? -1) : -1; }

/* ==================== 通用 UI ==================== */
let toastTimer = null;
function showToast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
}
// buttons: [{ text, cls, onClick }]；html 内的用户数据必须由调用方转义
function showModal({ title, html = '', buttons = [{ text: '确定' }] }) {
  const m = $('modal');
  m.innerHTML = `<h2>${title}</h2><div class="modal-body">${html}</div><div class="modal-btns"></div>`;
  const box = m.querySelector('.modal-btns');
  buttons.forEach(b => {
    const el = document.createElement('button');
    el.className = 'btn ' + (b.cls || ''); el.textContent = b.text;
    el.onclick = () => { closeModal(); if (b.onClick) b.onClick(); };
    box.appendChild(el);
  });
  $('modalMask').classList.remove('hidden');
}
function closeModal() { $('modalMask').classList.add('hidden'); }
const isModalOpen = () => !$('modalMask').classList.contains('hidden');
function withLoading(fn) {
  $('loading').classList.remove('hidden');
  setTimeout(() => { try { fn(); } finally { $('loading').classList.add('hidden'); } }, 40);
}

/* ==================== 货币：100 铜 = 1 银，100 银 = 1 金（内部统一按铜板存储） ==================== */
const SILVER = 100, GOLD = 10000;
function moneyParts(n) { n = Math.max(0, Math.floor(n)); return [Math.floor(n / GOLD), Math.floor(n % GOLD / SILVER), n % SILVER]; }
function money(n) {
  const [g, sv, c] = moneyParts(n), p = [];
  if (g) p.push(`<span class="mg"><i></i>${g}金</span>`);
  if (sv) p.push(`<span class="ms"><i></i>${sv}银</span>`);
  if (c || !p.length) p.push(`<span class="mc"><i></i>${c}铜</span>`);
  return `<span class="money" title="${Math.floor(n)} 铜板">${p.join('')}</span>`;
}
function moneyText(n) { const [g, sv, c] = moneyParts(n); return [g && g + '金', sv && sv + '银', (c || (!g && !sv)) && c + '铜'].filter(Boolean).join(' '); }

/* ==================== 头像：注册后随机分配卡通头像，也可上传本地图片 ==================== */
function hash32(str) { let h = 2166136261; for (const ch of str) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
const randSeed = () => Math.random().toString(36).slice(2, 10);
function genAvatar(seed) {
  const h = hash32(seed), hue = h % 360, b = k => (h >>> k) & 3;
  const skin = ['#fde2c8', '#f6d1a8', '#e8b88a', '#fff1e6', '#d9f99d', '#c7d2fe', '#fecdd3', '#bae6fd'][(h >>> 9) & 7];
  const ink = '#1e293b';
  const eyes = [
    `<circle cx="15" cy="22" r="1.9" fill="${ink}"/><circle cx="25" cy="22" r="1.9" fill="${ink}"/>`,
    `<path d="M12.8 22.5q2.2-2.8 4.4 0M22.8 22.5q2.2-2.8 4.4 0" stroke="${ink}" stroke-width="1.6" fill="none" stroke-linecap="round"/>`,
    `<circle cx="15" cy="21.5" r="2.7" fill="${ink}"/><circle cx="25" cy="21.5" r="2.7" fill="${ink}"/><circle cx="15.9" cy="20.6" r=".95" fill="#fff"/><circle cx="25.9" cy="20.6" r=".95" fill="#fff"/>`,
    `<circle cx="15" cy="22" r="1.9" fill="${ink}"/><path d="M22.8 22.5q2.2-2.8 4.4 0" stroke="${ink}" stroke-width="1.6" fill="none" stroke-linecap="round"/>`][b(1)];
  const mouth = [
    `<path d="M16 27q4 3.6 8 0" stroke="${ink}" stroke-width="1.5" fill="none" stroke-linecap="round"/>`,
    `<path d="M16 26.5q4 5.5 8 0z" fill="#be123c"/>`,
    `<path d="M16 27q2 2 4 0q2 2 4 0" stroke="${ink}" stroke-width="1.3" fill="none" stroke-linecap="round"/>`,
    `<circle cx="20" cy="28" r="1.7" fill="${ink}"/>`][b(3)];
  const hc = `hsl(${(hue + 180) % 360},55%,38%)`;
  const hair = ['',
    `<path d="M18 10.5q1.5-5.5 5.5-2.5q-2.5 0-2.8 3" fill="${hc}"/>`,
    `<path d="M7.5 19q0-11 12.5-11t12.5 11z" fill="${hc}"/><rect x="5" y="17.5" width="30" height="3" rx="1.5" fill="${hc}"/>`,
    `<path d="M7 22q0-13 13-13t13 13q-4-6-13-6t-13 6z" fill="${hc}"/>`][b(5)];
  const cheeks = (h >>> 7) & 1 ? '<circle cx="12" cy="26" r="2" fill="#fda4af" opacity=".8"/><circle cx="28" cy="26" r="2" fill="#fda4af" opacity=".8"/>' : '';
  return `<svg viewBox="0 0 40 40"><rect width="40" height="40" fill="hsl(${hue},70%,74%)"/><circle cx="20" cy="22.5" r="13" fill="${skin}"/>${hair}${eyes}${mouth}${cheeks}</svg>`;
}
const AV_SEED_RE = /^[a-z0-9]{1,16}$/;
// av: { seed } 预设头像 / { img } 上传图片；name 用于无头像时显示首字
function avatarHTML(cls, av, name, attrs = '', tag = 'div') {
  const inner = av && av.img ? `<span class="av-in"><img src="${esc(av.img)}" alt=""></span>`
    : av && av.seed && AV_SEED_RE.test(av.seed) ? `<span class="av-in">${genAvatar(av.seed)}</span>` : esc([...(name || '?')][0] || '?');
  return `<${tag} class="${cls}${av && (av.img || av.seed) ? ' has-img' : ''}" ${attrs}>${inner}</${tag}>`;
}
// 上传图片：裁剪成 128×128 的 JPEG，避免占用太多本地存储
function imageToAvatar(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) return reject(new Error('请选择图片文件'));
    if (file.size > 10 * 1024 * 1024) return reject(new Error('图片不能超过 10MB'));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('读取图片失败'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('无法识别这张图片'));
      img.onload = () => {
        const S = 128, cv = document.createElement('canvas'); cv.width = cv.height = S;
        const k = Math.min(img.width, img.height), ctx = cv.getContext('2d');
        ctx.drawImage(img, (img.width - k) / 2, (img.height - k) / 2, k, k, 0, 0, S, S);
        resolve(cv.toDataURL('image/jpeg', 0.85));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
function openAvatarModal() {
  const u = currentUser; if (!u) return;
  if (u.isGuest) return switchAccount();
  let seeds = [u.avatar && u.avatar.seed, ...Array.from({ length: 11 }, randSeed)].filter(Boolean).slice(0, 12);
  while (seeds.length < 12) seeds.push(randSeed());
  const draw = () => {
    const m = $('modal');
    m.querySelector('#avCur').outerHTML = avatarHTML('av-cur', u.avatar, u.username, 'id="avCur"');
    m.querySelector('#avGrid').innerHTML = seeds.map(sd => `<button data-seed="${sd}" class="${u.avatar && u.avatar.seed === sd ? 'on' : ''}"><span class="av-in">${genAvatar(sd)}</span></button>`).join('');
    m.querySelectorAll('[data-seed]').forEach(b => b.onclick = () => setAvatar({ seed: b.dataset.seed }));
  };
  const setAvatar = av => { u.avatar = av; saveUsers(); netHello(); draw(); if (curTab === 'me') renderMe(); };
  showModal({
    title: '更换头像',
    html: `<div id="avCur"></div><div class="muted" style="text-align:center">${esc(u.username)}</div>
      <div class="av-grid" id="avGrid"></div>
      <div class="row"><button class="btn secondary" id="avRoll">🎲 换一批</button><button class="btn secondary" id="avUp">📁 上传本地图片</button></div>
      <input type="file" id="avFile" accept="image/*" hidden>`,
    buttons: [{ text: '切换账号', cls: 'ghost', onClick: () => setTimeout(switchAccount, 0) }, { text: '完成' }]
  });
  draw();
  $('avRoll').onclick = () => { seeds = Array.from({ length: 12 }, randSeed); draw(); };
  $('avUp').onclick = () => $('avFile').click();
  $('avFile').onchange = e => {
    imageToAvatar(e.target.files[0]).then(img => { setAvatar({ img }); showToast('头像已更新'); }).catch(err => showToast(err.message));
  };
}

/* ==================== 跑马灯：升级、对战胜负、宠物等消息（本机 + 对战服务器全服广播） ==================== */
const KEY_FEED = 'sudoku_world_feed';
const MQ_TIPS = ['欢迎来到数独世界！每天签到可以领取铜板', '宠物 Lv.3 起会在对局中帮你捡道具', '对战中点 😊 可以给对手发表情', '100 铜 = 1 银，100 银 = 1 金'];
const MQ = { hot: [], remote: [], tipIdx: 0, poolIdx: 0, busy: false };
function newsHTML(it) {
  const who = `<span class="who">${esc(String(it.name || '玩家').slice(0, 12))}</span>`, n = Number.isInteger(it.n) ? it.n : 0;
  const scope = it.k === 'world' ? '世界对战' : '对战', pet = PETS[it.k];
  const T = {
    levelup: `🎉 ${who} 升级到 Lv.${n}！`,
    win: `🏆 ${who} 在${scope}中获胜！`,
    lose: `😅 ${who} 在${scope}中惜败，下次加油`,
    tie: `🤝 ${who} 在${scope}中打成平局`,
    peak: LEVELS[n] ? `🏔️ ${who} 通关了个人巅峰「${LEVELS[n].name}」` : '',
    pet: pet ? `🐾 ${who} 领养了宠物「${pet.name}」` : '',
    petlv: pet ? `🐾 ${who} 的${pet.name}升到了 Lv.${n}` : '',
    tier: RATING_TIERS[n] ? `⚔️ ${who} 晋升为「${RATING_TIERS[n][1]}」段位` : ''
  };
  return T[it.kind] || '';
}
function loadFeed() { const a = readJSON(KEY_FEED, []); return Array.isArray(a) ? a.filter(x => x && typeof x.kind === 'string') : []; }
function pushNews(kind, n, k) {
  const u = currentUser; if (!u || u.isGuest) return;
  const it = { name: u.username, kind, at: Date.now() };
  if (Number.isInteger(n)) it.n = n;
  if (k) it.k = k;
  const feed = loadFeed(); feed.unshift(it); if (feed.length > 30) feed.length = 30;
  writeJSON(KEY_FEED, feed);
  MQ.hot.push(it); mqKick();
  NET.send({ t: 'news', kind, n: it.n, k: it.k });
}
function onRemoteNews(it, hot) {
  if (!it || typeof it.kind !== 'string' || !newsHTML(it)) return;
  MQ.remote.unshift(it); if (MQ.remote.length > 20) MQ.remote.length = 20;
  if (hot) { MQ.hot.push(it); mqKick(); }
}
function mqNext() {
  const box = $('mqBox'); if (!box) return;
  let html = '', hot = false;
  while (MQ.hot.length && !html) { html = newsHTML(MQ.hot.shift()); hot = true; }
  if (!html) {
    const pool = [...loadFeed(), ...MQ.remote].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 15).map(newsHTML).filter(Boolean);
    if (pool.length && MQ.poolIdx % (pool.length + 1) !== pool.length) html = pool[MQ.poolIdx % (pool.length + 1)];
    else html = '💡 ' + MQ_TIPS[MQ.tipIdx++ % MQ_TIPS.length];
    MQ.poolIdx++;
  }
  const t = document.createElement('span');
  t.className = 'mq-t' + (hot ? ' hot' : ''); t.innerHTML = html;
  box.innerHTML = ''; box.appendChild(t);
  const W = box.clientWidth || 360, w = t.scrollWidth || html.length * 7;
  t.style.setProperty('--mqs', W + 'px'); t.style.setProperty('--mqe', -w + 'px');
  t.style.setProperty('--mqd', ((W + w) / 65).toFixed(1) + 's');
  MQ.busy = true;
  t.addEventListener('animationend', () => { MQ.busy = false; setTimeout(mqNext, 500); }, { once: true });
}
function mqKick() { if (!MQ.busy) mqNext(); }
// 连接到对战服务器（如果有）以接收全服跑马灯；连接成功后登记昵称和预设头像
function netHello() {
  const u = currentUser; if (!u || u.isGuest) return;
  NET.send({ t: 'hello', name: u.username, avatar: u.avatar && u.avatar.seed ? u.avatar.seed : '' });
}
function netAutoConnect() { if (NET.status === 'idle' && NET.url()) NET.connect().catch(() => { }); else netHello(); }

/* ==================== 宠物 ==================== */
// 宠物以铜板定价，让日常签到与对局奖励也能逐步解锁陪伴；drop = 寻宝概率，mult = 经验加成
const PETS = {
  dog: { name: '小狗', price: 400, drop: 0.25, mult: 1, says: ['汪汪！主人加油！', '汪！这格我看好你', '主人最棒了！'] },
  cat: { name: '小猫', price: 500, drop: 0.28, mult: 1.1, says: ['喵~ 慢慢来不着急', '喵！就是这样', '喵呜~ 好厉害'] },
  chick: { name: '小鸡', price: 450, drop: 0.27, mult: 1.05, says: ['叽叽！冲呀！', '叽~ 主人好棒', '叽叽叽！'] },
  horse: { name: '小马', price: 1000, drop: 0.35, mult: 1.25, says: ['嘶~ 全速前进！', '一马当先！', '冲刺冲刺！'] },
  unicorn: { name: '独角兽', price: 2400, drop: 0.45, mult: 1.5, says: ['✨ 魔法加持！', '彩虹为你闪耀~', '独角兽祝福你！'] },
  phoenix: { name: '凤凰', price: 3200, drop: 0.5, mult: 1.7, says: ['浴火重生，势不可挡！', '火焰为你点燃斗志！', '展翅高飞！'] },
  dragon: { name: '飞龙', price: 4200, drop: 0.6, mult: 2, says: ['吼——！无人能挡！', '龙威浩荡！', '飞龙在天！'] }
};
const PET_MAX = 10, petNeed = lv => 100 * lv;
const PET_SKILLS = [
  { lv: 1, name: '陪伴', desc: '对局中陪你加油打气' },
  { lv: 3, name: '寻宝', desc: '每局有概率捡到随机道具，放入背包后可直接使用' },
  { lv: 5, name: '提示', desc: '每局 1 次免费提示（个人巅峰不占提示次数；对战限道具房间）' },
  { lv: 8, name: '守护', desc: '对战中自动挡下对手 1 个道具（道具房间）' },
  { lv: 10, name: '幸运', desc: '寻宝概率翻倍' }
];
const PET_EXP = { win: 40, tie: 25, lose: 15, quit: 0, peak: 30 };
const FOOD_SVG = {
  biscuit: `<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="#d6a15e" stroke="#92400e" stroke-width="1.5"/><circle cx="11" cy="12" r="1.8" fill="#78350f"/><circle cx="20" cy="11" r="1.5" fill="#78350f"/><circle cx="14" cy="19" r="1.6" fill="#78350f"/><circle cx="21" cy="19" r="1.8" fill="#78350f"/></svg>`,
  meat: `<svg viewBox="0 0 32 32"><ellipse cx="13" cy="13" rx="9" ry="8" fill="#b45309" transform="rotate(-35 13 13)"/><ellipse cx="11" cy="11" rx="4" ry="2.5" fill="#d97706" transform="rotate(-35 11 11)"/><path d="M18 19l6 6" stroke="#fef3c7" stroke-width="3.5" stroke-linecap="round"/><circle cx="25.5" cy="23.5" r="2.4" fill="#fef3c7"/><circle cx="23.5" cy="26.5" r="2.4" fill="#fef3c7"/></svg>`,
  fruit: `<svg viewBox="0 0 32 32"><path d="M16 9q-1-5 3-6" stroke="#15803d" stroke-width="2" fill="none"/><path d="M17 7q5-3 8 1q-5 2-8-1z" fill="#22c55e"/><path d="M16 10q-5-3-9 1q-4 6 1 14q4 5 8 2q4 3 8-2q5-8 1-14q-4-4-9-1z" fill="#a855f7"/><ellipse cx="11" cy="15" rx="2" ry="3.5" fill="#e9d5ff" opacity=".7"/></svg>`
};
const FOODS = {
  biscuit: { name: '小饼干', cost: 20, exp: 30 },
  meat: { name: '鸡腿肉', cost: 50, exp: 80 },
  fruit: { name: '能量果', cost: 100, exp: 180 }
};
Object.entries(FOODS).forEach(([k, F]) => F.svg = FOOD_SVG[k]);
function activePet(u = currentUser) {
  if (!u || u.isGuest || !u.petActive || !u.pets[u.petActive] || !PETS[u.petActive]) return null;
  return { key: u.petActive, P: PETS[u.petActive], st: u.pets[u.petActive] };
}
const petHas = (p, lv) => !!p && p.st.lv >= lv;
function petDropCount(p) {
  if (!petHas(p, 3)) return 0;
  const x = p.P.drop * (petHas(p, 10) ? 2 : 1);
  return Math.floor(x) + (Math.random() < x % 1 ? 1 : 0);
}
// 寻宝：越便宜的道具越容易捡到
function petRollItem() {
  const keys = Object.keys(PROPS), w = keys.map(k => 1 / PROPS[k].cost), sum = w.reduce((a, b) => a + b, 0);
  let r = Math.random() * sum;
  for (let i = 0; i < keys.length; i++) { r -= w[i]; if (r <= 0) return keys[i]; }
  return keys[0];
}
function petGainExp(base, targetKey) {
  const u = currentUser, p = targetKey && u?.pets[targetKey] ? { key: targetKey, st: u.pets[targetKey], P: PETS[targetKey] } : activePet(u); if (!p || base <= 0) return 0;
  const gain = Math.round(base * p.P.mult), st = p.st;
  if (st.lv >= PET_MAX) return 0;
  const stage0 = petStage(p), level0 = st.lv;
  st.exp += gain;
  while (st.lv < PET_MAX && st.exp >= petNeed(st.lv)) {
    st.exp -= petNeed(st.lv); st.lv++;
    const sk = PET_SKILLS.find(s => s.lv === st.lv);
    addActivity(`宠物${petName(p)}升到 Lv.${st.lv}${sk ? '，解锁技能「' + sk.name + '」' : ''}`);
    pushNews('petlv', st.lv, p.key);
    setTimeout(() => showToast(`🐾 ${petName(p)}升到 Lv.${st.lv}！${sk ? '解锁技能「' + sk.name + '」' : ''}`), 800);
  }
  if (st.lv >= PET_MAX) st.exp = 0;
  const stage1 = petStage(p);
  if (st.lv > level0 && stage1 === stage0 && activePet()?.key === p.key) {
    Object.values(YARDS).forEach(y => { if (y.visible()) y.levelUp(st.lv); });
  }
  if (stage1 > stage0) {
    const from = petForm(p.key, stage0).n, to = petForm(p.key, stage1).n;
    addActivity(`${from}进化成了「${to}」`);
    setTimeout(() => showToast(`✨ ${from}进化成了「${to}」！`), 1600);
    let shown = false;
    Object.values(YARDS).forEach(y => { if (y.visible() && activePet()?.key === p.key) { y.evolve(to); shown = true; } });
    if (!shown) SFX.petSfx(p.key, 'evolve', stage1);
  }
  return gain;
}
function buyPet(key) {
  const u = currentUser, P = PETS[key]; if (!u || !P) return;
  if (u.isGuest) return guestLockModal('领养宠物需要注册账号。');
  if (u.pets[key]) return showToast(`你已经拥有${P.name}了`);
  if (u.coins < P.price) return showToast(`金币不足：需要 ${moneyText(P.price)}，当前 ${moneyText(u.coins)}`);
  showModal({
    title: `领养${P.name}？`,
    html: `<div class="pet-card" style="justify-content:center"><div class="pet-big">${petIcon(key, 0)}</div></div>
      <div class="kv"><span>成长</span><b style="font-size:12px">${PET_FORMS[key].map(f => f.n).join(' → ')}</b></div>
      <div class="kv"><span>价格</span><b>${money(P.price)}</b></div><div class="kv"><span>余额</span><b>${money(u.coins)}</b></div>`,
    buttons: [{ text: '再想想', cls: 'ghost' }, {
      text: '领养', onClick: () => {
        if (u.coins < P.price || u.pets[key]) return;
        u.coins -= P.price; u.pets[key] = { lv: 1, exp: 0, at: Date.now() };
        if (!activePet(u)) u.petActive = key;
        addActivity(`领养了宠物「${P.name}」，花费 ${moneyText(P.price)}`);
        saveUsers(); SFX.coin(); pushNews('pet', 0, key);
        showToast(`🐾 欢迎${P.name}加入！`);
        if (curTab === 'shop') renderShop(); else if (curTab === 'me') renderMe();
      }
    }]
  });
}
function setActivePet(key) {
  const u = currentUser; if (!u || !u.pets[key]) return;
  if (Object.values(YARDS).some(y => y.hasPendingFood())) return showToast('宠物正在吃东西，吃完后再更换吧');
  if (battleBusy() || (peakState && !peakState.isFinished)) return showToast('对局进行中，结束后再更换出战宠物');
  u.petActive = key; saveUsers(); showToast(`🐾 ${petName({ key, st: u.pets[key] })}出战！`); renderMe();
}
// 投喂：食物从上方掉进宠物乐园，宠物跑过去吃完才加经验；乐园不可见时直接喂
function feedPet(fk, mode = 'home') {
  const u = currentUser, F = FOODS[fk], p = activePet(u); if (!u || !F) return;
  if (!p) return showToast('先选择一只出战的宠物');
  if (p.st.lv >= PET_MAX) return showToast(`${petName(p)}已经满级啦`);
  if (fedToday(p.st) >= FEED_PER_DAY) return showToast(`${petName(p)}今天已经吃了 ${FEED_PER_DAY} 次，明天再喂吧`);
  if (u.food[fk] > 0) u.food[fk]--;
  else if (u.coins >= F.cost) u.coins -= F.cost;
  else return showToast(`${F.name}需要 ${F.cost} 铜，当前只有 ${moneyText(u.coins)}`);
  p.st.fed = { d: dayStr(), n: fedToday(p.st) + 1 };
  saveUsers();
  const eat = () => {
    if (currentUser !== u) return;
    const gain = petGainExp(F.exp, p.key);
    saveUsers(); SFX.coin();
    petSay(mode, pick(['好好吃！', '谢谢主人~', '还想要！', '吧唧吧唧~']));
    showToast(`${petName(p)}吃了${F.name}，经验 +${gain}（今日 ${fedToday(p.st)}/${FEED_PER_DAY}）`);
    if (curTab === 'me' && meView === 'pets') renderMe();
    if (mode !== 'home') renderPetBar(mode);
  };
  const y = YARDS[mode];
  if (y && y.visible()) { y.drop('food', fk, eat); if (mode === 'home') renderMe(); else renderPetBar(mode); }
  else eat();
}
function buyFood(fk, n) {
  const u = currentUser, F = FOODS[fk]; if (!u || !F) return;
  if (u.isGuest) return guestLockModal('购买宠物食物需要注册账号。');
  const cost = F.cost * n;
  if (u.coins < cost) return showToast(`铜板不足，需要 ${cost}，当前 ${moneyText(u.coins)}`);
  u.coins -= cost; u.food[fk] += n; saveUsers(); SFX.coin();
  showToast(`购买成功：${F.name} ×${n}`); if (curTab === 'shop') renderShop();
}
/* ---------- 对局中的宠物条 ---------- */
/* ==================== 宠物成长形态：每只宠物 5 种样子（Lv.1 / 3 / 5 / 7 / 9 进化） ==================== */
// Lv.1～7 使用成长图片；Lv.9/10 使用 pets/<种类>/<动作> 新帧；k 控制成长体型。
const PET_FORMS = {
  "dog": [
    {
      "n": "小奶狗",
      "k": 0.8
    },
    {
      "n": "蝴蝶结小狗",
      "k": 0.9
    },
    {
      "n": "活力小狗",
      "k": 1
    },
    {
      "n": "披风勇犬",
      "k": 1.08,
      "glow": true
    },
    {
      "n": "皇家金犬",
      "k": 1.15,
      "glow": true
    }
  ],
  "cat": [
    {
      "n": "小奶猫",
      "k": 0.8
    },
    {
      "n": "蝴蝶结小猫",
      "k": 0.9
    },
    {
      "n": "铃铛花猫",
      "k": 1
    },
    {
      "n": "披风灵猫",
      "k": 1.08,
      "glow": true
    },
    {
      "n": "皇家灵猫",
      "k": 1.15,
      "glow": true
    }
  ],
  "chick": [
    {
      "n": "小鸡仔",
      "k": 0.8
    },
    {
      "n": "红结小鸡",
      "k": 0.9
    },
    {
      "n": "蓝领小鸡",
      "k": 1
    },
    {
      "n": "大公鸡",
      "k": 1.08,
      "glow": true
    },
    {
      "n": "五彩神鸡",
      "k": 1.15,
      "glow": true
    }
  ],
  "horse": [
    {
      "n": "小马驹",
      "k": 0.8
    },
    {
      "n": "红结小马",
      "k": 0.9
    },
    {
      "n": "蓝鞍骏马",
      "k": 1
    },
    {
      "n": "冒险战马",
      "k": 1.08,
      "glow": true
    },
    {
      "n": "黄金战马",
      "k": 1.15,
      "glow": true
    }
  ],
  "unicorn": [
    {
      "n": "幼角兽",
      "k": 0.8
    },
    {
      "n": "小独角兽",
      "k": 0.9
    },
    {
      "n": "彩虹独角兽",
      "k": 1
    },
    {
      "n": "星辉独角兽",
      "k": 1.08,
      "glow": true
    },
    {
      "n": "皇家独角兽",
      "k": 1.15,
      "glow": true
    }
  ],
  "phoenix": [
    {
      "n": "火雀雏",
      "k": 0.8
    },
    {
      "n": "赤焰雀",
      "k": 0.9
    },
    {
      "n": "火凤",
      "k": 1,
      "fly": true
    },
    {
      "n": "炎凰",
      "k": 1.08,
      "fly": true,
      "glow": true
    },
    {
      "n": "涅槃神凰",
      "k": 1.15,
      "fly": true,
      "glow": true
    }
  ],
  "dragon": [
    {
      "n": "龙宝宝",
      "k": 0.8
    },
    {
      "n": "小飞龙",
      "k": 0.9
    },
    {
      "n": "青翼飞龙",
      "k": 1,
      "fly": true
    },
    {
      "n": "星辉战龙",
      "k": 1.08,
      "fly": true,
      "glow": true
    },
    {
      "n": "皇冠神龙",
      "k": 1.15,
      "fly": true,
      "glow": true
    }
  ]
};
const petStageOfLv = lv => Math.max(0, Math.min(4, Math.floor((lv - 1) / 2)));
const petStage = p => p ? petStageOfLv(p.st.lv) : 0;
const petForm = (kind, stage) => (PET_FORMS[kind] || PET_FORMS.dog)[Math.max(0, Math.min(4, stage | 0))];
const petName = p => p ? petForm(p.key, petStage(p)).n : '宠物';
const FEED_PER_DAY = 5;                                  // 每只宠物每天最多喂 5 次
const fedToday = st => st && st.fed && st.fed.d === dayStr() ? st.fed.n : 0;

/* ---------- 宠物乐园：宠物在棋盘下方空白处游走，可抚摸、投喂、玩球，会自动接住掉落的道具 ---------- */
const PET_VOICE = { dog: [520, 780], cat: [880, 660], chick: [1400, 1700], horse: [400, 620], unicorn: [990, 1320], phoenix: [1180, 1560], dragon: [260, 390] };
// 商城、档案、成长预览和乐园共用同一套图片。
function petIcon(key, stage = 0, cls = '', full = false) {
  return petImageHTML(key, stage, petForm(key, stage).n, cls, full);
}
function previewPet(key, stage = 4) {
  if (!PETS[key]) return;
  stage = Math.max(0, Math.min(4, stage | 0));
  const owned = currentUser && currentUser.pets[key];
  const unlocked = owned && petStageOfLv(owned.lv) >= stage;
  showModal({
    title: PETS[key].name + ' · 成长图鉴',
    html: '<div class="pet-art-preview"><canvas aria-label="' + petForm(key, stage).n + '动作预览" data-pet-kind="' + key + '" data-pet-stage="' + (stage + 1) + '"></canvas></div>' +
      '<div class="pet-motion-controls">' + [['idle','待机'],['walk','走路'],['run','奔跑'],['fly','飞翔'],['jump','跳跃'],['rest','休息'],['play','玩球'],['pet','抚摸互动'],['feed','喂养'],['treasure','寻宝'],['battle','战斗'],['evolve','升级']].map(([action,label]) => '<button type="button" data-motion="' + action + '" class="' + (action === 'idle' ? 'active' : '') + '">' + label + '</button>').join('') + '</div>' +
      '<p class="pet-motion-note">远景探索 · 中景漫游 · 近景互动' + (stage < 4 ? ' · Lv.9 解锁完整动作' : '') + '</p>' +
      '<div class="pet-preview-name"><b>' + petForm(key, stage).n + '</b><span>Lv.' + (stage * 2 + 1) + ' 解锁 · ' + (unlocked ? '已解锁' : '成长预览') + '</span></div>' +
      '<div class="evo-row pet-preview-stages">' + PET_FORMS[key].map((form, i) =>
        '<button type="button" class="evo on ' + (i === stage ? 'cur' : '') + '" data-preview-stage="' + i + '" aria-label="预览' + form.n + '，Lv.' + (i * 2 + 1) + '">' + petIcon(key, i) + '<span>Lv.' + (i * 2 + 1) + '</span></button>').join('') + '</div>',
    buttons: [{ text: '关闭', cls: 'secondary' }]
  });
  $('modalMask').querySelectorAll('[data-preview-stage]').forEach(button => button.onclick = () => previewPet(key, +button.dataset.previewStage));
  mountPetMotionPreview($('modalMask').querySelector('.pet-art-preview canvas'), key, stage, $('modalMask'));
}
const YARDS = {};
let yardRaf = 0;
function yardLoop(now) {
  yardRaf = 0;
  let alive = false;
  for (const y of Object.values(YARDS)) {
    if (y.visible()) { y.frame(now); alive = true; }
    else if (y.hasPendingFood()) { y.background(now); alive = true; }
    else y.last = 0;
  }
  if (alive) yardRaf = requestAnimationFrame(yardLoop);
}
const yardKick = () => { if (!yardRaf) yardRaf = requestAnimationFrame(yardLoop); };
class Yard {
  constructor(el, mode) {
    this.mode = mode; this.t = 0;
    this.pet = { x: 80, z: .78, altitude: 0, vx: 0, vz: 0, bank: 0, th: Math.PI / 2, ph: 0, mv: 0, lift: 0, vy: 0, sit: 0, nod: 0, mouth: 0, direction: 'left' };
    this.roamCount = 0; this.sceneFocus = 0; this.flightPhase = 'grounded'; this.gaitTime=0;
    this.task = null; this.idleT = 1; this.happyT = 0; this.blinkT = 2;
    this.motion = { eatMix: 0, petMix: 0, playMix: 0, searchMix: 0, evolveMix: 0 };
    this.jump = null; this.landT = 0; this.playT = 0; this.searchT = 0; this.evolveT = 0;
    this.battleT = 0; this.motionAction = 'idle'; this.actionStarted = 0; this.motionPet = '';
    this.items = []; this.fx = []; this.say = ''; this.sayT = 0; this.down = null; this.strokes = 0;
    this.attach(el);
  }
  attach(el) {
    this.el = el; this.cv = el.querySelector('canvas'); this.ctx = this.cv.getContext('2d');
    this.W = this.W || 0; this.H = this.H || 0; this.last = 0; this.resizeRequired = true;
    this.cv.addEventListener('pointerdown', e => this.onDown(e));
    this.cv.addEventListener('pointermove', e => this.onMove(e));
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(n => this.cv.addEventListener(n, () => this.down = null));
  }
  visible() { return !!activePet() && this.el.offsetParent !== null && !this.el.classList.contains('hidden'); }
  hasPendingFood() { return !!currentUser && (this.task?.type === 'eat' || this.items.some(item => item.kind === 'food')); }
  background(now) {
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0.016;
    this.last = now; this.t += dt;
    if (this.W > 10 && this.H > 10 && activePet()) this.update(dt);
    this.fx = this.fx.filter(f => (f.life -= dt) > 0);
  }
  startJump(power = 2.6) {
    if (this.jump || this.pet.lift > 0.001 || this.landT > 0.08) return;
    this.jump = { remaining: 0.17, duration: 0.17, power };
  }
  levelUp(lv) {
    this.startJump(2.9); this.evolveT = 1.8; this.happyT = 1.8; this.task = { type: 'face', t: 1.5 };
    this.talk('我升到 Lv.' + lv + ' 啦！'); this.voice('evolve', true);
    for (let i = 0; i < 12; i++) this.fx.push({ k: '✦', x: this.space().x + rand(-28, 28), y: this.spriteBounds().y + rand(10,50), vx: rand(-18, 18), vy: -35, life: 1.3, c: '#fbbf24' });
    yardKick();
  }
  groundY(z) { return projectPetSpace(0,z,0,this.W,this.H).ground; }
  scale(z) { return Math.max(18, Math.min(this.H * .34, 78)) * projectPetSpace(0,z,0,this.W,this.H).scale; }
  space() { return projectPetSpace(this.pet.x,this.pet.z,this.pet.altitude,this.W,this.H); }
  edge() {
    const q=this.space().spread,w=this.spriteBounds().width;
    return Math.max(18,Math.min(this.W*.43,(w/2+8-this.W*(1-q)/2)/q));
  }
  roam() {
    if (this.hasPendingFood() || ['retrieve','catch','pet'].includes(this.task?.type)) return;
    this.task={type:this.F.fly?'soar':'roam',route:createPetRoute(this.pet,this.W,{flying:!!this.F.fly,reverse:!!(this.roamCount++%2)}),elapsed:0};
    this.talk(this.F.fly?'去远处兜兜风，再飞回来！':'去花园里转一圈~'); yardKick();
  }
  pt(e) { const r = this.cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  // 当前形态：体型 k、是否会飞（影响点击范围、接道具高度、气泡位置）
  get F() { const p = activePet(); return p ? petForm(p.key, petStage(p)) : { k: 1 }; }
  size(z) { return this.scale(z) * (this.F.k || 1); }
  spriteBounds() {
    const pet = activePet(), space = this.space();
    const bounds=petSpriteBounds(pet.key, petStage(pet), {
      x: space.x, y:space.ground, size: this.size(this.pet.z), lift: this.pet.lift, altitudePixels:space.ground-space.y, t: this.t,
      maxWidth: Math.max(32, this.W * .62), maxHeight: Math.max(22, Math.min(this.H*(this.H<160?.4:.62),space.ground-26))
    });
    const altitudePixels=Math.min(space.ground-space.y,Math.max(0,space.ground-bounds.height-(this.H<160?24:34)));
    bounds.bottom=space.ground-altitudePixels-this.pet.lift*this.size(this.pet.z);bounds.y=bounds.bottom-bounds.height;
    return bounds;
  }
  topH() { return (this.groundY(this.pet.z) - this.spriteBounds().y) / this.size(this.pet.z); }
  voice(act, force) { const p = activePet(); if (!p || (!force && this.t - (this._lv ?? -9) < 0.35)) return; this._lv = this.t; SFX.petSfx(p.key, act, petStage(p)); }
  // 进化：闪光 + 跳跃 + 进化音效
  evolve(name) {
    const s = this.size(this.pet.z), gy = this.spriteBounds().bottom;
    for (let i = 0; i < 26; i++) this.fx.push({ k: pick(['✦', '★', '✧']), x: this.space().x + rand(-s, s), y: gy - s * rand(0.2, 1.6), vx: rand(-40, 40), vy: rand(-90, -20), life: rand(0.8, 1.6), c: pick(['#facc15', '#f472b6', '#60a5fa', '#a78bfa']) });
    this.startJump(3.4); this.evolveT = 2.5; this.happyT = 2.5; this.task = { type: 'face', t: 2 };
    this.talk(`我进化成「${name}」啦！`); this.voice('evolve', true); yardKick();
  }
  hitPet(p) { const b = this.spriteBounds(); return p.x >= b.x - 6 && p.x <= b.x + b.width + 6 && p.y >= b.y - 4 && p.y <= b.bottom + 8; }
  onDown(e) {
    const p = this.pt(e); this.down = { ...p, dist: 0 };
    if (this.hitPet(p)) { this.stroke(true); return; }
    if (!this.task || ['walk','sit','face','soar','roam'].includes(this.task.type)) {
      const target=unprojectPetSpace(p.x,p.y,this.W,this.H);
      this.task = { type:'walk', ...target, altitude:this.F.fly && p.y<this.H*.57 ? .95 : 0, run:true };
    }
  }
  onMove(e) {
    if (!this.down) return;
    const p = this.pt(e), d = Math.hypot(p.x - this.down.x, p.y - this.down.y);
    this.down.x = p.x; this.down.y = p.y; this.down.dist += d;
    if (this.down.dist > 34 && this.hitPet(p)) { this.down.dist = 0; this.stroke(false); }
  }
  // 抚摸：眯眼、冒爱心；每局前几次抚摸会给少量宠物经验
  stroke(tap) {
    if (this.task && ['catch', 'food', 'eat', 'retrieve'].includes(this.task.type)) return;
    this.task = { type: 'pet', t: 1.4 }; this.happyT = 1.6;
    const s = this.size(this.pet.z), gy = this.spriteBounds().bottom;
    for (let i = 0; i < (tap ? 3 : 2); i++) this.fx.push({ k: '❤', x: this.space().x + rand(-s * 0.4, s * 0.4), y: gy - s * rand(0.9, 1.3), vy: -rand(22, 40), life: 1.2, c: pick(['#f43f5e', '#ec4899', '#fb7185']) });
    this.voice('pet');
    this.strokes++;
    const st = petStateOf(this.mode) || this;
    st.petPetted = (st.petPetted || 0) + 1;
    if (st.petPetted % 4 === 0 && st.petPetted <= 20) { const g = petGainExp(2); if (g) { saveUsers(); this.floatText('经验 +' + g); } }
    if (Math.random() < 0.35) this.talk(pick(['好舒服~', '再摸摸~', '最喜欢主人了！', '嘿嘿~']));
  }
  talk(text) { this.say = text; this.sayT = 3; }
  floatText(text) { const s = this.size(this.pet.z); this.fx.push({ k: text, x: this.space().x, y: this.spriteBounds().bottom - s * 1.4, vy: -18, life: 1.4, c: '#7c3aed', txt: true }); }
  // 从上方掉落：prop = 道具（带降落伞，宠物会去接），food = 食物，ball = 玩具球
  drop(kind, key, onGet) {
    const x = rand(45, Math.max(50, this.W - 45));
    this.items.push({ kind, key, x, y: -20, vy: kind === 'prop' ? 34 : 60, vx: kind === 'ball' ? rand(-60, 60) : 0, onGet, landed: false, age: 0, z: kind==='food' ? .82 : rand(.45,.87) });
    if (kind === 'prop') this.talk('有东西掉下来了！我去接！');
    yardKick();
  }
  frame(now) {
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0.016; this.last = now; this.t += dt;
    const W = this.el.clientWidth, H = this.el.clientHeight, dpr = window.devicePixelRatio || 1;
    if (W !== this.W || H !== this.H || this.resizeRequired) {
      this.resizeRequired = false;
      const oldW=this.W;this.W = W; this.H = H; this.cv.width = Math.round(W * dpr); this.cv.height = Math.round(H * dpr);
      this.pet.x = oldW ? Math.max(20,Math.min(W-20,this.pet.x/oldW*W)) : W*.52;
      if (oldW && oldW!==W && this.task?.route) {for(const node of this.task.route.nodes) node.x=node.x/oldW*W;}
      if (oldW && oldW!==W) {for(const item of this.items)item.x=item.x/oldW*W; if(this.task?.x)this.task.x=this.task.x/oldW*W;}
    }
    if (W < 10 || H < 10) return;
    this.update(dt);
    const edge = this.edge();
    this.pet.x = Math.max(edge, Math.min(W - edge, this.pet.x));
    const ctx = this.ctx; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    this.drawGround(ctx);
    const pet = activePet(); if (!pet) return;
    const spriteIdentity = pet.key + ':' + petStage(pet);
    if (this.preparedSprite !== spriteIdentity) {
      this.preparedSprite = spriteIdentity;
      preparePetSprite(pet.key, petStage(pet)).catch(() => { this.cv.dataset.petLoadError = 'true'; });
    }
    const pz = this.pet.z, space=this.space(), petCam = { x: space.x, y: space.ground, s: this.scale(pz), th: this.pet.th };
    const draws = this.items.map(it => ({ z: it.landed ? it.z : -1, f: () => this.drawItem(ctx, it) }));
    const sprite = this.spriteBounds();
    this.cv.dataset.petKind = pet.key; this.cv.dataset.petStage = petStage(pet) + 1;
    this.cv.dataset.petTask = this.task?.type || 'idle';
    Object.assign(this.cv.dataset,{petDepth:pz.toFixed(3),petAltitude:this.pet.altitude.toFixed(3),petScreenX:space.x.toFixed(2),petScreenY:sprite.y.toFixed(2),petScale:space.scale.toFixed(3),petZone:space.zone,petFlightPhase:this.flightPhase,petBank:this.pet.bank.toFixed(3),petSpeed:(this.moveSpeed||0).toFixed(2)});
    draws.push({ z: pz, f: () => {
      this.attachments = drawPetSprite(ctx, pet.key, petStage(pet), sprite, { ...this.anim(), ground: petCam.y, altitude:this.pet.altitude, bank:this.pet.bank, direction: this.pet.direction });
      if (this.task?.type === 'eat' && this.attachments && !this.attachments.bakedProps) {
        const image = foodImg(this.task.item.key), mouth = this.attachments.mouth;
        const bite = Math.max(0.25, Math.min(1, this.task.t / 1.2)), size = 18 * bite;
        if (image?.complete) ctx.drawImage(image, mouth.x - size / 2, mouth.y - size * 0.25 + Math.sin(this.t * 13), size, size);
        ctx.fillStyle = '#d6a05e';
        for (let i = 0; i < 3; i++) { const phase = (this.t * 3 + i / 3) % 1; ctx.fillRect(mouth.x + (i - 1) * phase * 9, mouth.y + 4 + phase * 18, 2, 2); }
      }
    } });
    draws.sort((a, b) => a.z - b.z).forEach(d => d.f());
    drawPetLandscape(ctx,W,H,this.t,{focus:this.sceneFocus},true);
    this.drawFx(ctx, dt);
    if (this.sayT > 0) this.drawSay(ctx, petCam);
  }
  anim() {
    const p = this.pet;
    const groundedTask=['pet','eat','food','ball','sit','retrieve'].includes(this.task?.type);
    const airborne=!!this.F.fly && p.altitude>.06;
    const action = airborne && groundedTask ? 'fly' : yardPetAction({ ...this, task: this.task?.type, jumping: !!this.jump, lift: p.lift, moving: p.mv, running: this.moveSpeed > 65, flying: airborne || this.task?.type==='soar' });
    const pet = activePet(), identity = pet?.key + '-' + petStage(pet);
    if (action !== this.motionAction || identity !== this.motionPet) { this.motionAction = action; this.actionStarted = this.t; this.motionPet = identity; }
    const sequenceProgress = action === 'jump' ? (this.jump ? .18 * (1-this.jump.remaining/this.jump.duration) : p.lift > 0 ? (p.vy > 0 ? .25 : .6) : .95) : undefined;
    const route = this.task?.type === 'soar' ? this.task.route : null;
    const flightPhase = action === 'fly' ? this.flightPhase : undefined;
    const flightProgress = route ? petFlightProgress(flightPhase, this.task.elapsed, route.duration) :
      flightPhase === 'takeoff' || flightPhase === 'landing' ? Math.min(1, (this.t - this.actionStarted) / 1.4) : (this.t - this.actionStarted) / 1.65;
    return { ...this.motion, t: this.t, actionTime: ['walk','run'].includes(action)?this.gaitTime:this.t-this.actionStarted, sequenceProgress, flightPhase, flightProgress, ph: p.ph, mv: p.mv, sit: p.sit, lift: p.lift, action,
      jumpPrep: this.jump ? 1 - this.jump.remaining / this.jump.duration : 0,
      jumpAir: p.lift > 0 ? Math.min(1, p.lift * 2.8) : 0,
      land: this.landT > 0 ? Math.sin(this.landT / 0.25 * Math.PI) : 0,
      blink: this.blinkT < 0.2 ? Math.sin(this.blinkT / 0.2 * Math.PI) : 0, flying: airborne };
  }
  update(dt) {
    const p = this.pet, W = this.W;
    const selected=activePet()?.key;
    if(this.selectedPet && this.selectedPet!==selected){p.altitude=0;p.bank=0;p.vx=0;p.vz=0;p.z=.78;this.task=null;this.jump=null;p.lift=0;p.vy=0;this.idleT=1;}
    this.selectedPet=selected;
    for (const key of ['landT', 'playT', 'searchT', 'evolveT', 'battleT']) this[key] = Math.max(0, this[key] - dt);
    this.items = this.items.filter(it => {
      if (!it.expireAt || this.t < it.expireAt) return true;
      if (this.task?.item === it) this.task = { type: 'sit', t: 2 };
      this.talk('玩得好开心！'); return false;
    });
    this.blinkT -= dt; if (this.blinkT < 0) this.blinkT = rand(2, 5);
    // 高阶形态身上偶尔闪光
    if (this.F.glow && Math.random() < dt * 2.5) { const s = this.size(p.z); this.fx.push({ k: '✦', x: this.space().x + rand(-0.6, 0.6) * s, y: this.spriteBounds().bottom - s * rand(0.3, 1.5), vy: -15, life: 1, c: pick(['#fde047', '#f0abfc', '#93c5fd']) }); }
    this.happyT = Math.max(0, this.happyT - dt); this.sayT = Math.max(0, this.sayT - dt);
    // 掉落物
    for (const it of this.items) {
      it.age += dt;
      if (it.kickAt && this.t >= it.kickAt) {
        it.vx = it.kickVelocity; it.vy = -55; it.landed = false; delete it.kickAt;
        this.voice('play'); if (it.kicks >= 4) it.expireAt = this.t + 0.7;
      }
      if (it.landed) {
        if (it.kind === 'ball') { it.x += it.vx * dt; it.vx *= 0.96; if (it.x < 12 || it.x > W - 12) { it.vx *= -1; it.x = Math.max(12, Math.min(W - 12, it.x)); } it.spin = (it.spin || 0) + it.vx * dt * 0.1; }
        continue;
      }
      it.vy += (it.kind === 'prop' ? 6 : 260) * dt; if (it.kind === 'prop') it.vy = Math.min(it.vy, 46);
      it.y += it.vy * dt; it.x += it.vx * dt;
      if (it.kind === 'prop') it.x += Math.sin(it.age * 2.2) * 12 * dt;
      const gy = this.groundY(it.z);
      if (it.y >= gy) {
        if (it.kind === 'ball' && Math.abs(it.vy) > 50) { it.y = gy; it.vy = -it.vy * 0.5; it.vx *= 0.8; SFX.tick && SFX.tick(); }
        else { it.y = gy; it.landed = true; it.vx = it.kind === 'ball' ? it.vx : 0; }
      }
    }
    // 选择任务：道具 > 食物 > 球
    const want = this.items.find(i => i.kind === 'prop') || this.items.find(i => i.kind === 'food' && i.landed) || this.items.find(i => i.kind === 'ball' && i.landed);
    if (want && !['eat', 'retrieve', 'pet'].includes(this.task?.type) && this.evolveT <= 0 && this.task?.item !== want) {
      this.task = { type: want.kind === 'prop' ? 'catch' : want.kind === 'food' ? 'food' : 'ball', item: want };
    }
    let tx = null, tz = p.z, speed = 0, routeMoving=false, targetAltitude=0;
    const T = this.task;
    if (T) {
      if (T.type==='soar' || T.type==='roam') {
        T.elapsed+=dt;const sample=samplePetRoute(T.route,T.elapsed);
        p.x=sample.x;p.z=sample.z;p.vx=sample.vx;p.vz=sample.vz*this.H*.36;targetAltitude=sample.altitude;
        routeMoving=!sample.done;this.flightPhase=sample.phase;
        if(sample.direction)p.direction=sample.direction;
        p.bank=dampSpace(p.bank,sample.bank,4,dt);speed=Math.hypot(p.vx,p.vz);
        if(sample.done){this.task={type:'sit',t:2.2};this.idleT=rand(2,4);}
      }
      else if (T.type === 'walk') { tx = T.x; tz = T.z; speed = T.run ? 95 : 42; targetAltitude=T.altitude||0; }
      else if (T.type === 'pet') { if(p.altitude<.055)T.t-=dt; if (T.t <= 0) this.task = null; }
      else if (T.type === 'sit') { if(p.altitude<.055)T.t-=dt; if (T.t <= 0) this.task = null; }
      else if (T.type === 'face') { T.t -= dt; if (T.t <= 0) this.task = null; }
      else if (T.type === 'eat') {
        T.t -= dt; p.mouth = Math.abs(Math.sin(this.t * 12)) * 0.8; p.nod = -0.06 + Math.sin(this.t * 12) * 0.03;
        if (T.t <= 0) {
          p.mouth = 0; p.nod = 0; this.happyT = 1.5; this.task = null;
          if (T.item?.onGet) setTimeout(T.item.onGet, 0);
        }
      } else if (T.type === 'retrieve') {
        T.t -= dt;
        if (T.t <= 0) this.collect(T.item, false);
      } else if (T.item) {
        const it = T.item, gy = this.groundY(it.z), s = this.size(p.z);
        const edge = this.edge();
        const heading = it.x < p.x ? 'left' : 'right';
        const target = T.type === 'ball' ? it.x - (heading === 'left' ? -1 : 1) * this.spriteBounds().width * 0.23 / this.space().spread : it.x;
        tx = Math.max(edge, Math.min(W - edge, target)); tz = it.z; speed = T.type === 'catch' ? 120 : 100;
        const near = Math.abs(tx - p.x) < s * 0.45 && Math.abs(it.z - p.z) < 0.15;
        if (T.type === 'ball' && it.kickAt) tx = null;
        if (T.type === 'catch') {
          if(this.F.fly && !it.landed)targetAltitude=Math.max(.2,Math.min(1,(gy-it.y)/Math.max(20,this.H*.29*this.space().scale)));
          // 道具接近宠物头顶时起跳接住
          const headY = this.spriteBounds().y + 8;
          if (!this.F.fly && Math.abs(it.x - p.x) < s * 0.6 && !it.landed && it.y > headY - s * 1.2) this.startJump(3.2);
          if (Math.abs(it.x - p.x) < s * 0.55 && (p.lift > 0.03 || p.altitude>.12) && it.y > headY - s * 0.25 && it.y < headY + s * 0.7) this.collect(it, true);
          else if (it.landed && near && p.altitude<.055) this.task = { type: 'retrieve', t: 0.75, item: it };
        } else if (near && T.type === 'food' && p.altitude<.055 && Math.hypot(p.vx,p.vz)<24) {
          tx = null; this.items.splice(this.items.indexOf(it), 1);
          this.task = { type: 'eat', t: 2.2, item: it }; this.voice('eat', true);
        } else if (near && T.type === 'ball' && p.altitude<.055 && this.t > (it.nextKick || 0)) {
          tx = null; this.playT = 0.7; it.nextKick = this.t + 0.85;
          p.direction = heading; it.kickAt = this.t + 0.18;
          it.kickVelocity = (heading === 'left' ? -1 : 1) * rand(80, 160);
          this.startJump(1.8); this.happyT = 0.8; it.kicks = (it.kicks || 0) + 1;
        }
      }
    } else {
      this.idleT -= dt;
      if (this.idleT <= 0) {
        const r = Math.random();
        if (this.F.fly && r<.8) this.roam();
        else if (r < 0.55) this.task = { type: 'walk', x: rand(40, Math.max(45, W - 40)), z: rand(.15,.88), run: Math.random() < 0.15 };
        else if (r < 0.75) this.task = { type: 'sit', t: rand(2, 4) };
        else if (r < 0.9) this.task = { type: 'face', t: rand(1.5, 3) };
        else { this.startJump(2.6); this.happyT = 0.8; }
        this.idleT = rand(1, 3);
      }
    }
    // 移动与转身
    let moving = routeMoving;
    if (!routeMoving && tx !== null) {
      const edge = this.edge();
      tx = Math.max(edge, Math.min(W - edge, tx));
      const depthRange=Math.max(30,this.H*.36),dx = tx - p.x, dz = (tz - p.z) * depthRange, d = Math.hypot(dx, dz);
      const arrival=Math.min(speed,Math.sqrt(2*180*d));
      p.vx=dampSpace(p.vx,d>2?dx/d*arrival:0,5,dt);p.vz=dampSpace(p.vz,d>2?dz/d*arrival:0,5,dt);
      if (d > 2 || Math.hypot(p.vx,p.vz)>4) {
        if (Math.abs(p.vx) > 7) p.direction = p.vx < 0 ? 'left' : 'right';
        const length=Math.hypot(p.vx,p.vz)*dt,limit=length>d?d/length:1;
        p.x+=p.vx*dt*limit;p.z=Math.max(0,Math.min(1,p.z+p.vz*dt*limit/depthRange));
        p.thT = Math.atan2(dz * 0.8, dx); moving = Math.hypot(p.vx,p.vz)>4;
      } else if (T && T.type === 'walk') {this.task = null;this.idleT=rand(1.5,3);}
    } else if(!routeMoving) {
      p.vx=dampSpace(p.vx,0,9,dt);p.vz=dampSpace(p.vz,0,9,dt);
      if(!['eat','retrieve','pet'].includes(this.task?.type)){p.x+=p.vx*dt;p.z=Math.max(0,Math.min(1,p.z+p.vz*dt/Math.max(30,this.H*.36)));}
    }
    const wasAltitude=p.altitude;p.altitude=dampSpace(p.altitude,targetAltitude,3.1,dt);
    if(!routeMoving){p.bank=dampSpace(p.bank,0,5,dt);this.flightPhase=p.altitude>.06?(targetAltitude>wasAltitude?'takeoff':targetAltitude>0?'soaring':'landing'):'grounded';}
    this.sceneFocus=dampSpace(this.sceneFocus,(this.space().x/W-.5)*.3,1.5,dt);
    if (!moving) p.thT = (T && T.type === 'pet') || (T && T.type === 'face') || !T ? Math.PI / 2 : (p.thT ?? Math.PI / 2);
    let dth = ((p.thT ?? p.th) - p.th) % (Math.PI * 2); if (dth > Math.PI) dth -= Math.PI * 2; if (dth < -Math.PI) dth += Math.PI * 2;
    p.th += dth * Math.min(1, dt * 7);
    p.mv += ((moving ? 1 : 0) - p.mv) * Math.min(1, dt * 8);
    this.moveSpeed = Math.hypot(p.vx,p.vz);
    this.gaitTime+=dt*this.moveSpeed/(this.moveSpeed>65?90:44);
    p.ph += dt * (moving ? 4 + this.moveSpeed / 13 : p.mv > 0.02 ? 5 : 0);
    p.sit += ((T && T.type === 'sit' ? 1 : 0) - p.sit) * Math.min(1, dt * 5);
    if (!(T && T.type === 'eat')) { p.nod = (T && T.type === 'pet') ? Math.sin(this.t * 6) * 0.03 : 0; p.mouth = this.happyT > 0 && !(T && T.type === 'pet') ? 0.5 : 0; }
    // 跳跃（单位：身高）
    const targets = { eatMix: this.task?.type === 'eat' ? 1 : 0, petMix: this.task?.type === 'pet' ? 1 : 0,
      playMix: this.playT > 0 ? Math.sin(Math.min(1, this.playT / 0.7) * Math.PI) : 0,
      searchMix: ['catch', 'retrieve'].includes(this.task?.type) || this.searchT > 0 ? 1 : 0, evolveMix: this.evolveT > 0 ? 1 : 0 };
    for (const key of Object.keys(this.motion)) this.motion[key] += (targets[key] - this.motion[key]) * Math.min(1, dt * 9);
    if (this.jump) { this.jump.remaining -= dt; if (this.jump.remaining <= 0) { p.vy = this.jump.power; this.jump = null; } }
    if (p.vy || p.lift > 0) {
      p.lift += p.vy * dt; p.vy -= 9 * dt;
      if (p.lift <= 0) { p.lift = 0; p.vy = 0; this.landT = 0.25; }
    }
  }
  collect(it, jumped) {
    const index = this.items.indexOf(it); if (index < 0) return;
    this.items.splice(index, 1); this.task = null; this.happyT = 1.5; this.searchT = 0.9;
    this.voice('catch', true);
    const s = this.size(this.pet.z);
    for (let i = 0; i < 8; i++) this.fx.push({ k: '✦', x: this.space().x, y: this.spriteBounds().bottom - s * 1.3, vx: rand(-60, 60), vy: rand(-80, -20), life: 0.8, c: pick(['#facc15', '#f59e0b', '#fde68a']) });
    if (it.onGet) it.onGet(jumped);
  }
  drawGround(ctx) {
    drawPetLandscape(ctx,this.W,this.H,this.t,{focus:this.sceneFocus});
  }
  drawItem(ctx, it) {
    const x = projectPetSpace(it.x,it.z,0,this.W,this.H).x, y = it.y;
    if (it.landed || it.kind !== 'prop') { ctx.fillStyle = 'rgba(15,23,42,.18)'; ctx.beginPath(); ctx.ellipse(x, this.groundY(it.z), 9, 3, 0, 0, Math.PI * 2); ctx.fill(); }
    if (it.kind === 'prop') {
      if (!it.landed) {
        ctx.fillStyle = '#f43f5e'; ctx.beginPath(); ctx.arc(x, y - 30, 16, Math.PI, 0); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y - 30, 16, Math.PI * 1.33, Math.PI * 1.66); ctx.lineTo(x, y - 30); ctx.fill();
        ctx.strokeStyle = 'rgba(100,116,139,.8)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x - 16, y - 30); ctx.lineTo(x, y - 10); ctx.lineTo(x + 16, y - 30); ctx.stroke();
      }
      const g = ctx.createLinearGradient(x - 11, y - 22, x + 11, y);
      g.addColorStop(0, '#fde68a'); g.addColorStop(1, '#d97706');
      ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - 11, y - 22, 22, 20, 4) : ctx.rect(x - 11, y - 22, 22, 20); ctx.fill();
      ctx.fillStyle = '#dc2626'; ctx.fillRect(x - 2, y - 22, 4, 20); ctx.fillRect(x - 11, y - 14, 22, 4);
      ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.fillText('?', x + 6, y - 15);
    } else if (it.kind === 'food') {
      const img = foodImg(it.key); if (img && img.complete) ctx.drawImage(img, x - 13, y - 24, 26, 26);
    } else {
      ctx.save(); ctx.translate(x, y - 8); ctx.rotate(it.spin || 0);
      const g = ctx.createRadialGradient(-3, -3, 1, 0, 0, 9); g.addColorStop(0, '#fef9c3'); g.addColorStop(1, '#84cc16');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(-9, 0, 8, -0.9, 0.9); ctx.stroke(); ctx.beginPath(); ctx.arc(9, 0, 8, Math.PI - 0.9, Math.PI + 0.9); ctx.stroke();
      ctx.restore();
    }
  }
  drawFx(ctx, dt) {
    ctx.textAlign = 'center';
    this.fx = this.fx.filter(f => (f.life -= dt) > 0);
    for (const f of this.fx) {
      f.x += (f.vx || 0) * dt; f.y += f.vy * dt;
      ctx.globalAlpha = Math.min(1, f.life * 1.5); ctx.fillStyle = f.c;
      ctx.font = f.txt ? 'bold 12px sans-serif' : `${f.k === '❤' ? 15 : 12}px sans-serif`;
      ctx.fillText(f.k, f.x, f.y);
    }
    ctx.globalAlpha = 1;
  }
  drawSay(ctx, cam) {
    ctx.font = '12px sans-serif';
    const w = Math.min(this.W - 16, ctx.measureText(this.say).width + 16), h = 22;
    let x = Math.max(8, Math.min(this.W - w - 8, cam.x - w / 2)), y = Math.max(4, cam.y - cam.s * (this.F.k || 1) * (this.topH() + 0.2) - h);
    ctx.globalAlpha = Math.min(1, this.sayT * 2);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#c4b5fd'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, 10) : ctx.rect(x, y, w, h); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#6d28d9'; ctx.textAlign = 'left'; ctx.fillText(this.say, x + 8, y + 15, w - 16);
    ctx.globalAlpha = 1;
  }
}
const foodImgs = {};
function foodImg(k) {
  if (!foodImgs[k] && FOODS[k] && typeof Image !== 'undefined') { const im = new Image(); im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(FOODS[k].svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')); foodImgs[k] = im; }
  return foodImgs[k];
}
function getYard(mode) {
  const el = $(mode + 'Yard'); if (!el || !el.querySelector('canvas')) return YARDS[mode] || null;
  if (!YARDS[mode]) YARDS[mode] = new Yard(el, mode);
  else if (YARDS[mode].el !== el) YARDS[mode].attach(el);      // 页面重新渲染后，宠物状态延续到新的画布
  return YARDS[mode];
}

const petStateOf = mode => mode === 'peak' ? peakState : mode === 'lan' ? lanState : null;
// 宠物乐园上方的操作栏：名字 / 守护 / 宠物提示 / 投喂 / 玩球
function renderPetBar(mode) {
  const el = $(mode + 'Pet'), yardEl = $(mode + 'Yard'), game = mode === 'home' ? null : $(mode === 'peak' ? 'peakGame' : 'lanGame');
  if (!el || !yardEl) return;
  const p = activePet(), st = petStateOf(mode);
  if (!p || (mode !== 'home' && (!st || !st.board))) { yardEl.classList.add('hidden'); if (game) game.classList.remove('has-pet'); el.dataset.html = ''; return; }
  yardEl.classList.remove('hidden'); if (game) game.classList.add('has-pet');
  const y = getYard(mode); if (y) yardKick();
  const u = currentUser, inGame = mode !== 'home';
  const canHint = inGame && (st.petHint || 0) > 0 && (mode === 'peak' ? !st.isFinished && !st.isPaused : st.isPlaying && !st.myFinished);
  const fed = fedToday(p.st), full = fed >= FEED_PER_DAY;
  const foodMenu = el.dataset.food === '1' ? `<div class="yard-food"><div class="yf-h">今日已喂 ${fed}/${FEED_PER_DAY}</div>${Object.entries(FOODS).map(([k, F]) =>
    `<button data-yfeed="${k}" ${full || p.st.lv >= PET_MAX || (!u.food[k] && u.coins < F.cost) ? 'disabled' : ''}>${F.svg}<span>${F.name}</span><small>${u.food[k] ? '×' + u.food[k] : '🪙' + F.cost}</small></button>`).join('')}</div>` : '';
  const html = `<span class="yard-nm">${petName(p)} <b>Lv.${p.st.lv}</b></span>
    ${inGame && (st.petBlock || 0) > 0 ? '<span class="yard-tag" title="守护：自动挡下对手 1 个道具">🛡️守护</span>' : ''}
    ${inGame && petHas(p, 3) ? '<span class="yard-tag" title="寻宝：会有道具从天而降，宠物会去接住">🔍寻宝</span>' : ''}
    <span class="yard-sp"></span>
    ${inGame && (st.petHint || 0) > 0 ? `<button class="yb hint" data-yact="hint" ${canHint ? '' : 'disabled'}>🐾提示×${st.petHint}</button>` : ''}
    <button class="yb" data-yact="roam" title="${petForm(p.key,petStage(p)).fly?'起飞翱翔':'庭院漫游'}">${petForm(p.key,petStage(p)).fly?'☁️':'🌿'}</button><button class="yb" data-yact="feed" title="投喂（今日 ${fed}/${FEED_PER_DAY}）">🍖${full ? '✓' : ''}</button><button class="yb" data-yact="ball" title="扔球玩">🎾</button>${foodMenu}`;
  if (el.dataset.html === html) return;
  el.innerHTML = html; el.dataset.html = html;
  el.querySelectorAll('[data-yact]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    const a = b.dataset.yact;
    if (a === 'hint') petHint(mode);
    else if (a === 'roam') { getYard(mode)?.roam(); }
    else if (a === 'feed') { el.dataset.food = el.dataset.food === '1' ? '' : '1'; renderPetBar(mode); }
    else if (a === 'ball') { const yd = getYard(mode); if (yd && !yd.items.some(i => i.kind === 'ball')) { yd.drop('ball'); yd.talk(pick(['球球！', '我来啦！', '接住它！'])); } }
  });
  el.querySelectorAll('[data-yfeed]').forEach(b => b.onclick = e => { e.stopPropagation(); el.dataset.food = ''; feedPet(b.dataset.yfeed, mode); });
}
function petSay(mode, text, prob = 1) {
  const p = activePet(); if (!p || Math.random() > prob) return;
  const y = YARDS[mode]; if (y && y.visible()) { y.talk(text || pick(p.P.says)); if (!text) y.happyT = 1; yardKick(); }
}
// 宠物提示：优先填选中的格子，否则随机挑一个空格
function petHint(mode) {
  const st = petStateOf(mode), p = activePet();
  if (!p || !st || !(st.petHint > 0)) return;
  if (mode === 'peak' ? (st.isFinished || st.isPaused) : (!st.isPlaying || st.myFinished || st.peekUntil > 0)) return;
  const sel = st.selected;
  const cell = sel && !st.initial[sel.r][sel.c] && st.board[sel.r][sel.c] !== st.solution[sel.r][sel.c] && !(st.smokeSet && st.smokeSet.has(sel.r * 9 + sel.c)) ? sel : hintCell(st);
  if (!cell) return showToast('没有需要提示的格子');
  const { r, c } = cell;
  pushHistory(st);
  st.board[r][c] = st.solution[r][c]; st.notes[r][c].clear();
  clearPeerNotes(st, r, c, st.board[r][c]);
  st.petHint--; st.flash = { r, c }; st.selected = { r, c };
  SFX.coin();
  afterChange(mode);
  renderPetBar(mode);
  petSay(mode, `第 ${r + 1} 行第 ${c + 1} 列是 ${st.board[r][c]}！`);
  const y = YARDS[mode]; if (y) { y.pet.vy = 2.6; y.happyT = 1.2; }
  if (isSolved(st)) HOOKS[mode].onComplete();
  else celebrateUnits(mode, st, r, c);
}
// 寻宝：道具挂着降落伞从天而降，宠物跑过去跳起来接住后放进背包
function petDropItem(mode) {
  const p = activePet(), u = currentUser; if (!p) return;
  const key = petRollItem(), st = petStateOf(mode);
  const got = () => {
    if (!currentUser || currentUser !== u) return;
    u.items[key]++; saveUsers(); SFX.coin();
    if (st && st.petFound) st.petFound.push(key);
    petSay(mode, `接住啦！是「${PROPS[key].name}」`);
    showToast(`🐾 ${petName(p)}接住了「${PROPS[key].name}」，已放入背包`);
    if (mode === 'lan') renderProps();
  };
  const y = YARDS[mode];
  if (y && y.visible()) y.drop('prop', key, got); else got();
}

/* ==================== 用户系统：注册 / 登录 / 游客 ==================== */
function showAuth() {
  autoPausePeak();
  $('authPage').classList.add('hidden');
  window.SudokuUi.openAuth(currentUser ? { username: currentUser.username, isGuest: !!currentUser.isGuest } : null);
}
const authError = m => { $('authErr').textContent = m; };
function readAuthForm() { return { name: $('authName').value.trim(), pwd: $('authPwd').value }; }

async function doRegister() {
  const { name, pwd } = readAuthForm();
  if (!name) return authError('请输入昵称');
  if (name.length > 12) return authError('昵称最长 12 个字符');
  if (/^游客_/.test(name)) return authError('昵称不能以“游客_”开头');
  if (!pwd) return authError('请输入密码');
  if (usersDB.some(u => u.username === name)) return authError('昵称已被占用');
  const button = $('btnRegister'), label = button.textContent;
  button.disabled = true; button.textContent = '正在创建…';
  try {
    const u = normalizeUser(await window.SudokuApi.register(name, pwd));
    usersDB = usersDB.filter(existing => existing.id !== u.id);
    usersDB.unshift(u);
    loginAs(u);
    addActivity('注册并加入数独世界'); saveUsers();
    $('authPage').classList.add('hidden');
    $('expPage').classList.remove('hidden');
  } catch (e) {
    authError(e.message || '注册失败，请稍后重试');
  } finally { button.disabled = false; button.textContent = label; }
}
async function doLogin() {
  const { name, pwd } = readAuthForm();
  if (!name || !pwd) return authError('请输入昵称和密码');
  const button = $('btnLogin'), label = button.textContent;
  button.disabled = true; button.textContent = '正在验证…';
  try {
  const u = normalizeUser(await window.SudokuApi.login(name, pwd));
  usersDB = usersDB.filter(existing => existing.id !== u.id);
  usersDB.unshift(u);
  loginAs(u);
  $('authPage').classList.add('hidden');
  if (!u.expLevel) $('expPage').classList.remove('hidden'); else enterMain();
  showToast('欢迎回来，' + u.username);
  } catch (e) { authError(e.message || '登录失败，请稍后重试'); }
  finally { button.disabled = false; button.textContent = label; }
}
async function doGuest() {
  const gid = localStorage.getItem(KEY_GUEST);
  const legacy = window.__SUDOKU_BOOTSTRAP.legacyUsers.find(item => item.id === gid && item.isGuest) || null;
  const button = $('btnGuest'), label = button.textContent;
  button.disabled = true; button.textContent = '正在进入…';
  try {
    const u = normalizeUser(await window.SudokuApi.guest(legacy));
    usersDB = usersDB.filter(existing => existing.id !== u.id);
    usersDB.unshift(u);
    loginAs(u);
    $('authPage').classList.add('hidden');
    enterMain();
    showToast('游客模式：可使用「个人巅峰」和帮助，注册后解锁全部功能');
  } catch (e) { authError(e.message || '暂时无法连接，请稍后重试'); }
  finally { button.disabled = false; button.textContent = label; }
}
function loginAs(u) {
  stopAllGames();
  meView = 'main';
  u.lastLogin = new Date().toISOString();
  setCurrentUser(u.id);
  saveUsers();
  NET.reset();
  netHello();
}
function chooseExp(n) {
  currentUser.expLevel = n; saveUsers();
  $('expPage').classList.add('hidden');
  enterMain();
}
function switchAccount() {
  if (currentUser.isGuest) return showAuth();
  showModal({
    title: '切换账号',
    html: `当前账号：<b>${esc(currentUser.username)}</b><br>你的游戏数据已自动保存，切换后仍会保留。`,
    buttons: [{ text: '取消', cls: 'ghost' }, { text: '切换', onClick: showAuth }]
  });
}
function enterMain() { switchTab(currentUser.isGuest ? 'peak' : 'me'); netAutoConnect(); }

/* ==================== Tab 切换 ==================== */
// 游客可进入：我的（含帮助，不含排行榜）、个人巅峰、商城（仅浏览，不能购买）
const GUEST_TABS = ['me', 'peak', 'shop'];
let curTab = 'me', meView = 'main';
function guestLockModal(msg) {
  showModal({
    title: '🔒 注册后解锁', html: msg,
    buttons: [{ text: '稍后', cls: 'ghost' }, { text: '去注册', onClick: showAuth }]
  });
}
function switchTab(t) {
  if (!['me', 'world', 'peak', 'shop'].includes(t)) return;
  window.SudokuUi.closeInventory();
  if (currentUser && currentUser.isGuest && !GUEST_TABS.includes(t)) {
    guestLockModal('游客可以使用「个人巅峰」、「我的」中的帮助，以及浏览商城。<br>注册账号后即可使用世界对战（AI 或真人）、全服排行榜和购买道具。');
    return;
  }
  if (curTab === 'peak' && t !== 'peak') autoPausePeak();
  if (t === 'me') meView = 'main';   // 点击「我的」始终回到个人主页
  curTab = t;
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + t));
  document.querySelectorAll('.tab').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === t);
    b.classList.toggle('locked', !!(currentUser && currentUser.isGuest && !GUEST_TABS.includes(b.dataset.tab)));
  });
  if (t === 'me') renderMe();
  else if (t === 'world') battleEnterTab();
  else if (t === 'peak') { if (!peakState) renderPeakSelect(); else renderPeak(); }
  else if (t === 'shop') renderShop();
}
function stopAllGames() {
  if (peakState) { savePeakGame(); stopPeakTimer(); peakState = null; }
  battleHardReset();
  $('peakGame').classList.add('hidden'); $('peakSelect').classList.remove('hidden');
  $('lanGame').classList.add('hidden'); $('lanLobby').classList.remove('hidden');
}

/* ==================== 音效 SFX（Web Audio 实时合成，无外部文件） ==================== */
const KEY_SOUND = 'sudoku_world_sound';
const KEY_MUSIC = 'sudoku_world_music';
const SFX = (() => {
  let ctx = null, master = null, musicMaster = null, noiseBuf = null;
  let enabled = localStorage.getItem(KEY_SOUND) !== '0';
  function ac(force = false) {
    if (!enabled && !force) return null;
    if (!ctx) {
      const C = window.AudioContext || window.webkitAudioContext; if (!C) return null;
      ctx = new C(); master = ctx.createGain(); master.gain.value = 0.55; master.connect(ctx.destination);
      const len = ctx.sampleRate * 3; noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function tone(freq, t0, dur, { type = 'sine', vol = 0.2, to = null, attack = 0.01 } = {}) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(master); o.start(t0); o.stop(t0 + dur + 0.05);
  }
  function noise(t0, dur, { vol = 0.4, type = 'bandpass', freq = 2000, to = null, q = 1 } = {}) {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; f.type = type; f.frequency.setValueAtTime(freq, t0);
    if (to) f.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    f.Q.value = q; g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t0, Math.random() * 1.2); s.stop(t0 + dur + 0.05);
  }
  function crackle(t0, n, spread, vol) {
    for (let i = 0; i < n; i++) noise(t0 + Math.random() * spread, 0.03, { vol, type: 'highpass', freq: 4000 + Math.random() * 3000 });
  }
  const run = fn => { const c = ac(); if (c) try { fn(c.currentTime + 0.01); } catch (e) { } };
  return {
    get enabled() { return enabled; },
    toggle() { enabled = !enabled; localStorage.setItem(KEY_SOUND, enabled ? '1' : '0'); if (enabled) ac(); return enabled; },
    unlock() { ac(); },
    musicOutput() {
      const c = ac(true); if (!c) return null;
      if (!musicMaster) { musicMaster = c.createGain(); musicMaster.gain.value = 0.0001; musicMaster.connect(c.destination); }
      return { ctx: c, master: musicMaster, noise: noiseBuf };
    },
    // 小烟花：哨音 + 爆裂 + 噼啪
    firework() { run(t => { tone(700, t, 0.28, { vol: 0.06, to: 1600 }); noise(t + 0.28, 0.35, { vol: 0.45, freq: 2500, q: 0.8 }); crackle(t + 0.4, 10, 0.5, 0.12); }); },
    // 中烟花 + 「你太棒了」欢快旋律
    bravo() {
      run(t => {
        tone(500, t, 0.35, { vol: 0.06, to: 1400 });
        noise(t + 0.35, 0.6, { vol: 0.7, type: 'lowpass', freq: 1800, to: 300 }); tone(140, t + 0.35, 0.4, { vol: 0.35, to: 50 });
        crackle(t + 0.5, 18, 0.7, 0.13);
        [523, 659, 784, 1047].forEach((f, i) => tone(f, t + 0.55 + i * 0.09, 0.16, { type: 'triangle', vol: 0.18 }));
        [784, 1047, 1319].forEach(f => tone(f, t + 0.95, 0.6, { type: 'triangle', vol: 0.12 }));
      });
    },
    pop() { run(t => { noise(t, 0.3, { vol: 0.35, freq: 1800 + Math.random() * 1500, q: 0.7 }); crackle(t + 0.1, 6, 0.4, 0.08); }); },
    // 爆炸：低频轰鸣
    boom() { run(t => { noise(t, 1.5, { vol: 1, type: 'lowpass', freq: 1400, to: 60 }); tone(95, t, 1.3, { vol: 0.6, to: 28 }); crackle(t + 0.2, 25, 1.2, 0.1); }); },
    // 挑战成功：号角 + 和弦
    success() {
      run(t => {
        [392, 523, 659, 784].forEach((f, i) => tone(f, t + i * 0.12, 0.22, { type: 'square', vol: 0.07 }));
        [523, 659, 784, 1047].forEach(f => { tone(f, t + 0.5, 1.1, { type: 'triangle', vol: 0.14 }); tone(f * 2, t + 0.5, 0.9, { vol: 0.03 }); });
      });
    },
    // 等级提升：快速上行琶音 + 闪光
    levelUp() {
      run(t => {
        [523, 587, 659, 784, 880, 1047, 1175, 1319, 1568].forEach((f, i) => tone(f, t + i * 0.055, 0.2, { type: 'triangle', vol: 0.14 }));
        [2093, 2637, 3136].forEach((f, i) => tone(f, t + 0.55 + i * 0.08, 0.45, { vol: 0.05 }));
        [1047, 1319, 1568].forEach(f => tone(f, t + 0.6, 0.9, { type: 'sine', vol: 0.1 }));
      });
    },
    // 宠物音效：每种宠物有自己的叫声；形态越大音调越低（小奶狗尖细，藏獒低沉）
    petSfx(kind, act = 'pet', stage = 2) {
      const pf = [1.35, 1.15, 1, 0.78, 0.95][stage] || 1;
      run(t => {
        const V = {
          dog: (t0, k = 1, v = 1) => { for (const o of [0, 0.17]) { tone(520 * pf * k, t0 + o, 0.09, { type: 'square', vol: 0.05 * v, to: 330 * pf * k }); noise(t0 + o, 0.07, { vol: 0.12 * v, freq: 1100 * pf, q: 1.2 }); } },
          cat: (t0, k = 1, v = 1) => { tone(620 * pf * k, t0, 0.2, { type: 'triangle', vol: 0.08 * v, to: 950 * pf * k }); tone(950 * pf * k, t0 + 0.18, 0.28, { type: 'triangle', vol: 0.07 * v, to: 560 * pf * k }); },
          chick: (t0, k = 1, v = 1) => { for (let i = 0; i < 3; i++) tone(2100 * pf * k, t0 + i * 0.08, 0.05, { vol: 0.07 * v, to: 2800 * pf * k }); },
          horse: (t0, k = 1, v = 1) => { for (let i = 0; i < 7; i++) tone(820 * pf * k * (1 - i * 0.05) * (i % 2 ? 1.07 : 1), t0 + i * 0.055, 0.07, { type: 'sawtooth', vol: 0.035 * v }); noise(t0 + 0.42, 0.18, { vol: 0.15 * v, type: 'lowpass', freq: 700 }); },
          unicorn: (t0, k = 1, v = 1) => { [1, 1.26, 1.5, 2].forEach((m, i) => tone(880 * pf * k * m, t0 + i * 0.07, 0.3, { type: 'triangle', vol: 0.06 * v })); noise(t0, 0.4, { vol: 0.06 * v, type: 'highpass', freq: 6000 }); },
          phoenix: (t0, k = 1, v = 1) => { tone(980 * pf * k, t0, 0.35, { type: 'sawtooth', vol: 0.035 * v, to: 1650 * pf * k }); tone(1650 * pf * k, t0 + 0.3, 0.2, { vol: 0.06 * v, to: 1200 * pf * k }); noise(t0, 0.5, { vol: 0.1 * v, freq: 3000, q: 0.6 }); },
          dragon: (t0, k = 1, v = 1) => { tone(150 * pf * k, t0, 0.55, { type: 'sawtooth', vol: 0.09 * v, to: 85 * pf * k }); tone(225 * pf * k, t0, 0.5, { type: 'square', vol: 0.03 * v, to: 120 * pf * k }); noise(t0, 0.55, { vol: 0.25 * v, type: 'lowpass', freq: 500 }); }
        };
        const voice = V[kind] || V.dog;
        if (act === 'pet') {
          if (kind === 'cat') for (let i = 0; i < 7; i++) noise(t + i * 0.07, 0.05, { vol: 0.22, type: 'lowpass', freq: 170 });          // 呼噜呼噜
          else if (kind === 'dragon') tone(110 * pf, t, 0.45, { type: 'triangle', vol: 0.12, to: 150 * pf });                              // 低声咕噜
          else if (kind === 'horse') noise(t, 0.3, { vol: 0.18, type: 'lowpass', freq: 600, to: 250 });                                   // 打响鼻
          else voice(t, 1.12, 0.7);
        } else if (act === 'eat') {
          for (let i = 0; i < 4; i++) noise(t + i * 0.13, 0.06, { vol: 0.2, freq: 1400 * pf, q: 2 });
          voice(t + 0.6, 1.05, 0.6);
        } else if (act === 'catch') { tone(300, t, 0.16, { type: 'triangle', vol: 0.08, to: 760 }); voice(t + 0.12, 1.1, 0.9); }
        else if (act === 'play') voice(t, 1.2, 0.8);
        else if (act === 'evolve') { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, t + i * 0.1, 0.3, { type: 'triangle', vol: 0.08 })); voice(t + 0.55, 1, 1); }
        else voice(t);
      });
    },
    petVoice(kind) { const [a, b] = PET_VOICE[kind] || [700, 900]; run(t => { tone(a, t, 0.12, { type: 'triangle', vol: 0.09, to: b }); tone(b, t + 0.1, 0.16, { type: 'triangle', vol: 0.07, to: a * 1.1 }); }); },
    freeze() { run(t => { for (let i = 0; i < 6; i++) tone(2400 - i * 220, t + i * 0.05, 0.25, { type: 'triangle', vol: 0.06 }); noise(t, 0.5, { vol: 0.2, type: 'highpass', freq: 5000 }); }); },
    cleanse() { run(t => { [784, 988, 1175, 1568].forEach((f, i) => tone(f, t + i * 0.07, 0.3, { vol: 0.09 })); }); },
    emote() { run(t => { tone(880, t, 0.08, { vol: 0.08 }); tone(1320, t + 0.07, 0.1, { vol: 0.07 }); }); },
    peek() { run(t => { tone(660, t, 0.25, { type: 'triangle', vol: 0.12, to: 1320 }); tone(990, t + 0.18, 0.35, { vol: 0.1 }); tone(1480, t + 0.36, 0.4, { vol: 0.08 }); }); },
    smoke() { run(t => { noise(t, 0.9, { vol: 0.5, freq: 300, to: 2600, q: 0.6 }); noise(t + 0.1, 1.2, { vol: 0.3, type: 'lowpass', freq: 600 }); }); },
    swap() { run(t => { tone(300, t, 0.45, { type: 'sawtooth', vol: 0.05, to: 1300 }); tone(1300, t + 0.4, 0.45, { type: 'sawtooth', vol: 0.05, to: 300 }); tone(1568, t + 0.8, 0.4, { vol: 0.1 }); }); },
    alarm() { run(t => { tone(660, t, 0.14, { type: 'square', vol: 0.06 }); tone(440, t + 0.16, 0.2, { type: 'square', vol: 0.06 }); }); },
    coin() { run(t => { tone(988, t, 0.09, { type: 'square', vol: 0.06 }); tone(1319, t + 0.08, 0.3, { type: 'square', vol: 0.06 }); }); },
    // 失败：沉闷撞击 + 「哇哇哇哇~」下行长号
    lose() {
      run(t => {
        tone(90, t, 0.5, { vol: 0.4, to: 40 }); noise(t, 0.4, { vol: 0.35, type: 'lowpass', freq: 500, to: 80 });
        [392, 370, 349].forEach((f, i) => { tone(f, t + 0.35 + i * 0.38, 0.34, { type: 'sawtooth', vol: 0.07 }); tone(f / 2, t + 0.35 + i * 0.38, 0.34, { type: 'triangle', vol: 0.08 }); });
        const t3 = t + 1.5, o = ctx.createOscillator(), lfo = ctx.createOscillator(), lg = ctx.createGain(), g = ctx.createGain();
        o.type = 'sawtooth'; o.frequency.setValueAtTime(330, t3); o.frequency.linearRampToValueAtTime(262, t3 + 1.1);
        lfo.frequency.value = 6; lg.gain.value = 9; lfo.connect(lg); lg.connect(o.frequency);
        g.gain.setValueAtTime(0.0001, t3); g.gain.exponentialRampToValueAtTime(0.08, t3 + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t3 + 1.2);
        o.connect(g); g.connect(master); o.start(t3); lfo.start(t3); o.stop(t3 + 1.25); lfo.stop(t3 + 1.25);
      });
    },
    // 平局：左右两个音从两侧靠拢，汇合成一个和弦
    tie() {
      run(t => {
        tone(330, t, 0.7, { type: 'triangle', vol: 0.12, to: 392 }); tone(523, t, 0.7, { type: 'triangle', vol: 0.12, to: 392 });
        noise(t + 0.7, 0.3, { vol: 0.35, freq: 1500, q: 0.8 });
        [392, 494, 587].forEach(f => tone(f, t + 0.72, 1.1, { type: 'triangle', vol: 0.11 }));
        [784, 988].forEach((f, i) => tone(f, t + 0.9 + i * 0.12, 0.5, { vol: 0.05 }));
      });
    }
  };
})();
const Music = (() => {
  let enabled = localStorage.getItem(KEY_MUSIC) !== '0', ctx = null, output = null, timer = null, nextAt = 0, step = 0;
  const stepTime = 60 / 154 / 4;
  const melody = [
    659,0,784,0,880,0,784,0,659,0,587,0,523,0,587,0,
    587,0,784,0,988,0,880,0,784,0,659,0,587,0,659,0,
    523,0,659,0,880,0,784,0,659,0,523,0,587,0,659,0,
    698,0,880,0,1047,0,880,0,784,0,698,0,587,0,523,0
  ];
  const roots = [130.81, 98, 110, 87.31];
  function note(freq, at, duration, volume, type = 'triangle', endFreq = null) {
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, at);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, at + duration);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(gain); gain.connect(output.master); osc.start(at); osc.stop(at + duration + 0.025);
  }
  function hat(at, loud = false) {
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    source.buffer = output.noise; filter.type = 'highpass'; filter.frequency.value = 6500;
    gain.gain.setValueAtTime(loud ? 0.012 : 0.006, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.035);
    source.connect(filter); filter.connect(gain); gain.connect(output.master);
    source.start(at, Math.random() * 1.5); source.stop(at + 0.04);
  }
  function schedule() {
    if (!ctx || !output) return;
    const horizon = ctx.currentTime + 0.12;
    while (nextAt < horizon) {
      const pos = step % melody.length, bar = Math.floor(pos / 16), beat = pos % 16;
      const pitch = melody[pos];
      if (pitch) note(pitch, nextAt, 0.16, 0.035);
      if (beat % 4 === 0) {
        note(roots[bar], nextAt, 0.22, 0.038, 'sine');
        note(105, nextAt, 0.11, 0.045, 'sine', 48);
      }
      if (beat % 2 === 0) hat(nextAt, beat === 0 || beat === 8);
      nextAt += stepTime; step++;
    }
  }
  function start() {
    if (!enabled || timer) return;
    output = SFX.musicOutput(); if (!output) return;
    ctx = output.ctx;
    const begin = () => {
      if (!enabled || timer) return;
      const now = ctx.currentTime;
      output.master.gain.cancelScheduledValues(now);
      output.master.gain.setTargetAtTime(0.16, now, 0.08);
      step = 0; nextAt = now + 0.06; schedule(); timer = setInterval(schedule, 25);
    };
    if (ctx.state === 'suspended') ctx.resume().then(begin).catch(() => {}); else begin();
  }
  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
    if (ctx && output) {
      const now = ctx.currentTime;
      output.master.gain.cancelScheduledValues(now);
      output.master.gain.setTargetAtTime(0.0001, now, 0.035);
    }
  }
  return {
    get enabled() { return enabled; },
    unlock: start,
    toggle() {
      enabled = !enabled; localStorage.setItem(KEY_MUSIC, enabled ? '1' : '0');
      if (enabled) start(); else stop();
      return enabled;
    }
  };
})();
function toggleSound(showMessage = true) {
  const on = SFX.toggle();
  const toggle = $('settingSound'); if (toggle) toggle.textContent = on ? '已开启' : '已关闭';
  if (showMessage) showToast(on ? '音效已开启' : '音效已关闭');
}
function openSettings() {
  if (!currentUser) return;
  autoPausePeak();
  window.SudokuUi.openSettings({ username: currentUser.username, isGuest: !!currentUser.isGuest }, Music.enabled, SFX.enabled);
}
function openChangePassword() {
  if (currentUser && !currentUser.isGuest) window.SudokuUi.openPassword({ username: currentUser.username, isGuest: false });
}
async function logoutCurrentAccount() {
  if (!currentUser) return;
  stopAllGames(); await window.SudokuApi.logout(); NET.reset(); localStorage.removeItem(KEY_CUR); currentUser = null;
  $('expPage').classList.add('hidden'); closeModal(); showAuth();
  showToast('已退出当前账号');
}

/* ==================== 特效 FX（Canvas 粒子烟花 + CSS 动画） ==================== */
const FX = (() => {
  let cv, g, parts = [], raf = 0, W = 0, H = 0, dpr = 1;
  const COLORS = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#06b6d4', '#3b82f6', '#a855f7', '#ec4899'];
  const wait = ms => new Promise(r => setTimeout(r, ms));
  function ensure() {
    if (!cv) { cv = $('fxCanvas'); g = cv.getContext('2d'); }
    const app = $('app'); dpr = window.devicePixelRatio || 1;
    if (app.clientWidth !== W || app.clientHeight !== H) {
      W = app.clientWidth; H = app.clientHeight;
      cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    }
  }
  function step() {
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const cur = parts; parts = [];
    for (const p of cur) {
      if (p.rocket) {
        p.x += p.vx; p.y += p.vy; p.vy += 0.14;
        if (p.vy >= -0.8) { burst(p.x, p.y, p.opt); if (p.sound) SFX.pop(); continue; }
        g.globalAlpha = 1; g.fillStyle = '#fef3c7'; g.beginPath(); g.arc(p.x, p.y, 2.4, 0, 7); g.fill();
        parts.push({ x: p.x, y: p.y, vx: rand(-.3, .3), vy: rand(0, .8), life: 16, max: 16, size: 1.6, color: '#fbbf24', gr: 0.02, drag: 0.94 });
        parts.push(p); continue;
      }
      if (--p.life <= 0) continue;
      p.vx *= p.drag; p.vy = p.vy * p.drag + p.gr; p.x += p.vx; p.y += p.vy;
      const a = p.life / p.max;
      g.globalAlpha = p.twinkle ? a * (0.5 + Math.random() * 0.5) : a;
      g.fillStyle = p.color; g.beginPath(); g.arc(p.x, p.y, p.size * (0.4 + a * 0.6), 0, 7); g.fill();
      parts.push(p);
    }
    g.globalAlpha = 1;
    raf = parts.length ? requestAnimationFrame(step) : 0;
    if (!raf) g.clearRect(0, 0, W, H);
  }
  function kick() { ensure(); if (!raf) raf = requestAnimationFrame(step); }
  function burst(x, y, { n = 40, speed = 3.2, size = 2, life = 45, colors } = {}) {
    const cs = colors || [pick(COLORS), pick(COLORS)];
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2, sp = speed * (0.35 + Math.sqrt(Math.random()) * 0.65);
      const lf = life * rand(0.7, 1.15);
      parts.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: lf, max: lf, size: size * rand(0.7, 1.2), color: pick(cs), gr: 0.06, drag: 0.965, twinkle: Math.random() < 0.35 });
    }
    kick();
  }
  function rocket(x, targetY, opt, sound) {
    ensure();
    const y0 = H + 5, vy = -Math.sqrt(2 * 0.14 * Math.max(40, y0 - targetY));
    parts.push({ rocket: true, x, y: y0, vx: rand(-.6, .6), vy, opt, sound }); kick();
  }
  function layer(html, cls, x, y) {
    const el = document.createElement('div'); el.className = cls; el.innerHTML = html;
    if (x !== undefined) { el.style.left = x + 'px'; el.style.top = y + 'px'; }
    $('fxLayer').appendChild(el); return el;
  }
  return {
    small(x, y) { burst(x, y, { n: 38, speed: 3, size: 2, life: 42 }); },
    medium(x, y) {
      burst(x, y, { n: 85, speed: 5, size: 2.6, life: 60 });
      setTimeout(() => burst(x, y, { n: 40, speed: 2.6, size: 2, life: 45, colors: ['#fde68a', '#fff7ed'] }), 160);
    },
    cheer(x, y, text) {
      const el = layer(esc(text), 'fx-cheer', x, Math.max(30, y)); setTimeout(() => el.remove(), 1500);
    },
    // 3 秒大烟花 + 爆炸
    async finale(ms = 3000) {
      ensure();
      const app = $('app'), dim = $('fxDim');
      dim.classList.add('on'); app.classList.remove('shake'); void app.offsetWidth; app.classList.add('shake');
      const fl = layer('', 'fx-flash'); setTimeout(() => fl.remove(), 600);
      SFX.boom();
      for (let i = 0; i < 5; i++) burst(rand(W * .15, W * .85), rand(H * .15, H * .5), { n: 110, speed: 6.5, size: 2.8, life: 70 });
      const start = Date.now(); let k = 0;
      const iv = setInterval(() => {
        k++;
        rocket(rand(W * .1, W * .9), rand(H * .08, H * .45), { n: 100, speed: rand(4.5, 7), size: 2.7, life: 70 }, k % 2 === 0);
        if (Math.random() < .5) burst(rand(W * .1, W * .9), rand(H * .1, H * .55), { n: 70, speed: 5, size: 2.4, life: 60 });
        if (k % 8 === 0) { SFX.boom(); app.classList.remove('shake'); void app.offsetWidth; app.classList.add('shake'); }
      }, 140);
      await wait(ms);
      clearInterval(iv); app.classList.remove('shake');
      await wait(400); dim.classList.remove('on');
    },
    async stamp(text, sub = 'CHALLENGE COMPLETE') {
      SFX.success();
      const el = layer(`<b>${esc(text)}</b><span>${esc(sub)}</span>`, 'fx-stamp');
      ensure(); burst(W / 2, H * .42, { n: 90, speed: 6, size: 2.4, life: 60, colors: ['#facc15', '#f59e0b', '#fff7ed'] });
      await wait(1700); el.remove();
    },
    async levelUp(info) {
      SFX.levelUp();
      const dim = $('fxDim'); dim.classList.add('on');
      const el = layer(`<div class="t">LEVEL UP!</div><div class="i">${info.icon}</div><div class="l">Lv.${info.level} ${esc(info.title)}</div>`, 'fx-lvup');
      ensure();
      for (let i = 0; i < 3; i++) setTimeout(() => burst(W / 2 + rand(-90, 90), H * .44 + rand(-90, 60), { n: 50, speed: 4, size: 2.2, life: 55, colors: ['#a78bfa', '#60a5fa', '#fde68a'] }), i * 250);
      await wait(2300); el.remove(); dim.classList.remove('on');
    },
    // 失败：灰暗滤镜 + 下落的「雨滴」粒子 + 坠落碎裂的「挑战失败」
    async defeat(text = '挑战失败', sub = 'DEFEAT') {
      ensure(); SFX.lose();
      const app = $('app'), dim = $('fxDim');
      dim.classList.add('on', 'gray');
      const el = layer(`<b>${esc(text)}</b><span>${esc(sub)}</span>`, 'fx-stamp lose');
      setTimeout(() => { app.classList.remove('shake'); void app.offsetWidth; app.classList.add('shake'); }, 650);
      const iv = setInterval(() => {
        for (let i = 0; i < 6; i++) parts.push({ x: rand(0, W), y: rand(-20, 0), vx: rand(-.3, .3), vy: rand(4, 7), life: 90, max: 90, size: rand(1, 1.8), color: pick(['#94a3b8', '#64748b', '#cbd5e1']), gr: 0.05, drag: 1 });
        kick();
      }, 60);
      setTimeout(() => { const p = { x: W / 2, y: H * .42 }; burst(p.x, p.y + 30, { n: 40, speed: 3, size: 2.2, life: 50, colors: ['#64748b', '#94a3b8', '#475569'] }); }, 650);
      await wait(2600);
      clearInterval(iv); el.remove(); app.classList.remove('shake'); dim.classList.remove('on', 'gray');
    },
    // 平局：左蓝右红两束光从两侧冲向中间，碰撞后迸发紫色烟花
    async draw(text = '平局', sub = 'DRAW') {
      ensure(); SFX.tie();
      const dim = $('fxDim'); dim.classList.add('on');
      const y = H * .42;
      for (let i = 0; i < 26; i++) {
        const d = i * 2;
        parts.push({ x: -10 - d, y: y + rand(-14, 14), vx: 9, vy: 0, life: 52, max: 52, size: 3 - i * 0.07, color: '#3b82f6', gr: 0, drag: 1 });
        parts.push({ x: W + 10 + d, y: y + rand(-14, 14), vx: -9, vy: 0, life: 52, max: 52, size: 3 - i * 0.07, color: '#ef4444', gr: 0, drag: 1 });
      }
      kick();
      await wait(700);
      const fl = layer('', 'fx-flash'); setTimeout(() => fl.remove(), 600);
      burst(W / 2, y, { n: 120, speed: 6, size: 2.6, life: 65, colors: ['#3b82f6', '#ef4444', '#a855f7', '#fff'] });
      const el = layer(`<b>${esc(text)}</b><span>🤝 ${esc(sub)}</span>`, 'fx-stamp tie');
      await wait(1800); el.remove(); dim.classList.remove('on');
    },
    shakeEl(el) { el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit'); }
  };
})();

// 棋盘格中心坐标（相对 #app）
function cellPos(boardId, r, c) {
  const el = $(boardId).children[r * 9 + c], a = $('app').getBoundingClientRect();
  if (!el) return { x: a.width / 2, y: a.height / 2 };
  const b = el.getBoundingClientRect();
  return { x: b.left - a.left + b.width / 2, y: b.top - a.top + b.height / 2 };
}
const unitCorrect = (st, cells) => cells.every(([i, j]) => st.board[i][j] === st.solution[i][j]);
function glowCells(boardId, cells) {
  const board = $(boardId);
  cells.forEach(([i, j], k) => { const el = board.children[i * 9 + j]; if (el) { el.style.animationDelay = k * 45 + 'ms'; el.classList.add('glow'); } });
}
// 填对一格后检查：完成一行/一列 → 小烟花；完成一个宫 → 中烟花 + 你太棒了
function celebrateUnits(mode, st, r, c) {
  const bid = mode === 'peak' ? 'peakBoard' : 'lanBoard';
  const row = Array.from({ length: 9 }, (_, j) => [r, j]), col = Array.from({ length: 9 }, (_, i) => [i, c]);
  const br = r - r % 3, bc = c - c % 3, box = Array.from({ length: 9 }, (_, k) => [br + Math.floor(k / 3), bc + k % 3]);
  let lines = 0;
  if (unitCorrect(st, row)) { glowCells(bid, row); const p = cellPos(bid, r, 4); FX.small(p.x, p.y); lines++; }
  if (unitCorrect(st, col)) { glowCells(bid, col); const p = cellPos(bid, 4, c); setTimeout(() => FX.small(p.x, p.y), lines * 150); lines++; }
  if (unitCorrect(st, box)) {
    glowCells(bid, box);
    const p = cellPos(bid, br + 1, bc + 1);
    FX.medium(p.x, p.y); FX.cheer(p.x, p.y - 10, '你太棒了！'); SFX.bravo();
    petSay(mode);
  } else if (lines) { SFX.firework(); petSay(mode, null, 0.6); }
}
// 全部完成：3 秒大烟花 → 挑战成功 →（升级动画）
async function celebrateWin(levelUpInfo, stampText = '挑战成功') {
  await FX.finale(3000);
  await FX.stamp(stampText);
  if (levelUpInfo) await FX.levelUp(levelUpInfo);
}

/* ==================== 通用对局引擎（个人巅峰与世界对战共用） ==================== */
const getState = mode => mode === 'peak' ? peakState : (lanState.isPlaying ? lanState : null);
const makeEmptyNotes = () => Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => new Set()));
const notesToArr = notes => notes.map(r => r.map(s => [...s].sort()));
const arrToNotes = arr => arr.map(r => r.map(a => new Set(a)));
function snapshot(st) { return { board: copy2D(st.board), notes: notesToArr(st.notes) }; }
function restoreSnap(st, sn) { st.board = copy2D(sn.board); st.notes = arrToNotes(sn.notes); }
function pushHistory(st) {
  st.history.push(snapshot(st));
  if (st.history.length > 20) st.history.shift();
  st.future = [];                       // 新操作清空重做分支
}
const canEdit = st => st && !st.isFinished && !st.isPaused;
const isSolved = st => st.board.every((row, r) => row.every((v, c) => v === st.solution[r][c]));
const sameBox = (r1, c1, r2, c2) => Math.floor(r1 / 3) === Math.floor(r2 / 3) && Math.floor(c1 / 3) === Math.floor(c2 / 3);

function editableSelection(st) {
  if (!st.selected) { showToast('请先选择一个格子'); return null; }
  const { r, c } = st.selected;
  if (st.smokeSet && st.smokeSet.has(r * 9 + c)) { showToast('💨 这个格子被烟雾遮住了'); return null; }
  if (st.peekUntil > 0) { showToast('👁️ 正在开天眼，稍后再填'); return null; }
  if (st.initial[r][c]) { showToast('这是题目给出的数字，不能修改'); return null; }
  return st.selected;
}
function afterChange(mode) {
  const st = getState(mode); if (!st) return;
  st.focus = null;
  HOOKS[mode].render();
  HOOKS[mode].save();
}
function clearPeerNotes(st, r, c, n) {
  for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++)
    if ((i === r || j === c || sameBox(i, j, r, c)) && st.notes[i][j].has(n)) st.notes[i][j].delete(n);
}
// 题目不唯一时（极限难度），若玩家的数字能构成另一个合法解，则改用该解，不算错误
function tryAltSolution(st, r, c, n) {
  const g = [];
  for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) {
    const v = st.initial[i][j] || (st.board[i][j] && st.board[i][j] === st.solution[i][j] ? st.board[i][j] : 0);
    g.push(v);
  }
  g[r * 9 + c] = n;
  const out = {};
  if (solveCount(g, 1, out) >= 1) { st.solution = to2D(out.sol); return true; }
  return false;
}

function gInput(mode, n) {
  const st = getState(mode); if (!canEdit(st)) return;
  if (st.frozenUntil > st.seconds) { showToast(`❄️ 键盘被冰冻，还剩 ${st.frozenUntil - st.seconds} 秒`); return; }
  // 未选中格子时点数字键：高亮棋盘上所有该数字
  if (!st.selected) { st.hlNum = st.hlNum === n ? 0 : n; HOOKS[mode].render(); return; }
  const s = editableSelection(st); if (!s) return;
  const { r, c } = s;
  if (st.isNoteMode) {
    if (st.board[r][c]) { showToast('该格已有数字，请先擦除'); return; }
    pushHistory(st);
    const set = st.notes[r][c]; set.has(n) ? set.delete(n) : set.add(n);
    return afterChange(mode);
  }
  if (st.board[r][c] === n) return;
  pushHistory(st);
  st.board[r][c] = n; st.notes[r][c].clear();
  if (n !== st.solution[r][c] && !(st.multi && tryAltSolution(st, r, c, n))) {
    st.errors++;
    afterChange(mode);
    HOOKS[mode].onError(st);
    return;
  }
  clearPeerNotes(st, r, c, n);
  afterChange(mode);
  if (isSolved(st)) HOOKS[mode].onComplete();
  else celebrateUnits(mode, st, r, c);
}
function gErase(mode) {
  const st = getState(mode); if (!canEdit(st)) return;
  const s = editableSelection(st); if (!s) return;
  const { r, c } = s;
  if (!st.board[r][c] && !st.notes[r][c].size) return;
  pushHistory(st);
  st.board[r][c] = 0; st.notes[r][c].clear();
  afterChange(mode);
}
function gUndo(mode) {
  const st = getState(mode); if (!canEdit(st)) return;
  if (!st.history.length) return showToast('没有可撤销的操作');
  st.future.push(snapshot(st));
  restoreSnap(st, st.history.pop());
  afterChange(mode);
}
function gRedo(mode) {
  const st = getState(mode); if (!canEdit(st)) return;
  if (!st.future.length) return showToast('没有可重做的操作');
  st.history.push(snapshot(st));
  if (st.history.length > 20) st.history.shift();
  restoreSnap(st, st.future.pop());
  afterChange(mode);
  if (isSolved(st)) HOOKS[mode].onComplete();
}
function gToggleNote(mode) {
  const st = getState(mode); if (!canEdit(st)) return;
  st.isNoteMode = !st.isNoteMode;
  showToast(st.isNoteMode ? '备注模式：点击数字标记候选数' : '已切换回填数模式');
  HOOKS[mode].render();
}
function gCandidates(mode) {
  const st = getState(mode); if (!canEdit(st)) return;
  pushHistory(st);
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++)
    st.notes[r][c] = st.board[r][c] ? new Set() : new Set(candidatesOf(st.board, r, c));
  afterChange(mode);
  showToast('已重算所有空格的候选数');
}
function gMove(mode, dr, dc) {
  const st = getState(mode); if (!canEdit(st)) return;
  if (!st.selected) st.selected = { r: 0, c: 0 };
  else st.selected = { r: (st.selected.r + dr + 9) % 9, c: (st.selected.c + dc + 9) % 9 };
  HOOKS[mode].render();
}

/* ==================== 棋盘与键盘渲染 ==================== */
function renderBoard(st, el) {
  const sel = st.selected, selVal = sel ? st.board[sel.r][sel.c] : 0;
  const hl = sel ? selVal : (st.hlNum || 0);   // 选中有数字的格子（或无选中时点数字键）→ 高亮所有相同数字
  let h = '';
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
    const v = st.board[r][c], cls = ['cell'];
    if (c === 2 || c === 5) cls.push('br');
    if (r === 2 || r === 5) cls.push('bb');
    if (st.initial[r][c]) cls.push('fixed'); else if (v && v !== st.solution[r][c]) cls.push('err');
    const isSel = sel && sel.r === r && sel.c === c;
    if (isSel) cls.push('sel');
    else if (hl && v === hl) cls.push('same');
    else if (sel && (sel.r === r || sel.c === c || sameBox(r, c, sel.r, sel.c))) cls.push('peer');
    if (st.focus && st.focus.r === r && st.focus.c === c) cls.push('focus');
    if (st.flash && st.flash.r === r && st.flash.c === c) cls.push('flash');
    if (st.swapFx && st.swapFx.has(r * 9 + c)) cls.push('swapfx');
    if (st.smokeSet && st.smokeSet.has(r * 9 + c)) { h += `<div class="cell smoke${c === 2 || c === 5 ? ' br' : ''}${r === 2 || r === 5 ? ' bb' : ''}" data-r="${r}" data-c="${c}"></div>`; continue; }
    let inner = '';
    if (v) inner = v;
    else if (st.notes[r][c].size) {
      inner = '<div class="notes">';
      for (let n = 1; n <= 9; n++) inner += st.notes[r][c].has(n) ? `<span${n === hl ? ' class="hit"' : ''}>${n}</span>` : '<span></span>';
      inner += '</div>';
    }
    h += `<div class="${cls.join(' ')}" data-r="${r}" data-c="${c}">${inner}</div>`;
  }
  el.innerHTML = h;
  st.flash = null; st.swapFx = null;
}
function initNumpad(elId, mode) {
  const el = $(elId);
  el.innerHTML = Array.from({ length: 9 }, (_, i) => `<button class="num" data-n="${i + 1}">${i + 1}<small></small></button>`).join('');
  el.addEventListener('click', e => { const b = e.target.closest('.num'); if (b) gInput(mode, +b.dataset.n); });
}
function initPeakNumpad() { initNumpad('peakNumpad', 'peak'); }
function initLanNumpad() { initNumpad('lanNumpad', 'lan'); }
function updateNumpad(st, elId) {
  const cnt = Array(10).fill(0);
  st.board.forEach((row, r) => row.forEach((v, c) => { if (v && v === st.solution[r][c]) cnt[v]++; }));
  const el = $(elId);
  el.classList.toggle('note', st.isNoteMode);
  el.querySelectorAll('.num').forEach(b => {
    const rem = 9 - cnt[+b.dataset.n];
    b.querySelector('small').textContent = rem > 0 ? rem : '';
    b.classList.toggle('done', rem <= 0);
  });
}
function updateTools(st, elId) {
  const el = $(elId);
  el.querySelector('[data-act=note]').classList.toggle('on', st.isNoteMode);
  el.querySelector('[data-act=undo]').disabled = !st.history.length;
  el.querySelector('[data-act=redo]').disabled = !st.future.length;
}
function bindBoard(elId, mode) {
  $(elId).addEventListener('click', e => {
    const cell = e.target.closest('.cell'); const st = getState(mode);
    if (!cell || !st || st.isPaused) return;
    if (st.smokeSet && st.smokeSet.has(+cell.dataset.r * 9 + +cell.dataset.c)) return showToast('💨 这个格子被烟雾遮住了');
    const r = +cell.dataset.r, c = +cell.dataset.c;
    st.selected = { r, c };
    st.hlNum = 0;
    HOOKS[mode].render();
  });
}

/* ==================== 个人巅峰（单机模式） ==================== */
let peakState = null;
const peakKey = () => 'peak_save_' + currentUser.id;
const peakVisible = () => !!peakState && curTab === 'peak';

function calcPeakScore(st = peakState) {
  const baseScore = 1000 + Math.max(0, st.levelIdx || 0) * 150;
  return Math.max(Math.round(baseScore - Math.floor(st.seconds / 60) * 20 - st.errors * 100), 10);
}
function startPeakTimer() {
  stopPeakTimer();
  peakState.timer = setInterval(() => {
    const st = peakState;
    if (!st || st.isPaused || st.isFinished) return;
    st.seconds++;
    $('peakTime').textContent = fmtTime(st.seconds);
    $('peakScore').textContent = calcPeakScore();
    while (st.petDrops && st.petDrops.length && st.petDrops[0] <= st.seconds) { st.petDrops.shift(); petDropItem('peak'); }
    if (st.seconds % 5 === 0) savePeakGame();     // 每 5 秒自动保存
  }, 1000);
}
function stopPeakTimer() { if (peakState && peakState.timer) { clearInterval(peakState.timer); peakState.timer = null; } }

function savePeakGame() {
  if (!peakState || !currentUser) return;
  const st = peakState;
  writeJSON(peakKey(), {
    levelIdx: st.levelIdx, solution: st.solution, board: st.board, initial: st.initial,
    notes: notesToArr(st.notes), errors: st.errors, seconds: st.seconds, hints: st.hints,
    history: st.history, isFinished: st.isFinished, multi: !!st.multi, petHint: st.petHint || 0, petDrops: st.petDrops || []
  });
}
function loadPeakSave() {
  if (!currentUser) return null;
  const d = readJSON(peakKey(), null);
  const ok9 = a => Array.isArray(a) && a.length === 9 && a.every(r => Array.isArray(r) && r.length === 9);
  if (!d || d.isFinished || !ok9(d.board) || !ok9(d.solution) || !ok9(d.initial) || !ok9(d.notes) || !LEVELS[d.levelIdx]) return null;
  return d;
}
function buildPeakState(levelIdx, data) {
  return {
    levelIdx, board: copy2D(data.board), solution: copy2D(data.solution), initial: copy2D(data.initial),
    notes: data.notes ? arrToNotes(data.notes) : makeEmptyNotes(), selected: null,
    errors: data.errors || 0, seconds: data.seconds || 0,
    hints: data.hints ?? LEVELS[levelIdx].hints, isNoteMode: false,
    history: Array.isArray(data.history) ? data.history.slice(-20) : [], future: [],
    isFinished: false, isPaused: false, timer: null, multi: !!data.multi, focus: null, flash: null,
    // 宠物 Lv.5「提示」：每局 1 次免费提示（新开局才发放，存档里记住剩余次数）
    petHint: data.petHint ?? (petHas(activePet(), 5) ? 1 : 0), petSayText: '',
    // 宠物 Lv.3「寻宝」：开局时安排好道具掉落的时间点
    petDrops: Array.isArray(data.petDrops) ? data.petDrops : Array.from({ length: petDropCount(activePet()) }, () => (data.seconds || 0) + Math.round(rand(15, 120))).sort((a, b) => a - b),
    petFound: []
  };
}
function startPeak(levelIdx) {
  withLoading(() => {
    const g = generateSudoku(LEVELS[levelIdx].holes);
    stopPeakTimer();
    peakState = buildPeakState(levelIdx, { board: g.puzzle, solution: g.solution, initial: g.puzzle, multi: !g.unique });
    showPeakGame();
    if (!g.unique) showToast('高难度题可能有多个合法解；填出任意一种完整解即可通关。');
    savePeakGame();
  });
}
function resumePeak() {
  const d = loadPeakSave();
  if (!d) { showToast('没有可继续的存档'); return renderPeakSelect(); }
  stopPeakTimer();
  peakState = buildPeakState(d.levelIdx, d);
  showPeakGame();
}
function showPeakGame() {
  if (curTab !== 'peak') switchTab('peak');
  $('peakSelect').classList.add('hidden');
  $('peakGame').classList.remove('hidden');
  $('peakTip').classList.add('hidden');
  renderPeak();
  startPeakTimer();
}
function leavePeakGame() {
  if (peakState) { savePeakGame(); stopPeakTimer(); }
  peakState = null;
  $('peakGame').classList.add('hidden');
  $('peakSelect').classList.remove('hidden');
  renderPeakSelect();
}

function renderPeak() {
  const st = peakState; if (!st) return;
  renderBoard(st, $('peakBoard'));
  updateNumpad(st, 'peakNumpad');
  updateTools(st, 'peakTools');
  $('peakLevelName').textContent = '个人巅峰 · ' + LEVELS[st.levelIdx].name;
  $('peakTime').textContent = fmtTime(st.seconds);
  $('peakErr').textContent = st.errors + '/3';
  $('peakErr').classList.toggle('bad', st.errors >= 3);
  $('peakHints').textContent = st.hints;
  $('peakHintBadge').textContent = st.hints;
  $('peakScore').textContent = calcPeakScore();
  $('peakTools').querySelector('[data-act=hint]').disabled = st.hints <= 0;
  $('peakPause').classList.toggle('hidden', !st.isPaused);
  $('peakPauseBtn').textContent = st.isPaused ? '▶' : '⏸';
  renderPetBar('peak');
}
function peakInputNumber(n) { gInput('peak', n); }
function peakHint() {
  const st = peakState; if (!canEdit(st)) return;
  if (st.hints <= 0) return showToast(LEVELS[st.levelIdx].hints ? '提示次数已用完' : '该难度不提供提示');
  const s = editableSelection(st); if (!s) return;
  const { r, c } = s;
  if (st.board[r][c] === st.solution[r][c]) return showToast('这个格子已经填对了');
  pushHistory(st);
  st.board[r][c] = st.solution[r][c]; st.notes[r][c].clear();
  clearPeerNotes(st, r, c, st.board[r][c]);
  st.hints--; st.flash = { r, c };
  afterChange('peak');
  showToast(`已填入 ${st.board[r][c]}，剩余提示 ${st.hints} 次`);
  if (isSolved(st)) checkPeakWin();
  else celebrateUnits('peak', st, r, c);
}
function peakThink() {
  const st = peakState; if (!canEdit(st)) return;
  const res = analyzeBoard(st.board);
  if (res.r !== undefined) { st.selected = { r: res.r, c: res.c }; }
  renderPeak();
  if (res.r !== undefined) { st.focus = { r: res.r, c: res.c }; renderBoard(st, $('peakBoard')); }
  $('peakTipText').textContent = '🧠 ' + res.text;
  $('peakTip').classList.remove('hidden');
}
function peakTogglePause(force) {
  const st = peakState; if (!st || st.isFinished) return;
  st.isPaused = force === undefined ? !st.isPaused : force;
  savePeakGame();
  renderPeak();
}
function autoPausePeak() { if (peakState && !peakState.isFinished && !peakState.isPaused) peakTogglePause(true); }
function peakOnError(st) {
  showToast(`填写错误！已错 ${st.errors} 次（-100 分）`);
  petSay('peak', pick(['别灰心，再看看~', '没关系，我相信你！', '仔细看看同一行哦']), 0.5);
  if (st.errors === 3) {
    showModal({
      title: '⚠️ 错误已达 3 次',
      html: '每次错误都会扣除 100 分。<br>你可以继续挑战，也可以重新开始本难度。',
      buttons: [
        { text: '重新开始', cls: 'ghost', onClick: () => startPeak(st.levelIdx) },
        { text: '继续挑战' }
      ]
    });
  }
}

// 通关检测与结算
function checkPeakWin() {
  const st = peakState;
  if (!st || st.isFinished || !isSolved(st)) return false;
  st.isFinished = true; st.selected = null;
  stopPeakTimer();
  const i = st.levelIdx, u = currentUser, score = calcPeakScore();
  const before = getLevelInfo(u.totalScore);
  const wasNextLocked = i < 6 && !isUnlocked(i + 1);
  const isNewHigh = score > u.highScores[i], isNewTime = !u.bestTimes[i] || st.seconds < u.bestTimes[i];
  // 个人巅峰只记录通关、积分和用时，不计入对战总局数与胜率统计。
  u.totalScore += score; u.completedCount[i]++; u.totalTime += st.seconds;
  const coins = PEAK_COIN_REWARD[i]; u.coins += coins;
  u.bestScore = Math.max(u.bestScore, score);
  if (isNewHigh) u.highScores[i] = score;
  if (isNewTime) u.bestTimes[i] = st.seconds;
  trackDaily('peak');
  // 宠物：经验 + 寻宝
  const pet = activePet(), petGain = petGainExp(PET_EXP.peak), found = st.petFound || [];
  addActivity(`通关「${LEVELS[i].name}」，用时 ${fmtTimeCN(st.seconds)}，+${score} 分，+${coins} 铜板`);
  const after = getLevelInfo(u.totalScore);
  if (after.level > before.level) { addActivity(`升级到 ${after.icon} Lv.${after.level} ${after.title}`); pushNews('levelup', after.level); }
  if (i >= 2) pushNews('peak', i);
  const unlockedNow = wasNextLocked && isUnlocked(i + 1);
  if (unlockedNow) addActivity(`解锁新难度「${LEVELS[i + 1].name}」`);
  saveUsers(); savePeakGame(); renderPeak();

  const next = i < 6 && isUnlocked(i + 1) ? i + 1 : i;
  const levelBonus = i * 150;
  const timePenalty = Math.floor(st.seconds / 60) * 20, errPenalty = st.errors * 100;
  let extra = '';
  const leveled = after.level > before.level;
  if (leveled) extra += `<div class="hl">⬆️ 升级！${after.icon} ${after.title} · Lv.${after.level}</div>`;
  if (unlockedNow) extra += `<div class="hl">🔓 解锁新难度「${LEVELS[i + 1].name}」</div>`;
  if (pet) extra += `<div class="kv"><span>🐾 ${petName(pet)}</span><b>经验 +${petGain}${found.length ? ' · 捡到 ' + found.map(k => PROPS[k].name).join('、') : ''}</b></div>`;
  if (isNewHigh || isNewTime) extra += `<div class="hl">🏅 ${isNewHigh ? '新的最高分' : ''}${isNewHigh && isNewTime ? ' · ' : ''}${isNewTime ? '新的最快用时' : ''}</div>`;
  celebrateWin(leveled ? after : null).then(() => showModal({
    title: '🎉 通关成功',
    html: `<div class="score-big">+${score}</div><div class="muted" style="margin-bottom:10px">本局得分</div>
      <div class="kv"><span>难度</span><b>${LEVELS[i].name}</b></div>
      <div class="kv"><span>用时</span><b>${fmtTimeCN(st.seconds)}</b></div>
      <div class="kv"><span>基础分</span><b>1000</b></div>
      <div class="kv"><span>难度加分</span><b>+${levelBonus}</b></div>
      <div class="kv"><span>用时扣分（每60秒 -20）</span><b>-${timePenalty}</b></div>
      <div class="kv"><span>错误扣分（${st.errors} 次 × 100）</span><b>-${errPenalty}</b></div>
      <div class="kv"><span>铜板奖励</span><b class="coin">🪙 +${coins}（余额 ${money(u.coins)}）</b></div>
      <div class="kv"><span>当前等级</span><b>${after.icon} Lv.${after.level} ${after.title}</b></div>${extra}`,
    buttons: [
      { text: '返回', cls: 'ghost', onClick: leavePeakGame },
      { text: next !== i ? `下一关「${LEVELS[next].name}」` : '再来一局', onClick: () => startPeak(next) }
    ]
  }));
  return true;
}

function renderPeakSelect() {
  if (!currentUser) return;
  const save = loadPeakSave(), rec = recommendedLevel(), u = currentUser;
  let h = '<div class="page-title">🏔️ 个人巅峰<span class="muted">通关解锁更高难度</span></div>';
  if (save) {
    h += `<div class="card continue-card"><h3>▶ 继续上次游戏</h3>
      <p>难度「${LEVELS[save.levelIdx].name}」 · 已用时 ${fmtTime(save.seconds)} · 错误 ${save.errors} 次 · 剩余提示 ${save.hints} 次</p>
      <button class="btn block" id="btnResume" style="margin-top:10px">继续游戏</button></div>`;
  }
  LEVELS.forEach((L, i) => {
    const open = isUnlocked(i);
    const stats = u.completedCount[i]
      ? `通关 ${u.completedCount[i]} 次 · 最高 ${u.highScores[i]} 分 · 最快 ${fmtTime(u.bestTimes[i])}`
      : '尚未通关';
    const lockText = open ? '' : `🔒 通关「${LEVELS[L.unlock].name}」${L.required} 次后解锁`;
    h += `<button class="lv-item" data-lv="${i}" ${open ? '' : 'disabled'}>
      <span class="lv-badge" style="background:${open ? L.color : '#94a3b8'}">${open ? i + 1 : '🔒'}</span>
      <span class="lv-main"><b>${L.name}</b>${i === rec ? '<span class="tag">推荐</span>' : ''}
        <span class="muted">挖空 ${L.holes} 格 · 提示 ${L.hints} 次</span>
        <span class="muted">${open ? stats : lockText}</span></span>
      <span class="muted">${open ? '›' : ''}</span></button>`;
  });
  const el = $('peakSelect'); el.innerHTML = h;
  if (save) $('btnResume').onclick = resumePeak;
  el.querySelectorAll('.lv-item').forEach(b => b.onclick = () => {
    const i = +b.dataset.lv;
    if (save) showModal({
      title: '开始新游戏？', html: `你有一局「${LEVELS[save.levelIdx].name}」尚未完成，开始新游戏会覆盖这个存档。`,
      buttons: [{ text: '取消', cls: 'ghost' }, { text: '开始新游戏', onClick: () => startPeak(i) }]
    });
    else startPeak(i);
  });
}

/* ==================== 我的 ==================== */
let lbUpdatedAt = Date.now();
function leaderboardRows() {
  return usersDB.filter(u => !u.isGuest)
    .sort((a, b) => b.totalScore - a.totalScore || a.totalTime - b.totalTime)
    .slice(0, 50);
}
function leaderboardHTML() {
  const rows = leaderboardRows();
  if (!rows.length) return '<div class="empty">暂无数据</div>';
  return rows.map((u, i) => {
    const rank = i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1;
    const lv = getLevelInfo(u.totalScore);
    return `<div class="lb-item ${u.id === currentUser.id ? 'me' : ''}"><span class="lb-rank">${rank}</span>${avatarHTML('lb-av', u.avatar, u.username)}
      <span class="lb-name">${esc(u.username)} <span class="muted">${lv.icon} Lv.${lv.level}</span></span>
      <span class="lb-score">${u.totalScore.toLocaleString()}</span></div>`;
  }).join('');
}
function refreshLeaderboard() {
  lbUpdatedAt = Date.now();
  const box = $('lbList'); if (box && currentUser) box.innerHTML = leaderboardHTML();
  updateLbTime();
  if (window.SudokuApi) window.SudokuApi.getLeaderboard().then(rows => {
    if (!Array.isArray(rows)) return;
    const current = currentUser;
    usersDB = rows.filter(u => u && u.id !== (current && current.id));
    if (current) usersDB.unshift(current);
    const list = $('lbList'); if (list && currentUser) list.innerHTML = leaderboardHTML();
    lbUpdatedAt = Date.now(); updateLbTime();
  }).catch(() => {});
}
function updateLbTime() { const t = $('lbTime'); if (t) t.textContent = timeAgo(lbUpdatedAt) + '更新'; }

function renderMe() {
  const u = currentUser; if (!u) return;
  if (meView === 'help') return renderHelp();
  if (meView === 'history') return renderHistory();
  if (meView === 'items') return renderMyItems();
  window.SudokuUi.closeInventory();
  if (meView === 'pets') return renderPets();
  const info = getLevelInfo(u.totalScore), save = loadPeakSave();
  const acts = u.activities.length
    ? u.activities.slice(0, 8).map(a => `<div class="act-item"><span class="muted">${timeAgo(a.t)}</span><span>${esc(a.text)}</span></div>`).join('')
    : '<div class="empty">还没有动态，去挑战一局吧</div>';
  $('page-me').innerHTML = `
    <div class="page-title">数独世界<span class="title-btns"><button class="icon-btn tip-btn" id="meHelpBtn" data-tip="帮助" aria-label="帮助">?</button><button class="icon-btn settings-open-btn" title="设置" aria-label="设置">⚙️</button></span></div>
    <div class="card profile">
      ${avatarHTML('avatar', u.avatar, u.username, `id="meAvatar" title="${u.isGuest ? '注册 / 切换账号' : '更换头像 / 切换账号'}"`, 'button')}
      <div class="pinfo">
        <div class="pname">${esc(u.username)} <span style="font-size:13px">${u.isGuest ? '' : money(u.coins)}</span></div>
        <div class="ptier">${info.icon} ${info.title} · Lv.${info.level}</div>
        <div class="lvbar"><i style="width:${(info.progress * 100).toFixed(1)}%"></i></div>
        <div class="muted">${info.req ? `${info.into.toLocaleString()} / ${info.req.toLocaleString()} · 距下一级还差 ${info.nextReq.toLocaleString()} 分` : '已达到满级 Lv.50'}</div>
        ${(() => { const p = activePet(u); return p ? `<span class="prof-pet">${petIcon(p.key, petStage(p))}${petName(p)} Lv.${p.st.lv}</span>` : ''; })()}
      </div>
    </div>
    <div class="card stat-grid">
      <div><b>${u.totalScore.toLocaleString()}</b><span>总积分</span></div>
      <div><b>${u.gamesPlayed}</b><span>总局数</span></div>
      <div><b>${u.wins}</b><span>胜场</span></div>
      <div><b>${u.bestScore}</b><span>最高单局</span></div>
    </div>
    ${u.isGuest ? '' : dailyCardHTML(u)}
    <div class="card"><h3>🎮 开始游戏</h3>
      <div class="row">
        <button class="btn" id="meNew">新游戏</button>
        <button class="btn secondary" id="meContinue" ${save ? '' : 'disabled'}>继续${save ? '「' + LEVELS[save.levelIdx].name + '」' : '游戏'}</button>
      </div>
    </div>
    ${u.isGuest
      ? `<div class="guest-bar"><span>你正在以游客身份游玩，注册后可进入全服排行榜、世界对战并在商城购买道具。</span><button class="btn sm" id="meReg">去注册</button></div>`
      : `<div class="card"><h3>🌍 全服排行榜<span class="muted" id="lbTime"></span></h3><div id="lbList">${leaderboardHTML()}</div></div>`}
    <div class="card" style="padding:4px 12px">
      <button class="menu-item" id="meShop"><span class="mi">🎒</span><span class="mt">我的道具</span><span class="ma">${Object.values(u.items).reduce((a, b) => a + b, 0)} 件 ›</span></button>
      ${u.isGuest ? '' : `<button class="menu-item" id="meHist"><span class="mi">⚔️</span><span class="mt">对战战绩</span><span class="ma">${ratingTier(u.rating)} · ${u.rating}分 ›</span></button>`}
      ${u.isGuest ? '' : `<button class="menu-item" id="mePets"><span class="mi">🐾</span><span class="mt">我的宠物</span><span class="ma">${Object.keys(u.pets).length ? Object.keys(u.pets).length + ' 只 ›' : '去领养 ›'}</span></button>`}
    </div>
    <div class="card"><h3>📰 最近动态</h3>${acts}</div>`;
  updateLbTime();
  $('meAvatar').onclick = openAvatarModal;
  $('meHelpBtn').onclick = () => { meView = 'help'; renderMe(); $('page-me').scrollTop = 0; };
  if ($('mePets')) $('mePets').onclick = () => { meView = 'pets'; renderMe(); $('page-me').scrollTop = 0; };
  $('meShop').onclick = () => { meView = 'items'; renderMe(); $('page-me').scrollTop = 0; };
  if ($('meHist')) $('meHist').onclick = () => { meView = 'history'; renderMe(); $('page-me').scrollTop = 0; };
  if ($('meSign')) $('meSign').onclick = doSignIn;
  $('page-me').querySelectorAll('[data-claim]').forEach(b => b.onclick = () => claimDaily(b.dataset.claim));
  if ($('meReg')) $('meReg').onclick = showAuth;
  $('meNew').onclick = () => { if (peakState) leavePeakGame(); switchTab('peak'); };
  $('meContinue').onclick = () => { if (peakState) leavePeakGame(); switchTab('peak'); resumePeak(); };
}


function dailyCardHTML(u) {
  const st = signStatus(u), d = ensureDaily(u);
  const days = SIGN_REWARD.map((r, i) => `<div class="${i < st.streak ? 'on' : ''}${!st.signed && i === st.nextDay - 1 ? ' today' : ''}">第${i + 1}天<b>${r}</b></div>`).join('');
  const tasks = DAILY_TASKS.map(T => {
    const p = d.prog[T.id] || 0, done = p >= T.need, got = d.claimed[T.id];
    return `<div class="daily-row"><span class="dn">${T.name} <span class="dp">${p}/${T.need}</span></span><span class="coin">🪙${T.reward}</span>
      <button class="btn sm ${done && !got ? '' : 'secondary'}" data-claim="${T.id}" ${done && !got ? '' : 'disabled'}>${got ? '已领取' : done ? '领取' : '未完成'}</button></div>`;
  }).join('');
  return `<div class="card"><h3>📅 每日签到<span class="muted">连续 ${st.streak} 天</span></h3><div class="sign-days">${days}</div>
    <button class="btn block ${st.signed ? 'secondary' : ''}" id="meSign" ${st.signed ? 'disabled' : ''}>${st.signed ? '今日已签到' : `签到领取 ${SIGN_REWARD[st.nextDay - 1]} 铜板`}</button>
    <h3 style="margin-top:14px">📋 每日任务<span class="muted">每天 0 点刷新</span></h3>${tasks}</div>`;
}
function renderMyItems() {
  if (!currentUser) return;
  const owned = Object.entries(PROPS).filter(([key]) => (currentUser.items[key] || 0) > 0);
  window.SudokuUi.openInventory(owned.map(([key, prop]) => ({
    key, name: prop.name, icon: prop.icon, description: PROP_DESC[key], quantity: currentUser.items[key]
  })));
}
/* ==================== 我的宠物 ==================== */
function petSkillsHTML(lv) {
  return `<div class="skill-list">${PET_SKILLS.map(k => `<div class="${lv >= k.lv ? 'on' : ''}">${lv >= k.lv ? '✓' : '🔒'} Lv.${k.lv}「${k.name}」${k.desc}</div>`).join('')}</div>`;
}
function renderPets() {
  const u = currentUser, p = activePet(u), owned = Object.keys(PETS).filter(k => u.pets[k]);
  const head = `<div class="page-title"><button class="back-btn" id="petBack">‹ 返回</button><span>🐾 我的宠物</span><span>${money(u.coins)}</span></div>`;
  if (!owned.length) {
    $('page-me').innerHTML = head + `<div class="card notice-card"><div class="big">🐾</div><p>你还没有宠物。宠物可以陪你对战、帮你提示、捡道具。</p>
      <button class="btn" id="petShop" style="margin-top:12px">去商城领养</button></div><div class="card"><h3>✨ 宠物技能</h3>${petSkillsHTML(0)}</div>`;
  } else {
    const st = p.st, need = petNeed(st.lv), full = st.lv >= PET_MAX, stage = petStage(p), fed = fedToday(st), fedFull = fed >= FEED_PER_DAY;
    const evo = `<div class="evo-row">${PET_FORMS[p.key].map((f, i) => `<button type="button" class="evo ${i <= stage ? 'on' : ''} ${i === stage ? 'cur' : ''}" data-pet-preview="${i}" aria-label="预览${f.n}，Lv.${i * 2 + 1}">${petIcon(p.key, i)}<b>${i <= stage ? f.n : '？？？'}</b><span>Lv.${i * 2 + 1}</span></button>`).join('')}</div>`;
    const foods = Object.entries(FOODS).map(([k, F]) => `<button data-feed="${k}" ${full || fedFull || (!u.food[k] && u.coins < F.cost) ? 'disabled' : ''}>${F.svg}${F.name}
      <span class="muted">经验 +${Math.round(F.exp * p.P.mult)}</span><span class="${u.food[k] ? 'own' : 'coin'}">${u.food[k] ? '背包 ×' + u.food[k] : '🪙' + F.cost}</span></button>`).join('');
    const list = owned.map(k => {
      const P = PETS[k], q = u.pets[k], on = k === u.petActive;
      return `<div class="card pet-card ${on ? 'active' : ''}"><div class="pet-big">${petIcon(k, petStageOfLv(q.lv))}</div>
        <div class="pm"><b>${petForm(k, petStageOfLv(q.lv)).n}</b> <span class="muted">${P.name} · Lv.${q.lv}</span><div class="pet-exp"><i style="width:${q.lv >= PET_MAX ? 100 : (q.exp / petNeed(q.lv) * 100).toFixed(1)}%"></i></div>
        <span class="muted">寻宝 ${Math.round(P.drop * 100)}% · 经验 ×${P.mult}</span></div>
        <button class="btn sm ${on ? 'secondary' : ''}" data-act-pet="${k}" ${on ? 'disabled' : ''}>${on ? '出战中' : '出战'}</button></div>`;
    }).join('');
    $('page-me').innerHTML = head + `
      <div class="pet-yard home" id="homeYard"><canvas></canvas><div class="yard-ui" id="homePet"></div></div>
      <p class="muted" style="text-align:center;margin:-4px 0 10px">点宠物抚摸，点草地移动；☁️ 起飞翱翔，🌿 庭院漫游</p>
      <div class="card"><div class="pet-card">
        <div class="pm"><b style="font-size:16px">${petName(p)}</b> <span class="muted">${p.P.name} · Lv.${st.lv} / ${PET_MAX} · 出战中</span>
        <div class="pet-exp"><i style="width:${full ? 100 : (st.exp / need * 100).toFixed(1)}%"></i></div>
        <span class="muted">${full ? '已满级' : `经验 ${st.exp} / ${need}`} · 对战胜 +${Math.round(PET_EXP.win * p.P.mult)} / 平 +${Math.round(PET_EXP.tie * p.P.mult)} / 负 +${Math.round(PET_EXP.lose * p.P.mult)}，巅峰通关 +${Math.round(PET_EXP.peak * p.P.mult)}</span></div></div>
        <h3 style="margin-top:12px">🌱 成长形态<span class="muted">Lv.1 / 3 / 5 / 7 / 9 进化</span></h3>${evo}
        <h3 style="margin-top:12px">🍖 喂食<span class="muted" style="${fedFull ? 'color:var(--danger)' : ''}">今日 ${fed}/${FEED_PER_DAY} 次${fedFull ? '，明天再来' : ' · 背包没有时用铜板买'}</span></h3><div class="food-row">${foods}</div>
        <h3 style="margin-top:12px">✨ 技能</h3>${petSkillsHTML(st.lv)}</div>
      <div class="page-title" style="font-size:16px">🏠 宠物小屋<span class="muted">每次只能带一只出战</span></div>${list}
      <button class="btn secondary block" id="petShop">去商城领养更多宠物</button>`;
  }
  $('petBack').onclick = () => { meView = 'main'; renderMe(); };
  $('petShop').onclick = () => switchTab('shop');
  $('page-me').querySelectorAll('[data-feed]').forEach(b => b.onclick = () => feedPet(b.dataset.feed, 'home'));
  if ($('homeYard')) { $('homePet').dataset.html = ''; renderPetBar('home'); }
  $('page-me').querySelectorAll('[data-act-pet]').forEach(b => b.onclick = () => setActivePet(b.dataset.actPet));
  $('page-me').querySelectorAll('[data-pet-preview]').forEach(b => b.onclick = () => previewPet(p.key, +b.dataset.petPreview));
}

/* ==================== 对战战绩 ==================== */
function renderHistory() {
  const u = currentUser, H = u.history;
  const w = H.filter(h => h.result === 'win').length, t = H.filter(h => h.result === 'tie').length, n = H.length;
  const RES = { win: ['胜', 'win'], tie: ['平', 'tie'], lose: ['负', 'lose'], quit: ['退', 'lose'] };
  const list = n ? H.map((h, i) => `<div class="hist-item" data-h="${i}"><span class="hr ${RES[h.result][1]}">${RES[h.result][0]}</span>
      <div class="hm"><b>${esc(h.opp)}</b> <span class="muted">${h.vs === 'human' ? '👥' : '🤖'} Lv.${h.oppLv} · ${h.scope === 'world' ? WORLD_BATTLE.name : '历史对战'} · ${LEVELS[h.lv].name}</span><br>
      <span class="muted">${timeAgo(h.t)} · 用时 ${fmtTime(h.sec)} · 完成 ${h.myPct}% · 道具 ${h.used.length}</span></div>
      <span class="hd ${h.delta >= 0 ? 'up' : 'down'}">${h.delta >= 0 ? '+' : ''}${h.delta}</span></div>`).join('')
    : '<div class="empty">还没有对战记录，去世界对战来一局吧</div>';
  $('page-me').innerHTML = `<div class="page-title"><button class="back-btn" id="histBack">‹ 返回</button><span>⚔️ 对战战绩</span><span></span></div>
    <div class="card stat-grid">
      <div><b>${u.rating}</b><span>段位分</span></div><div><b>${ratingTier(u.rating)}</b><span>段位</span></div>
      <div><b>${n ? Math.round(w / n * 100) : 0}%</b><span>近${n}场胜率</span></div><div><b>${w}/${t}/${n - w - t}</b><span>胜/平/负</span></div>
    </div>
    <div class="card"><h3>📜 最近 20 场<span class="muted">点击查看战报</span></h3>${list}</div>
    <div class="card"><h3>ℹ️ 段位分说明</h3><div class="help-list">· 初始 1000 分，按 ELO 规则计算：赢强敌加得多，输给弱者扣得多（每局最多 ±32）<br>
      · 段位：${RATING_TIERS.map(r => r[1] + ' ' + r[0] + '+').join('，')}<br>· 真人匹配同时参考等级和段位分</div></div>`;
  $('histBack').onclick = () => { meView = 'main'; renderMe(); };
  $('page-me').querySelectorAll('[data-h]').forEach(el => el.onclick = () => {
    const h = H[+el.dataset.h];
    showModal({ title: `${RES[h.result][0] === '胜' ? '🏆' : RES[h.result][0] === '平' ? '🤝' : '😅'} vs ${esc(h.opp)}`,
      html: `<div class="kv"><span>时间</span><b>${new Date(h.t).toLocaleString()}</b></div><div class="kv"><span>段位分</span><b>${h.delta >= 0 ? '+' : ''}${h.delta} → ${h.rating}</b></div>${battleReportHTML(h)}` });
  });
}

/* ==================== 帮助 ==================== */
function renderHelp() {
  const u = currentUser; if (!u) return;
  const info = getLevelInfo(u.totalScore);
  const winRate = u.gamesPlayed ? Math.round(u.wins / u.gamesPlayed * 100) : 0;
  const rows = LEVELS.map((L, i) => `<tr><td>${L.name}</td><td>${u.completedCount[i]}</td><td>${u.highScores[i] || '-'}</td><td>${u.bestTimes[i] ? fmtTime(u.bestTimes[i]) : '-'}</td></tr>`).join('');
  const tiers = TIERS.map((t, i) => `<tr><td>${t.icon} ${t.title}</td><td>Lv.${i * 10 + 1}-${i * 10 + 10}</td><td>${LEVEL_DATA[i * 10].cumulative.toLocaleString()}</td></tr>`).join('');
  $('page-me').innerHTML = `
    <div class="page-title"><button class="back-btn" id="helpBack">‹ 我的</button><span>❓ 帮助</span><span style="width:50px"></span></div>
    <div class="card"><h3>📊 个人统计<span class="muted">${esc(u.username)}${u.isGuest ? '（游客）' : ''}</span></h3>
      <div class="stat-grid" style="margin-bottom:10px">
        <div><b>${info.icon}${info.level}</b><span>等级</span></div><div><b>${u.gamesPlayed}</b><span>总局数</span></div>
        <div><b>${winRate}%</b><span>胜率</span></div><div><b>${fmtTime(u.totalTime)}</b><span>总用时</span></div>
      </div>
      <table><tr><th>难度</th><th>通关</th><th>最高分</th><th>最快</th></tr>${rows}</table></div>
    <div class="card"><h3>📖 游戏教程</h3><div class="help-list">
      <b>规则：</b>在 9×9 的棋盘中填入 1-9，使每一行、每一列、每个 3×3 宫内的数字都不重复。<br>
      <b>填数：</b>先点选格子，再点下方数字。填错的数字会变红并计 1 次错误。<br>
      <b>高亮：</b>点击棋盘上的某个数字（例如 9），棋盘上所有的 9 和含 9 的备注都会高亮；未选中格子时点数字键也能高亮。<br>
      <b>备注：</b>开启「备注」后点数字可在空格中标记候选数，再点一次取消。<br>
      <b>候选：</b>自动为所有空格计算并标记候选数。高难度题可能有多个合法解；填出任意一种完整解都能通关。<br>
      <b>提示：</b>选中格子后点「提示」直接填入正确数字，次数随难度减少（入门/容易 3 次，中等/困难 2 次，专家/大师 1 次，极限 0 次）。<br>
      <b>思路：</b>根据当前棋盘寻找冲突、裸单和隐性唯一数，并说明推理过程，不消耗提示次数。<br>
      <b>撤销/重做：</b>最多可撤销 20 步；撤销后做新的操作会清空重做记录。<br>
      <b>计分：</b>基础 1000 分，难度每升一档加 150 分，每满 60 秒扣 20 分，每次错误扣 100 分，最低 10 分。<br>
      <b>存档：</b>棋局会自动保存，下次进入可「继续上次游戏」。<br>
      <b>快捷键：</b><span class="kbd">1-9</span>填数 <span class="kbd">方向键</span>移动 <span class="kbd">Z</span>撤销 <span class="kbd">Y</span>重做 <span class="kbd">Del</span>擦除 <span class="kbd">N</span>备注 <span class="kbd">H</span>提示 <span class="kbd">C</span>候选 <span class="kbd">P</span>/<span class="kbd">Esc</span>暂停
    </div></div>
    <div class="card"><h3>⚔️ 对战说明</h3><div class="help-list">
      1. 在「世界对战」先选择 <b>🤖 AI 对手</b> 或 <b>👥 真人对手</b>，再点击「开启匹配」。<br>
      　· AI 对手随时可玩，主要用于测试对战流程。<br>
      　· 真人对手需要访问同一对战服务器：在一台电脑上双击「启动数独世界.bat」，其他设备打开启动窗口显示的网址。世界对战匹配连接到该服务器的所有玩家；跨网络对战需将服务部署到可共同访问的服务器。<br>
      2. 选择难度并确认，双方都确认后倒计时开始。<br>
      3. 双方各自拿到同难度、不同题目的数独，进度条实时显示双方完成度。<br>
      4. 先完成全部填写的一方获胜（真人对战 1 秒内先后完成算平局）；中途退出视为认输，对手断线或退出则你获胜。获胜可获得与个人巅峰相同规则的积分。<br>
      5. <b>道具房间</b>可以使用道具（无道具房间不能使用）。道具在「商城」购买后放入背包，对局中优先消耗背包；背包里没有时，点击道具会直接花铜板购买并使用：<br>
      　💨 小烟雾弹 10 铜板：遮住对方 3×3 范围内未完成的格子 10 秒<br>
      　<span class="ico-inline">${ICONS.smokeM}</span> 中型烟雾弹 15 铜板：遮住 5×5 范围 20 秒<br>
      　<span class="ico-inline">${ICONS.smokeL}</span> 大型烟雾弹 20 铜板：遮住 7×7 范围 30 秒<br>
      　🌀 斗转星移 20 铜板：随机清除对方 3-6 个已填对的数字<br>
      　👁️ 开天眼 25 铜板：偷看对方棋盘 3 秒，期间自己的棋盘被遮住<br>
      　❄️ 冰冻 25 铜板：对方数字键盘冻结 5 秒<br>
      　🛡️ 防护罩 20 铜板（自用）：60 秒内抵挡对方下一个道具<br>
      　✨ 净化 10 铜板（自用）：驱散自己身上的全部烟雾<br>
      　🎯 妙手 15 铜板（自用）：自动填对一个空格<br>
      　同一种道具使用后有 ${PROP_CD} 秒冷却。对局中点 😊 可以给对手发快捷表情。<br>
      　房间可设置每局道具上限（不限 / 3 / 5 / 10 个），用道具仍需背包库存或足够铜板。匹配时按等级优先找 ±3 级以内的对手，AI 对手实力随等级提高。<br>
      　对手同样会对你使用道具。<br>
      6. <b>铜板</b>：新账号赠送 ${START_COINS}；个人巅峰通关得 ${PEAK_COIN_REWARD.join('/')}（按难度）；对战获胜得 20 + 难度×5，平局 10，失败 5。
    </div></div>
    <div class="card"><h3>🐾 宠物</h3><div class="help-list">
      · 在商城用铜板领养宠物：${Object.values(PETS).map(P => P.name + ' ' + moneyText(P.price)).join('，')}<br>
      · 可以拥有多只宠物，但每次只能带一只出战，在「我的 → 我的宠物」切换<br>
      · 每只宠物有 5 种成长形态，Lv.1 / 3 / 5 / 7 / 9 时进化，例如小狗：${PET_FORMS.dog.map(f => f.n).join(' → ')}<br>
      · 每只宠物每天最多喂食 ${FEED_PER_DAY} 次；不同宠物的叫声、吃东西、被抚摸的声音都不一样<br>
      · 喂食物、对战、通关个人巅峰都能让宠物涨经验，最高 Lv.${PET_MAX}；越贵的宠物寻宝概率越高、涨经验越快<br>
      ${PET_SKILLS.map(k => `· Lv.${k.lv}「${k.name}」：${k.desc}`).join('<br>')}
    </div></div>
    <div class="card"><h3>📢 跑马灯</h3><div class="help-list">· 页面顶部滚动显示升级、对战胜负、领养宠物等消息<br>· 连接到对战服务器后，还会显示其他在线玩家的消息</div></div>
    <div class="card"><h3>🏅 等级段位</h3><table><tr><th>段位</th><th>等级</th><th>起始积分</th></tr>${tiers}</table></div>
    <div class="card"><h3>👤 账号说明</h3><div class="help-list">
      · 注册用户可使用全部功能并进入全服排行榜。<br>
      · 游客可以使用「个人巅峰」和本帮助页，可以浏览商城但不能购买；世界对战和全服排行榜需要注册。<br>
      · 账号、进度、道具、宠物、战绩与个人巅峰存档保存在 SQLite 数据库中，登录账号后可在不同设备间同步。<br>
      · 登录凭据由服务器安全校验；音乐、音效和对战连接地址等偏好保存在当前设备。
    </div></div>
    <p class="muted" style="text-align:center;margin-top:10px">点击「我的」页面的头像可以更换头像或切换账号</p>`;
  $('helpBack').onclick = () => { meView = 'main'; renderMe(); };
}


/* ==================== 世界对战：AI 对手 或 真人对手 ==================== */
const OPP_NAMES = ['星河漫步', '数字猎手', '九宫行者', '逻辑大师', '闪电解题', '安静的猫', '北极星', '夜行者', '橘子汽水', '山海', '小鱼干', '格子先生', 'Leo', 'Mika', 'Aki'];
const WORLD_BATTLE = { title: '🌐 世界对战', name: '世界对战', aiMatch: '正在全球匹配对手', humanMatch: '正在全球寻找真人对手', desc: '与连接到同一对战服务器的所有玩家比拼' };
const KEY_VSTYPE = 'sudoku_world_vstype', KEY_SERVER = 'sudoku_world_server';
function newLanState(vsType = localStorage.getItem(KEY_VSTYPE) === 'human' ? 'human' : 'ai') {
  return {
    scope: 'world', vsType,
    isMatching: false, isMatched: false, isPlaying: false, isFinished: false,
    levelIdx: 2, levelConfirmed: false, opponentConfirmed: false, countdown: 0,
    board: null, solution: null, initial: null, notes: null, selected: null,
    errors: 0, seconds: 0, isNoteMode: false, history: [], future: [], timer: null,
    opponentName: '', opponentLevel: 1, opponentProgress: 0, myProgress: 0,
    opponentFinished: false, myFinished: false, opponentTime: 0,
    oppFilled: 0, oppTarget: 0, holes: 0, multi: false, isPaused: false, _timeouts: [],
    propRoom: true, aiCoins: 0, aiLastProp: 0, smokes: [], smokeSet: null, swapFx: null,
    oppSmokeUntil: 0, oppSmokePower: 0, propsUsed: 0,
    oppSolved: 0, lastSent: -1, endReason: '', oppLeft: false,
    propLimit: DEFAULT_PROP_LIMIT, aiPropsUsed: 0, lastSpend: null, matchStartedAt: 0,
    peekUntil: 0, peekTimer: null, aiPuzzle: null, aiOrder: null,
    cd: {}, shieldUntil: 0, frozenUntil: 0, oppFrozenUntil: 0, aiShieldUntil: 0, usedList: [], hitList: [],
    opponentRating: 1000, lastEmote: 0, opponentAvatar: '',
    petHint: 0, petBlock: 0, petDrops: [], petFound: [], petSayText: ''
  };
}
// 对战道具：烟雾弹遮住对方未完成的格子（范围随型号变大），斗转星移随机清除对方已填对的数字，开天眼偷看对方棋盘 3 秒
// 图标使用内联 SVG，避免部分系统缺少 🌫️/☁️ 等 emoji 字形导致显示为空白
const CLOUD = (fill, stroke) => `<path d="M9 24h15a5 5 0 0 0 .6-9.96A7 7 0 0 0 11.2 12.5 5.75 5.75 0 0 0 9 24z" fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round"/>`;
const ICONS = {
  smokeS: `<svg viewBox="0 0 32 32"><g transform="translate(5 6) scale(.7)">${CLOUD('#e2e8f0', '#64748b')}</g><circle cx="25" cy="25" r="5" fill="#64748b"/><text x="25" y="28" font-size="8" font-weight="700" fill="#fff" text-anchor="middle">S</text></svg>`,
  smokeM: `<svg viewBox="0 0 32 32"><g transform="translate(-3 -6) scale(.85)">${CLOUD('#cbd5e1', '#64748b')}</g><g transform="translate(4 2) scale(.8)">${CLOUD('#94a3b8', '#475569')}</g><circle cx="26" cy="26" r="5" fill="#475569"/><text x="26" y="29" font-size="8" font-weight="700" fill="#fff" text-anchor="middle">M</text></svg>`,
  smokeL: `<svg viewBox="0 0 32 32"><g transform="translate(-6 -8) scale(1.05)">${CLOUD('#94a3b8', '#334155')}</g><g transform="translate(-2 1) scale(.95)">${CLOUD('#64748b', '#1e293b')}</g><circle cx="26" cy="26" r="5" fill="#1e293b"/><text x="26" y="29" font-size="8" font-weight="700" fill="#fff" text-anchor="middle">L</text></svg>`,
  swap: `<svg viewBox="0 0 32 32" fill="none" stroke="#7c3aed" stroke-width="2.6" stroke-linecap="round"><path d="M16 5a11 11 0 0 1 10.6 8"/><path d="M27 6.5l-.4 6.5-6.2-2"/><path d="M16 27A11 11 0 0 1 5.4 19"/><path d="M5 25.5l.4-6.5 6.2 2"/><circle cx="16" cy="16" r="3.4" fill="#c4b5fd" stroke="#7c3aed" stroke-width="2"/></svg>`,
  peek: `<svg viewBox="0 0 32 32"><path d="M2.5 16C6 9.5 10.8 6.5 16 6.5S26 9.5 29.5 16C26 22.5 21.2 25.5 16 25.5S6 22.5 2.5 16z" fill="#fef3c7" stroke="#d97706" stroke-width="2" stroke-linejoin="round"/><circle cx="16" cy="16" r="6" fill="#f59e0b"/><circle cx="16" cy="16" r="2.8" fill="#1e293b"/><circle cx="17.6" cy="14.4" r="1.1" fill="#fff"/><path d="M16 1.5v2.5M7 3.8l1.3 2.1M25 3.8l-1.3 2.1" stroke="#f59e0b" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  shield: `<svg viewBox="0 0 32 32"><path d="M16 3l11 4v8c0 7-4.8 12-11 14C9.8 27 5 22 5 15V7z" fill="#bfdbfe" stroke="#2563eb" stroke-width="2" stroke-linejoin="round"/><path d="M16 7.5l7 2.6V15c0 4.6-3 8-7 9.5z" fill="#3b82f6"/><path d="M11 16l3.5 3.5L21 13" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  freeze: `<svg viewBox="0 0 32 32" fill="none" stroke="#0284c7" stroke-width="2.2" stroke-linecap="round"><circle cx="16" cy="16" r="13" fill="#e0f2fe" stroke="#7dd3fc" stroke-width="1.5"/><path d="M16 5v22M6.5 10.5l19 11M6.5 21.5l19-11"/><path d="M13 7l3 2.5L19 7M13 25l3-2.5 3 2.5M7.5 14l3.6-1-1-3.6M24.5 18l-3.6 1 1 3.6M7.5 18l3.6 1-1 3.6M24.5 14l-3.6-1 1-3.6" stroke-width="1.6"/></svg>`,
  cleanse: `<svg viewBox="0 0 32 32"><path d="M14 3l2.4 6.6L23 12l-6.6 2.4L14 21l-2.4-6.6L5 12l6.6-2.4z" fill="#fde047" stroke="#ca8a04" stroke-width="1.5" stroke-linejoin="round"/><path d="M24 17l1.3 3.2 3.2 1.3-3.2 1.3L24 26l-1.3-3.2-3.2-1.3 3.2-1.3z" fill="#a5f3fc" stroke="#0891b2" stroke-width="1.2" stroke-linejoin="round"/><circle cx="7" cy="25" r="2" fill="#f0abfc"/></svg>`,
  hint: `<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="13" fill="#fee2e2" stroke="#dc2626" stroke-width="2"/><circle cx="16" cy="16" r="8.5" fill="#fff" stroke="#dc2626" stroke-width="2"/><circle cx="16" cy="16" r="4" fill="#dc2626"/><path d="M27 5l-9 9" stroke="#334155" stroke-width="2.2" stroke-linecap="round"/><path d="M27 5l-.5 4-3.5.5M27 5l-4 .5" stroke="#334155" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>`
};
const PROPS = {
  smokeS: { name: '小烟雾弹', short: '小烟雾', emoji: '💨', cost: 10, dur: 10, radius: 1 },
  smokeM: { name: '中型烟雾弹', short: '中烟雾', emoji: '🌫️', cost: 15, dur: 20, radius: 2 },
  smokeL: { name: '大型烟雾弹', short: '大烟雾', emoji: '☁️', cost: 20, dur: 30, radius: 3 },
  swap: { name: '斗转星移', short: '斗转星移', emoji: '🌀', cost: 20 },
  peek: { name: '开天眼', short: '开天眼', emoji: '👁️', cost: 25, peek: 3 },
  freeze: { name: '冰冻', short: '冰冻', emoji: '❄️', cost: 25, freeze: 5 },
  shield: { name: '防护罩', short: '防护罩', emoji: '🛡️', cost: 20, dur: 0, self: true },
  cleanse: { name: '净化', short: '净化', emoji: '✨', cost: 10, self: true },
  hint: { name: '妙手', short: '妙手', emoji: '🎯', cost: 15, self: true }
};
PROPS.shield.dur = 60;   // 防护罩持续时间（不是烟雾，lanIncoming 里按 self 区分）
const PROP_CD = 8;       // 同一种道具使用后 8 秒冷却
Object.keys(PROPS).forEach(k => PROPS[k].icon = ICONS[k]);
const PEEK_SECONDS = 3;
const EMOTES = ['👍', '😂', '😱', '😭', '🔥', '😎', '🤝', '💪'];
const PROP_LIMITS = [0, 3, 5, 10];                 // 每局每人道具上限，0 = 不限（与 server.js 一致）
const DEFAULT_PROP_LIMIT = 5;
// 等级匹配范围：与 server.js 相同，初始 ±3 级，每等 10 秒放宽一档
const MATCH_RANGES = [3, 6, 10, 50], MATCH_STEP_MS = 10000;
const AI_START_COINS = 60;
let lanState = newLanState();
const isHuman = () => lanState.vsType === 'human';
const battleBusy = () => lanState.isMatching || lanState.isMatched || lanState.isPlaying || lanState.countdown > 0;
function lanClearTimers() {
  lanState._timeouts.forEach(clearTimeout); lanState._timeouts = [];
  if (lanState.timer) { clearInterval(lanState.timer); lanState.timer = null; }
  if (lanState.peekTimer) { clearInterval(lanState.peekTimer); lanState.peekTimer = null; }
  const pk = $('lanPeek'); if (pk) pk.classList.add('hidden');
}
const myLevel = () => getLevelInfo(currentUser.totalScore).level;
// 当前允许的匹配等级差（等待越久范围越大）
const matchRange = () => MATCH_RANGES[Math.min(MATCH_RANGES.length - 1, Math.floor((Date.now() - lanState.matchStartedAt) / MATCH_STEP_MS))];
const propLimitText = n => n ? n + ' 个' : '不限';
// 本局还能使用的道具数（Infinity = 不限）
const propsLeft = (used = lanState.propsUsed) => lanState.propLimit ? Math.max(0, lanState.propLimit - used) : Infinity;
function lanLater(fn, ms) { lanState._timeouts.push(setTimeout(fn, ms)); }

/* ---------- 网络客户端（连接 server.js 的 WebSocket） ---------- */
const NET = {
  ws: null, status: 'idle', err: '', stats: null,
  servedByServer: () => /^https?:$/.test(location.protocol),
  url() {
    if (this.servedByServer()) return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
    const a = (localStorage.getItem(KEY_SERVER) || '').trim();
    if (!a) return null;
    return /^wss?:\/\//.test(a) ? a : 'ws://' + a.replace(/^https?:\/\//, '').replace(/\/+$/, '') + '/ws';
  },
  connect() {
    return new Promise((resolve, reject) => {
      if (this.ws && this.status === 'open') return resolve();
      if (this.ws && this.status === 'connecting') { this._waiters.push([resolve, reject]); return; }
      const u = this.url();
      if (!u) { this.status = 'error'; this.err = '请先填写对战服务器地址'; lanRender(); return reject(new Error(this.err)); }
      let ws;
      try { ws = new WebSocket(u, ['sudoku-world', 'auth.' + localStorage.getItem('sudoku_world_session')]); } catch (e) { this.status = 'error'; this.err = '服务器地址无效'; lanRender(); return reject(e); }
      this.ws = ws; this.status = 'connecting'; this._waiters = [[resolve, reject]]; lanRender();
      const to = setTimeout(() => { if (ws.readyState !== 1) ws.close(); }, 6000);
      ws.onopen = () => { clearTimeout(to); this.status = 'open'; this.err = ''; netHello(); this._waiters.forEach(w => w[0]()); this._waiters = []; lanRender(); };
      ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (_) { return; } if (m && typeof m.t === 'string') battleOnNet(m); };
      ws.onclose = () => {
        clearTimeout(to);
        if (this.ws !== ws) return;
        const was = this.status; this.ws = null; this.status = 'error';
        this.err = was === 'open' ? '与对战服务器的连接已断开' : '无法连接到对战服务器';
        this._waiters.forEach(w => w[1](new Error(this.err))); this._waiters = [];
        battleOnDisconnect(); lanRender();
      };
    });
  },
  _waiters: [],
  send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); },
  reset() { if (this.ws) { const w = this.ws; this.ws = null; w.close(); } this.status = 'idle'; this.err = ''; this.stats = null; }
};
function netLineHTML() {
  const st = NET.stats;
  let h = '';
  if (!NET.servedByServer()) {
    h += `<div class="srv-input"><input id="srvAddr" placeholder="服务器地址，如 192.168.1.5:8080" value="${esc(localStorage.getItem(KEY_SERVER) || '')}"><button class="btn sm secondary" id="srvSave">连接</button></div>`;
  }
  const dot = NET.status === 'open' ? 'on' : (NET.status === 'error' ? 'err' : '');
  const text = NET.status === 'open'
    ? `已连接服务器 · 在线 ${st ? st.online : '-'} 人 · 正在匹配 ${st ? st.waitingWorld : '-'} 人`
    : NET.status === 'connecting' ? '正在连接服务器…'
      : NET.status === 'error' ? esc(NET.err) + (NET.servedByServer() ? '' : '（请确认已运行 node server.js）')
        : '开启匹配时会自动连接对战服务器';
  return h + `<div class="net-line"><span class="net-dot ${dot}"></span>${text}</div>`;
}
function battleOnDisconnect() {
  const s = lanState;
  if (!isHuman() || s.isFinished) return;
  if (battleBusy()) lanAbort(NET.err);
}
function lanAbort(msg) {
  const { scope, vsType } = lanState;
  lanClearTimers(); lanState = newLanState(vsType);
  $('lanGame').classList.add('hidden'); $('lanLobby').classList.remove('hidden');
  if (curTab === scope) renderLanLobby();
  showModal({ title: '⚠️ 对局中断', html: esc(msg) + '，本局不计成绩。' });
}
// 切换账号等情况：彻底结束当前对战
function battleHardReset() {
  if (isHuman() && (battleBusy() || lanState.isFinished)) NET.send({ t: 'leave' });
  const { vsType } = lanState;
  lanClearTimers(); lanState = newLanState(vsType);
}

/* ---------- 世界对战页面 ---------- */
function battleEnterTab() {
  const s = lanState;
  if (s.isPlaying) renderLanGame(); else renderLanLobby();
  if (isHuman() && NET.status === 'idle' && NET.url()) NET.connect().catch(() => { });
}

/* ---------- 大厅 ---------- */
function lanStatus() {
  const s = lanState;
  if (s.isPlaying) return ['对局中', 'play'];
  if (s.countdown) return ['即将开始', 'play'];
  if (s.isMatching) return ['<span class="dots">匹配中</span>', 'wait'];
  if (s.isMatched && s.levelConfirmed && !s.opponentConfirmed) return ['<span class="dots">等待对方确认</span>', 'wait'];
  if (s.isMatched) return ['已匹配', 'ok'];
  return ['未连接', ''];
}
function renderLanLobby() {
  const s = lanState, u = currentUser; if (!u) return;
  const S = WORLD_BATTLE;
  $('lanGame').classList.add('hidden'); $('lanLobby').classList.remove('hidden');
  const [st, cls] = lanStatus(), me = getLevelInfo(u.totalScore);
  const oppTag = isHuman() ? '👥 真人' : '🤖 AI';
  const opp = s.isMatched
    ? `<div class="vs-player p2">${avatarHTML('avatar', s.opponentAvatar ? { seed: s.opponentAvatar } : null, s.opponentName)}<span class="nm">${esc(s.opponentName)}</span><span class="muted">${oppTag} · Lv.${s.opponentLevel} · ${s.opponentRating}分</span></div>`
    : `<div class="vs-player unknown"><div class="avatar">?</div><span class="nm">${s.isMatching ? '寻找对手…' : '等待匹配'}</span><span class="muted">${oppTag}</span></div>`;
  let body = '';
  if (s.countdown) body = `<div class="countdown" key="${s.countdown}">${s.countdown}</div><p class="muted">${s.propRoom ? '🎁 道具房间 · 上限' + propLimitText(s.propLimit) : '🚫 无道具房间'} · 难度「${LEVELS[s.levelIdx].name}」</p>`;
  else if (s.isMatching) {
    const r = matchRange(), lv = myLevel();
    body = `<p class="muted" style="margin-bottom:10px">${isHuman() ? S.humanMatch : S.aiMatch}</p>
    <div class="range-line" id="lanRange">🎯 匹配等级 Lv.${Math.max(1, lv - r)} - Lv.${Math.min(50, lv + r)}${r >= 50 ? '（已放宽到全部等级）' : ''} · 段位分 ${u.rating}（${ratingTier(u.rating)}）</div>${isHuman() ? netLineHTML() + '<p class="muted" style="margin-bottom:10px">暂时没有真人？可以取消后改选 AI 对手测试</p>' : ''}
    <button class="btn ghost block" id="lanCancel">取消匹配</button>`;
  }
  else if (s.isMatched) {
    const dis = s.levelConfirmed ? 'disabled' : '';
    const minCost = Math.min(...Object.values(PROPS).map(P => P.cost)), bag = Object.values(u.items).reduce((a, b) => a + b, 0);
    body = `<div style="text-align:left;font-weight:600;font-size:14px;margin-bottom:8px">房间类型 <span class="muted">余额 ${money(u.coins)}${isHuman() ? ' · 双方都可以修改，修改后需重新确认' : ''}</span></div>
      <div class="chips two"><button class="chip room ${s.propRoom ? 'on' : ''}" data-room="1" ${dis}>🎁 道具房间</button><button class="chip room ${s.propRoom ? '' : 'on'}" data-room="0" ${dis}>🚫 无道具房间</button></div>
      ${s.propRoom ? `<div style="text-align:left;font-weight:600;font-size:14px;margin-bottom:8px">每局道具上限 <span class="muted">每人最多使用几个，使用时仍需背包道具或铜板</span></div>
      <div class="chips">${PROP_LIMITS.map(n => `<button class="chip plim ${n === s.propLimit ? 'on' : ''}" data-plim="${n}" ${dis}>${propLimitText(n)}</button>`).join('')}</div>
      ${!bag && u.coins < minCost ? `<p class="muted" style="color:var(--danger);margin:-4px 0 8px">背包没有道具，铜板也不足 ${minCost}，本局将无法使用道具</p>` : ''}` : ''}
      <div style="text-align:left;font-weight:600;font-size:14px;margin-bottom:8px">选择对战难度</div><div class="chips">` +
      LEVELS.map((L, i) => `<button class="chip lv ${i === s.levelIdx ? 'on' : ''}" data-lv="${i}" ${dis}>${L.name}</button>`).join('') +
      `</div><div class="confirm-line"><span>我：${s.levelConfirmed ? '<span class="y">✓ 已确认</span>' : '未确认'}</span>
       <span>对手：${s.opponentConfirmed ? '<span class="y">✓ 已确认</span>' : (s.levelConfirmed || isHuman() ? '<span class="dots">确认中</span>' : '等待你选择')}</span></div>
       ${s.levelConfirmed ? '' : `<button class="btn block" id="lanConfirm">确认「${s.propRoom ? '道具·上限' + propLimitText(s.propLimit) : '无道具'} · ${LEVELS[s.levelIdx].name}」</button>`}
       <button class="link" id="lanLeave">离开房间</button>`;
  } else {
    body = `<div class="vs-type">
        <button data-vs="ai" class="${isHuman() ? '' : 'on'}">🤖 AI 对手<span class="muted">随时可玩，适合测试</span></button>
        <button data-vs="human" class="${isHuman() ? 'on' : ''}">👥 真人对手<span class="muted">需要运行对战服务器</span></button></div>
      ${isHuman() ? netLineHTML() : ''}
      <p class="muted" style="margin-bottom:12px">${S.desc}</p><button class="btn block" id="lanMatch">开启匹配</button>`;
  }
  $('lanLobby').innerHTML = `<div class="page-title">${S.title}</div>
    <div class="card vs-card"><span class="status-pill ${cls}">${st}</span>
      <div class="vs-row"><div class="vs-player p1">${avatarHTML('avatar', u.avatar, u.username)}<span class="nm">${esc(u.username)}</span><span class="muted">Lv.${me.level} · ${u.rating}分</span></div>
      <div class="vs-mid">VS</div>${opp}</div>${body}</div>
    <div class="card"><h3>📋 规则</h3><div class="help-list">· 双方使用相同难度、不同题目<br>· 进度 = 已填正确数字 / 81<br>· 先完成全部填写者获胜，${isHuman() ? '1 秒内先后完成' : '同时完成'}为平局<br>· 按等级匹配：先找 ±3 级以内的对手，等待越久范围越大<br>· 道具房间可使用烟雾弹、斗转星移、开天眼，可设置每局使用上限，对手也会对你使用<br>· 中途退出视为认输${isHuman() ? '；对手断线或退出则你获胜' : ''}</div></div>`;
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  on('lanMatch', lanStartMatch); on('lanCancel', lanCancelMatch); on('lanConfirm', lanConfirm); on('lanLeave', lanLeaveRoom);
  on('srvSave', () => {
    localStorage.setItem(KEY_SERVER, $('srvAddr').value.trim());
    NET.reset(); NET.connect().catch(() => { });
  });
  $('lanLobby').querySelectorAll('[data-vs]').forEach(b => b.onclick = () => {
    s.vsType = b.dataset.vs; localStorage.setItem(KEY_VSTYPE, s.vsType);
    lanRender();
    if (isHuman() && NET.status !== 'open' && NET.url()) NET.connect().catch(() => { });
  });
  $('lanLobby').querySelectorAll('.chip.lv').forEach(b => b.onclick = () => lanSelectLevel(+b.dataset.lv));
  $('lanLobby').querySelectorAll('.chip.room').forEach(b => b.onclick = () => lanSelectRoom(b.dataset.room === '1'));
  $('lanLobby').querySelectorAll('.chip.plim').forEach(b => b.onclick = () => lanSelectLimit(+b.dataset.plim));
}
function lanReset() { const { vsType } = lanState; lanClearTimers(); lanState = newLanState(vsType); renderLanLobby(); }
function lanRender() {
  const s = lanState;
  if (curTab !== s.scope || s.isPlaying || (s.isFinished && s.board)) return;
  if ($('lanLobby').parentNode === $('page-' + s.scope)) renderLanLobby();
}
async function lanStartMatch() {
  const s = lanState;
  if (!isHuman()) {
    s.isMatching = true; s.matchStartedAt = Date.now(); lanRender();
    lanLater(lanMatchSuccess, rand(2000, 4000));            // 模拟匹配 2-4 秒
    return;
  }
  try { await NET.connect(); } catch (e) { showToast(NET.err || '无法连接到对战服务器'); return; }
  if (lanState !== s || s.isMatching || s.isMatched) return;
  s.isMatching = true; s.matchStartedAt = Date.now(); lanRender();
  NET.send({ t: 'queue', scope: s.scope, name: currentUser.username, level: myLevel(), rating: Math.round(currentUser.rating), avatar: currentUser.avatar && currentUser.avatar.seed ? currentUser.avatar.seed : '' });
  // 匹配范围随等待时间放宽：每秒刷新一次显示
  const tick = () => { if (lanState !== s || !s.isMatching) return; const el = $('lanRange'); if (el) lanRender(); lanLater(tick, 1000); };
  lanLater(tick, 1000);
}
function lanCancelMatch() { if (isHuman()) NET.send({ t: 'cancel' }); lanReset(); }
function lanLeaveRoom() { if (isHuman()) NET.send({ t: 'leave' }); lanReset(); }
function lanMatchSuccess() {
  if (!lanState.isMatching) return;
  // AI 对手同样按等级匹配：等级在我 ±2 级以内（越接近概率越大），AI 实力随等级变化
  const myLv = myLevel(), d = [0, 0, 0, 1, -1, 1, -1, 2, -2][Math.floor(Math.random() * 9)];
  Object.assign(lanState, { isMatching: false, isMatched: true, opponentName: pick(OPP_NAMES),
    opponentLevel: Math.max(1, Math.min(50, myLv + d)), opponentRating: Math.max(0, currentUser.rating + Math.round(rand(-60, 60))), opponentAvatar: randSeed() });
  lanRender(); showToast(`匹配成功！对手：${lanState.opponentName}（Lv.${lanState.opponentLevel}）`);
}
function lanSendSetting() { const s = lanState; if (isHuman()) NET.send({ t: 'setting', levelIdx: s.levelIdx, propRoom: s.propRoom, propLimit: s.propLimit }); lanRender(); }
function lanSelectLevel(i) { const s = lanState; if (s.levelConfirmed) return; s.levelIdx = i; lanSendSetting(); }
function lanSelectRoom(on) { const s = lanState; if (s.levelConfirmed) return; s.propRoom = on; lanSendSetting(); }
function lanSelectLimit(n) { const s = lanState; if (s.levelConfirmed || !PROP_LIMITS.includes(n)) return; s.propLimit = n; lanSendSetting(); }
function lanConfirm() {
  const s = lanState;
  s.levelConfirmed = true; lanRender();
  if (isHuman()) return NET.send({ t: 'confirm' });     // 双方都确认后由服务器下发 start
  lanLater(() => {
    lanState.opponentConfirmed = true; lanRender();
    lanLater(() => lanCountdown(3), 500);
  }, rand(1000, 2500));
}
function lanCountdown(n) {
  lanState.countdown = n; lanRender();
  if (n > 1) lanLater(() => lanCountdown(n - 1), 900);
  else lanLater(() => { lanState.countdown = 0; startLanGame(); }, 900);
}

/* ---------- 对局 ---------- */
// 宠物技能：提示 / 守护只在道具房间生效；寻宝在对局中随机时刻触发
function lanPetSetup(holes) {
  const p = activePet(), prop = lanState.propRoom, n = petDropCount(p);
  const drops = Array.from({ length: n }, () => Math.round(rand(15, Math.max(30, holes * 3)))).sort((a, b) => a - b);
  return { petHint: prop && petHas(p, 5) ? 1 : 0, petBlock: prop && petHas(p, 8) ? 1 : 0, petDrops: drops, petFound: [], petSayText: '' };
}
function startLanGame() {
  withLoading(() => {
    const s = lanState, L = LEVELS[s.levelIdx], g = generateSudoku(L.holes);
    if (!s.isMatched) return;                        // 倒计时期间已离开
    Object.assign(s, {
      isPlaying: true, isFinished: false, board: copy2D(g.puzzle), solution: g.solution, initial: copy2D(g.puzzle),
      notes: makeEmptyNotes(), selected: null, errors: 0, seconds: 0, isNoteMode: false, history: [], future: [],
      holes: L.holes, multi: !g.unique, oppFilled: 0, opponentFinished: false, myFinished: false, opponentTime: 0,
      // AI 对手预计总用时：每个空格 (5 + 难度×1.5) 秒 × 等级系数（Lv.1 ≈1.4 倍慢，Lv.50 ≈0.7 倍快）× 随机系数
      oppTarget: L.holes * (5 + s.levelIdx * 1.5) * aiLevelFactor(s.opponentLevel) * rand(0.85, 1.15),
      aiCoins: s.propRoom ? AI_START_COINS + s.opponentLevel * 2 : 0, aiLastProp: 0, smokes: [], smokeSet: null, oppSmokeUntil: 0, propsUsed: 0,
      aiPropsUsed: 0, lastSpend: null, peekUntil: 0, aiPuzzle: null, aiOrder: null,
      cd: {}, shieldUntil: 0, frozenUntil: 0, oppFrozenUntil: 0, aiShieldUntil: 0, usedList: [], hitList: [],
      ...lanPetSetup(L.holes),
      oppSolved: 81 - L.holes, lastSent: -1, isPaused: false
    });
    if (curTab !== s.scope) switchTab(s.scope);
    if (!g.unique) showToast('高难度题可能有多个合法解；填出任意一种完整解即可获胜。');
    $('lanLobby').classList.add('hidden'); $('lanGame').classList.remove('hidden');
    $('lanGame').classList.toggle('props-on', s.propRoom);
    $('lanLevelName').textContent = `${isHuman() ? '👥' : '🤖'} ${s.propRoom ? '道具战' : '对战'} · ${L.name}`;
    $('lanMyName').textContent = currentUser.username;
    $('lanOppName').textContent = s.opponentName;
    renderLanGame();
    s.timer = setInterval(() => {
      if (!lanState.isPlaying) return;
      lanState.seconds++;
      if (!isHuman()) simulateOpponent();
      lanTickProps(); renderLanHeader();
    }, 1000);
  });
}
const aiLevelFactor = lv => 1.4 - (Math.max(1, Math.min(50, lv)) - 1) / 49 * 0.7;
function simulateOpponent() {
  const s = lanState; if (s.opponentFinished || s.isFinished) return;
  // 被烟雾弹干扰时，对手速度按烟雾型号降低
  const slow = s.seconds < s.oppFrozenUntil ? 0 : s.seconds < s.oppSmokeUntil ? [1, 0.45, 0.3, 0.15][s.oppSmokePower] : 1;
  s.oppFilled = Math.min(s.holes, s.oppFilled + (s.holes / s.oppTarget) * rand(0.2, 1.8) * slow);
  if (s.oppFilled >= s.holes) {
    s.opponentFinished = true; s.opponentTime = s.seconds;
    if (!s.myFinished) lanFinish('lose');
  }
}
function renderLanHeader() {
  const s = lanState; if (!s.board) return;
  const solved = countSolved(s.board, s.solution);
  s.myProgress = solved / 81;
  s.opponentProgress = isHuman() ? s.oppSolved / 81 : (81 - s.holes + s.oppFilled) / 81;
  // 真人对战：进度变化时同步给对手
  if (isHuman() && s.isPlaying && !s.myFinished && solved !== s.lastSent) { s.lastSent = solved; NET.send({ t: 'progress', solved }); }
  $('lanTime').textContent = fmtTime(s.seconds);
  $('lanErr').textContent = s.errors;
  $('lanMyBar').style.width = (s.myProgress * 100).toFixed(1) + '%';
  $('lanOppBar').style.width = (s.opponentProgress * 100).toFixed(1) + '%';
  $('lanMyPct').textContent = Math.floor(s.myProgress * 100) + '%';
  $('lanOppPct').textContent = Math.floor(s.opponentProgress * 100) + '%';
  const oppLeft = s.oppSmokeUntil - s.seconds, myLeft = s.smokes.length ? Math.max(...s.smokes.map(m => m.until)) - s.seconds : 0;
  $('lanOppFx').textContent = oppLeft > 0 ? '💨' + oppLeft + 's' : '';
  $('lanOppRow').classList.toggle('smoky', oppLeft > 0);
  $('lanMyFx').textContent = myLeft > 0 ? '💨' + myLeft + 's' : '';
  const frz = s.frozenUntil - s.seconds, oppFrz = s.oppFrozenUntil - s.seconds, sh = s.shieldUntil - s.seconds;
  $('lanEffect').textContent = s.myFinished && !s.isFinished ? '✅ 你已全部完成，等待服务器判定胜负…'
    : [frz > 0 ? `❄️ 键盘冰冻 ${frz}s` : '', myLeft > 0 ? `💨 你被烟雾干扰 ${myLeft}s` : '', sh > 0 ? `🛡️ 防护罩 ${sh}s` : '',
       oppLeft > 0 ? `🎯 对手被烟雾干扰 ${oppLeft}s` : '', oppFrz > 0 ? `❄️ 对手冰冻 ${oppFrz}s` : ''].filter(Boolean).join(' · ');
  if (frz <= 0) $('lanNumpad').classList.remove('frozen');
  $('lanRoomInfo').innerHTML = s.propRoom ? `道具 ${s.propsUsed}/${s.propLimit || '∞'} · ${money(currentUser.coins)}` : '无道具房间 · 先完成者胜';
  renderProps();
}
function renderLanGame() {
  const s = lanState; if (!s.board) return;
  renderBoard(s, $('lanBoard')); updateNumpad(s, 'lanNumpad'); updateTools(s, 'lanTools'); renderLanHeader();
  renderPetBar('lan');
}

/* ---------- 道具 ---------- */
function renderProps() {
  const s = lanState, el = $('lanProps');
  if (!s.propRoom) { el.innerHTML = ''; el.dataset.html = ''; el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  const u = currentUser, left = propsLeft();
  const can = s.isPlaying && !s.isFinished && !s.myFinished && left > 0 && s.peekUntil <= 0;
  const html = Object.entries(PROPS).map(([k, P]) => {
    const own = u.items[k], cd = (s.cd[k] || 0) - s.seconds;
    const secs = P.self ? (k === 'shield' ? P.dur : 0) : (P.dur || P.peek || P.freeze || 0);
    return `<button class="prop${left > 0 ? '' : ' limit'}${P.self ? ' self' : ''}" data-prop="${k}" ${can && cd <= 0 && (own > 0 || u.coins >= P.cost) ? '' : 'disabled'} title="${P.name}：${PROP_DESC[k]}">
      <span class="pi">${P.icon}</span>${P.short}<span class="pc">${left > 0 ? (own > 0 ? `<span class="own-n">背包 ×${own}</span>` : `🪙${P.cost}${secs ? ' · ' + secs + 's' : ''}`) : '已达上限'}</span>${cd > 0 && left > 0 ? `<span class="cdm">${cd}</span>` : ''}</button>`;
  }).join('');
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}
function lanUseProp(key) {
  const s = lanState, P = PROPS[key], u = currentUser;
  if (!s.isPlaying || s.isFinished || s.myFinished || !s.propRoom || !P || s.peekUntil > 0) return;
  if (propsLeft() <= 0) return showToast(`本局道具已用完（上限 ${s.propLimit} 个）`);
  const cd = (s.cd[key] || 0) - s.seconds;
  if (cd > 0) return showToast(`${P.name}冷却中，还需 ${cd} 秒`);
  // 自用道具先检查是否有意义，避免白白消耗
  if (key === 'cleanse' && !s.smokes.length) return showToast('你身上没有烟雾，不需要净化');
  if (key === 'shield' && s.shieldUntil > s.seconds) return showToast('防护罩已经开启');
  if (key === 'hint' && !hintCell(s)) return showToast('没有可以填写的空格');
  // 优先消耗背包；背包为空时直接花铜板购买并使用
  if (u.items[key] > 0) { u.items[key]--; s.lastSpend = { key, item: true }; }
  else if (u.coins >= P.cost) { u.coins -= P.cost; s.lastSpend = { key, coins: P.cost }; }
  else return showToast(`${P.name}需要 ${P.cost} 铜板，当前只有 ${moneyText(u.coins)}`);
  s.propsUsed++; s.cd[key] = s.seconds + PROP_CD; s.usedList.push(key);
  trackDaily('props'); saveUsers();
  if (isHuman()) NET.send({ t: 'prop', key });        // 真人：攻击道具由对方客户端生效；自用道具服务器只计数
  if (P.self) { lanSelfProp(key); renderLanHeader(); return; }
  // AI 对手的防护罩
  if (!isHuman() && s.aiShieldUntil > s.seconds) {
    s.aiShieldUntil = 0; SFX.alarm();
    showToast(`🛡️ ${s.opponentName} 的防护罩挡住了你的${P.name}！`);
    lanAiEmote(5, 0.8); renderLanHeader(); return;
  }
  if (P.peek) {
    SFX.peek();
    if (isHuman()) showToast(`👁️ 开天眼！正在窥视 ${s.opponentName} 的棋盘…`);
    else lanShowPeek(...aiPeekBoard());
  } else if (P.freeze) {
    s.oppFrozenUntil = Math.max(s.oppFrozenUntil, s.seconds) + P.freeze;
    SFX.freeze(); showToast(`❄️ ${s.opponentName} 被冰冻 ${P.freeze} 秒！`);
  } else if (P.dur) {
    s.oppSmokeUntil = Math.max(s.oppSmokeUntil, s.seconds) + P.dur;
    s.oppSmokePower = Math.max(s.seconds < s.oppSmokeUntil - P.dur ? s.oppSmokePower : 0, P.radius);
    SFX.smoke(); showToast(`${P.emoji} 对 ${s.opponentName} 使用了${P.name}，干扰 ${P.dur} 秒`);
  } else if (isHuman()) {
    SFX.swap(); showToast(`🌀 对 ${s.opponentName} 使用了斗转星移！`);
  } else {
    const lost = Math.min(Math.floor(s.oppFilled), Math.round(rand(3, 6)));
    s.oppFilled -= lost;
    SFX.swap(); showToast(lost ? `🌀 斗转星移！${s.opponentName} 被清除了 ${lost} 个数字` : `🌀 斗转星移！但 ${s.opponentName} 还没填数字`);
  }
  if (!isHuman()) lanAiEmote(pick([3, 2]), 0.35);
  FX.shakeEl($('lanOppRow'));
  renderLanHeader();
}
// 找一个可以「妙手」填写的格子：空格或填错的格子，且没被烟雾遮住
function hintCell(s) {
  const list = [];
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++)
    if (s.board[r][c] !== s.solution[r][c] && !(s.smokeSet && s.smokeSet.has(r * 9 + c))) list.push({ r, c });
  return list.length ? pick(list) : null;
}
function lanSelfProp(key) {
  const s = lanState;
  if (key === 'shield') { s.shieldUntil = s.seconds + PROPS.shield.dur; SFX.coin(); showToast(`🛡️ 防护罩开启：${PROPS.shield.dur} 秒内抵挡一次对手道具`); }
  else if (key === 'cleanse') { s.smokes = []; s.smokeSet = null; SFX.cleanse(); showToast('✨ 烟雾已全部驱散'); renderLanGame(); }
  else if (key === 'hint') {
    const cell = hintCell(s); if (!cell) return;
    pushHistory(s);
    s.board[cell.r][cell.c] = s.solution[cell.r][cell.c]; s.notes[cell.r][cell.c].clear();
    clearPeerNotes(s, cell.r, cell.c, s.board[cell.r][cell.c]);
    s.selected = cell; s.flash = cell; SFX.coin();
    showToast(`🎯 妙手：第 ${cell.r + 1} 行第 ${cell.c + 1} 列填入 ${s.board[cell.r][cell.c]}`);
    renderLanGame();
    if (isSolved(s)) HOOKS.lan.onComplete();
  }
}
// 对手的道具打到我身上：先看防护罩
function lanIncoming(key) {
  const s = lanState, P = PROPS[key];
  if (!s.isPlaying || s.myFinished || !s.propRoom || !P || P.self) return;
  s.hitList.push(key);
  if (s.shieldUntil > s.seconds) {
    s.shieldUntil = 0;
    if (isHuman()) NET.send({ t: 'blocked', key });
    SFX.coin(); showToast(`🛡️ 防护罩挡住了 ${s.opponentName} 的${P.name}！`);
    FX.shakeEl($('lanMyRow')); renderLanHeader(); return;
  }
  // 宠物 Lv.8「守护」
  if (s.petBlock > 0) {
    s.petBlock--;
    const defender = YARDS.lan; if (defender) defender.battleT = 1.1;
    if (isHuman()) NET.send({ t: 'blocked', key });
    const pet = activePet();
    SFX.coin(); showToast(`🐾 ${petName(pet)}挡住了 ${s.opponentName} 的${P.name}！`);
    petSay('lan', '有我在，别想得逞！'); renderLanHeader(); return;
  }
  petSay('lan', pick(['别怕，有我在！', '可恶，敢欺负我主人！']), 0.6);
  if (P.dur) lanApplySmoke(P);
  else if (P.peek) lanBeingPeeked();
  else if (P.freeze) lanApplyFreeze(P);
  else lanApplySwap();
}
function lanApplyFreeze(P) {
  const s = lanState;
  s.frozenUntil = Math.max(s.frozenUntil, s.seconds) + P.freeze;
  SFX.alarm(); SFX.freeze();
  showToast(`❄️ ${s.opponentName} 冰冻了你的数字键盘 ${P.freeze} 秒！`);
  $('lanNumpad').classList.add('frozen');
  FX.shakeEl($('lanMyRow')); renderLanGame();
}
// 每秒：烟雾到期消散；AI 对手择机使用道具
function lanTickProps() {
  const s = lanState;
  s.smokes = s.smokes.filter(m => m.until > s.seconds);
  const before = s.smokeSet ? s.smokeSet.size : 0;
  s.smokeSet = s.smokes.length ? new Set(s.smokes.flatMap(m => [...m.cells])) : null;
  if ((s.smokeSet ? s.smokeSet.size : 0) !== before) renderBoard(s, $('lanBoard'));
  $('lanNumpad').classList.toggle('frozen', s.frozenUntil > s.seconds);
  // 宠物寻宝
  while (s.petDrops.length && s.petDrops[0] <= s.seconds && !s.myFinished && !s.isFinished) { s.petDrops.shift(); petDropItem('lan'); }
  if (s.seconds % 2 === 0) renderPetBar('lan');
  if (isHuman() || !s.propRoom || s.isFinished || s.opponentFinished) return;
  if (s.propLimit && s.aiPropsUsed >= s.propLimit) return;   // AI 同样受每局上限约束
  if (s.seconds < 12 || s.seconds - s.aiLastProp < 18 || Math.random() > 0.07) return;
  const myFilled = lanPlayerFilled().length, pending = 81 - countSolved(s.board, s.solution);
  const opts = Object.keys(PROPS).filter(k => PROPS[k].cost <= s.aiCoins && ({
    swap: myFilled >= 4, peek: Math.random() < 0.3, freeze: s.frozenUntil <= s.seconds,
    shield: s.aiShieldUntil <= s.seconds && Math.random() < 0.5, cleanse: s.oppSmokeUntil > s.seconds + 5, hint: false
  }[k] ?? (!s.smokes.length && pending >= 6)));
  if (!opts.length) return;
  const k = pick(opts), P = PROPS[k];
  s.aiCoins -= P.cost; s.aiLastProp = s.seconds; s.aiPropsUsed++;
  if (k === 'shield') { s.aiShieldUntil = s.seconds + P.dur; showToast(`🛡️ ${s.opponentName} 开启了防护罩`); }
  else if (k === 'cleanse') { s.oppSmokeUntil = s.seconds; showToast(`✨ ${s.opponentName} 驱散了你放的烟雾`); }
  else { lanIncoming(k); lanAiEmote(pick([1, 5]), 0.4); }
  renderLanHeader();
}
function lanPlayerFilled() {
  const s = lanState, list = [];
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++)
    if (!s.initial[r][c] && s.board[r][c] && s.board[r][c] === s.solution[r][c]) list.push([r, c]);
  return list;
}
// 烟雾：以某个未完成格为中心，遮住半径内所有未完成（空或填错）的格子
function lanApplySmoke(P) {
  const s = lanState, open = [];
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) if (s.board[r][c] !== s.solution[r][c]) open.push([r, c]);
  if (!open.length) return;
  const [cr, cc] = pick(open), cells = new Set();
  open.forEach(([r, c]) => { if (Math.abs(r - cr) <= P.radius && Math.abs(c - cc) <= P.radius) cells.add(r * 9 + c); });
  s.smokes.push({ cells, until: s.seconds + P.dur });
  s.smokeSet = new Set(s.smokes.flatMap(m => [...m.cells]));
  if (s.selected && s.smokeSet.has(s.selected.r * 9 + s.selected.c)) s.selected = null;
  SFX.alarm(); SFX.smoke();
  showToast(`${P.emoji} ${s.opponentName} 对你使用了${P.name}！${P.dur} 秒内部分格子被遮住`);
  renderLanGame();
}
// 斗转星移：随机清除我 3-6 个已填对的数字（清空撤销记录，防止撤回）
function lanApplySwap() {
  const s = lanState, filled = shuffle(lanPlayerFilled());
  const n = Math.min(filled.length, Math.round(rand(3, 6)));
  s.swapFx = new Set();
  filled.slice(0, n).forEach(([r, c]) => { s.board[r][c] = 0; s.notes[r][c].clear(); s.swapFx.add(r * 9 + c); });
  s.history = []; s.future = [];
  SFX.alarm(); SFX.swap();
  showToast(`🌀 ${s.opponentName} 对你使用了斗转星移！${n} 个数字被清除`);
  FX.shakeEl($('lanMyRow'));
  renderLanGame();
}

/* ---------- 快捷表情 ---------- */
function lanToggleEmotes() {
  const el = $('lanEmotes');
  if (!el.innerHTML) el.innerHTML = EMOTES.map((e, i) => `<button data-emo="${i}">${e}</button>`).join('');
  el.classList.toggle('hidden');
}
function lanSendEmote(i) {
  const s = lanState; if (!s.board || !EMOTES[i]) return;
  const now = Date.now(); if (now - s.lastEmote < 1500) return showToast('发得太快了，稍等一下');
  s.lastEmote = now;
  if (isHuman()) NET.send({ t: 'emote', i });
  lanShowEmote(i, true);
  $('lanEmotes').classList.add('hidden');
  if (!isHuman()) lanAiEmote(pick([0, 1, 5, 6, 7]), 0.5, 1200);
}
function lanShowEmote(i, mine) {
  if (!EMOTES[i]) return;
  const b = document.createElement('div');
  b.className = 'emote-bubble' + (mine ? ' me' : ''); b.textContent = EMOTES[i];
  b.style.top = mine ? '-6px' : '14px';
  $('lanVs').appendChild(b);
  if (!mine) SFX.emote();
  setTimeout(() => b.remove(), 2000);
}
// AI 对手按概率回应表情
function lanAiEmote(i, prob, delay = rand(600, 1500)) {
  if (isHuman() || Math.random() > prob) return;
  lanLater(() => { if (lanState.board) lanShowEmote(i, false); }, delay);
}

/* ---------- 开天眼 ---------- */
// AI 对手的棋盘：首次偷看时生成一道同难度题目，按 AI 当前进度依次填入
function aiPeekBoard() {
  const s = lanState;
  if (!s.aiPuzzle) {
    const g = generateSudoku(s.holes);
    s.aiPuzzle = g;
    s.aiOrder = shuffle([...Array(81).keys()].filter(i => !g.puzzle[Math.floor(i / 9)][i % 9]));
  }
  const g = s.aiPuzzle, board = g.puzzle.flat(), givens = board.map(v => v > 0);
  s.aiOrder.slice(0, Math.floor(s.oppFilled)).forEach(i => board[i] = g.solution[Math.floor(i / 9)][i % 9]);
  return [board, givens];
}
// 在我的棋盘上方覆盖显示对手棋盘 PEEK_SECONDS 秒（期间不能操作自己的棋盘）
function lanShowPeek(board, givens) {
  const s = lanState, el = $('lanPeek');
  if (!s.isPlaying) return;
  let cells = '';
  for (let i = 0; i < 81; i++) {
    const r = Math.floor(i / 9), c = i % 9;
    cells += `<div class="cell${givens[i] ? ' fixed' : ''}${c === 2 || c === 5 ? ' br' : ''}${r === 2 || r === 5 ? ' bb' : ''}">${board[i] || ''}</div>`;
  }
  const filled = board.filter((v, i) => v && !givens[i]).length, holes = givens.filter(g => !g).length;
  s.peekUntil = PEEK_SECONDS;
  const draw = () => el.innerHTML = `<div class="ph"><span class="ico-inline">${ICONS.peek}</span>${esc(s.opponentName)} 的棋盘 · 已填 ${filled}/${holes} <b>${s.peekUntil}</b></div><div class="board">${cells}</div>`;
  draw(); el.classList.remove('hidden');
  s.selected = null; renderBoard(s, $('lanBoard'));
  if (s.peekTimer) clearInterval(s.peekTimer);
  s.peekTimer = setInterval(() => {
    s.peekUntil--;
    if (s.peekUntil <= 0 || !s.isPlaying) { clearInterval(s.peekTimer); s.peekTimer = null; s.peekUntil = 0; el.classList.add('hidden'); renderProps(); }
    else draw();
  }, 1000);
  renderProps();
}
// 对手对我使用开天眼：真人模式把棋盘回传给服务器
function lanBeingPeeked() {
  const s = lanState;
  if (isHuman()) NET.send({ t: 'peek_reply', board: s.board.flat().join(''), givens: s.initial.flat().map(v => v ? 1 : 0).join('') });
  SFX.peek();
  showToast(`👁️ ${s.opponentName} 开天眼偷看了你的棋盘 ${PEEK_SECONDS} 秒！`);
  FX.shakeEl($('lanMyRow'));
}

/* ---------- 服务器消息（真人对战） ---------- */
function battleOnNet(m) {
  if (m.t === 'account_disabled') {
    autoPausePeak();
    battleHardReset();
    NET.reset();
    window.SudokuApi.invalidateSession('该账号已被禁用。' + (m.reason ? '原因：' + m.reason : '请联系管理员。'));
    return;
  }
  const s = lanState;
  switch (m.t) {
    case 'stats':
      NET.stats = m; lanRender(); break;
    case 'news':
      onRemoteNews(m, true); break;
    case 'news_list':
      if (Array.isArray(m.list)) m.list.slice(-20).forEach(it => onRemoteNews(it, false));
      break;
    case 'matched': {
      if (!isHuman() || !s.isMatching) { NET.send({ t: 'leave' }); break; }
      const o = m.opp || {};
      Object.assign(s, {
        isMatching: false, isMatched: true,
        opponentName: String(o.name || '玩家').slice(0, 12),
        opponentLevel: Number.isInteger(o.level) ? Math.max(1, Math.min(50, o.level)) : 1,
        opponentRating: Number.isInteger(o.rating) ? o.rating : 1000,
        opponentAvatar: typeof o.avatar === 'string' && AV_SEED_RE.test(o.avatar) ? o.avatar : ''
      });
      SFX.coin(); showToast('匹配成功！对手：' + s.opponentName); lanRender(); break;
    }
    case 'room': {
      if (!s.isMatched || s.isPlaying || s.countdown || !LEVELS[m.levelIdx]) break;
      const lim = PROP_LIMITS.includes(m.propLimit) ? m.propLimit : s.propLimit;
      const changed = s.levelIdx !== m.levelIdx || s.propRoom !== !!m.propRoom || s.propLimit !== lim;
      Object.assign(s, { levelIdx: m.levelIdx, propRoom: !!m.propRoom, propLimit: lim, levelConfirmed: !!m.meConf, opponentConfirmed: !!m.oppConf });
      if (m.by === 'opp' && changed) showToast(`对手修改了设置：${s.propRoom ? '道具房间·上限' + propLimitText(lim) : '无道具房间'} · ${LEVELS[s.levelIdx].name}`);
      lanRender(); break;
    }
    case 'start':
      if (!s.isMatched || s.isPlaying || s.countdown || !LEVELS[m.levelIdx]) break;
      Object.assign(s, { levelIdx: m.levelIdx, propRoom: !!m.propRoom, propLimit: PROP_LIMITS.includes(m.propLimit) ? m.propLimit : s.propLimit, levelConfirmed: true, opponentConfirmed: true });
      lanCountdown(3); break;
    case 'opp_progress':
      if (s.isPlaying && Number.isInteger(m.solved)) { s.oppSolved = Math.max(0, Math.min(81, m.solved)); renderLanHeader(); }
      break;
    case 'prop_hit': {
      const P = PROPS[m.key];
      if (P) lanIncoming(m.key);
      break;
    }
    case 'prop_blocked': {
      const P = PROPS[m.key];
      if (s.isPlaying && P) { SFX.alarm(); showToast(`🛡️ ${s.opponentName} 的防护罩挡住了你的${P.name}！`); if (P.peek) { /* 不会收到棋盘 */ } }
      break;
    }
    case 'emote':
      if (s.isPlaying || s.isFinished) lanShowEmote(m.i, false);
      break;
    case 'peek_board':
      if (s.isPlaying && /^[0-9]{81}$/.test(m.board) && /^[01]{81}$/.test(m.givens)) lanShowPeek([...m.board].map(Number), [...m.givens].map(x => x === '1'));
      break;
    case 'prop_denied':
      // 服务器拒绝（超过上限）：退回本次消耗
      if (s.lastSpend) { const u = currentUser, sp = s.lastSpend; if (sp.item) u.items[sp.key]++; else u.coins += sp.coins; s.propsUsed = Math.max(0, s.propsUsed - 1); s.lastSpend = null; saveUsers(); }
      showToast('本局道具已达上限，已退回'); renderLanHeader();
      break;
    case 'result':
      if (!s.board || !s.isPlaying) {                       // 倒计时期间对手离开
        if (s.isMatched || s.countdown) { lanReset(); showToast('对手已离开房间'); }
        break;
      }
      s.opponentTime = Number.isInteger(m.oppSeconds) ? m.oppSeconds : 0;
      if (Number.isInteger(m.oppSolved)) s.oppSolved = m.oppSolved;
      s.endReason = m.reason || '';
      if (['win', 'lose', 'tie'].includes(m.outcome)) lanFinish(m.outcome);
      break;
    case 'opp_left':
      if (s.isFinished) { s.oppLeft = true; break; }
      if (s.isMatched || s.countdown) { lanReset(); showToast('对手已离开房间'); }
      break;
  }
}

/* ---------- 结束 ---------- */
function lanOnComplete() {
  const s = lanState; if (s.isFinished || s.myFinished) return;
  s.myFinished = true;
  if (isHuman()) {                                         // 真人：交给服务器判定先后
    s.isPaused = true; s.selected = null; s.smokes = []; s.smokeSet = null;
    NET.send({ t: 'progress', solved: 81 });
    NET.send({ t: 'finish', seconds: s.seconds });
    renderLanGame();
    return;
  }
  if (s.opponentFinished && s.opponentTime === s.seconds) return lanFinish('tie');
  s.opponentTime = s.seconds + Math.round(rand(8, 90));    // AI 对手完成时间 = 玩家用时 + 随机偏移
  lanFinish('win');
}
// 战报：双方用时 / 完成度 / 错误 / 道具明细
const propIcons = list => list.length ? list.map(k => PROPS[k] ? `<span class="ico-inline" title="${PROPS[k].name}">${PROPS[k].icon}</span>` : '').join('') : '无';
function battleReportHTML(h) {
  if (!h) return '';
  return `<div class="report"><b>📊 本局战报</b><br>
    我：用时 ${fmtTimeCN(h.sec)} · 完成 ${h.myPct}% · 错误 ${h.errors} 次<br>
    对手：${h.oppSec ? '用时 ' + fmtTimeCN(h.oppSec) + ' · ' : ''}完成 ${h.oppPct}%<br>
    我使用的道具（${h.used.length}）：${propIcons(h.used)}<br>
    对手对我使用（${h.hit.length}）：${propIcons(h.hit)}</div>`;
}
function lanFinish(result) {
  const s = lanState; if (s.isFinished) return;
  s.isFinished = true; s.isPlaying = false; s.selected = null; s.isPaused = false;
  lanClearTimers();
  const u = currentUser, opp = esc(s.opponentName), mode = WORLD_BATTLE.name, who = isHuman() ? '真人' : 'AI';
  const oppQuit = s.endReason === 'opp_quit';
  const myPct = Math.floor(countSolved(s.board, s.solution) / 81 * 100);
  const oppPct = isHuman() ? Math.floor(s.oppSolved / 81 * 100) : (result === 'lose' ? 100 : Math.floor((81 - s.holes + s.oppFilled) / 81 * 100));
  // 段位分
  const delta = eloDelta(u.rating, s.opponentRating, result === 'quit' ? 'lose' : result);
  const tierBefore = RATING_TIERS.findIndex(t => t[1] === ratingTier(u.rating));
  u.rating = Math.max(0, u.rating + delta);
  const tierAfter = RATING_TIERS.findIndex(t => t[1] === ratingTier(u.rating));
  if (tierAfter > tierBefore) pushNews('tier', tierAfter);
  if (result !== 'quit') pushNews(result, 0, s.scope);
  const pet = activePet(), petGain = petGainExp(PET_EXP[result] || 0);
  // 每日任务
  if (result !== 'quit') trackDaily('battle');
  if (result === 'win') trackDaily('win');
  // 战报记录（最近 20 场）
  u.history.unshift({ t: Date.now(), scope: s.scope, vs: s.vsType, opp: s.opponentName, oppLv: s.opponentLevel, result, sec: s.seconds,
    oppSec: s.opponentTime || 0, myPct, oppPct, errors: s.errors, lv: s.levelIdx, delta, rating: u.rating, used: s.usedList.slice(), hit: s.hitList.slice() });
  if (u.history.length > 20) u.history.length = 20;
  let score = 0;
  const before = getLevelInfo(u.totalScore), coins = BATTLE_COIN_REWARD[result](s.levelIdx);
  s.smokes = []; s.smokeSet = null;
  u.gamesPlayed++; u.totalTime += s.seconds; u.coins += coins;
  if (result === 'win') {
    // 对手中途退出：按自己的完成度折算得分
    score = oppQuit ? Math.max(10, Math.round(calcPeakScore(s) * myPct / 100)) : calcPeakScore(s);
    u.wins++; u.totalScore += score; u.bestScore = Math.max(u.bestScore, score);
    addActivity(`${mode}战胜 ${s.opponentName}（${who} · ${LEVELS[s.levelIdx].name}），+${score} 分`);
  } else if (result === 'tie') {
    score = Math.round(calcPeakScore(s) / 2); u.totalScore += score;
    addActivity(`${mode}与 ${s.opponentName}（${who}）打成平局，+${score} 分`);
  } else addActivity(`${mode}${result === 'quit' ? '中途退出，' : ''}负于 ${s.opponentName}（${who} · ${LEVELS[s.levelIdx].name}）`);
  const after = getLevelInfo(u.totalScore), leveled = after.level > before.level;
  if (leveled) { addActivity(`升级到 ${after.icon} Lv.${after.level} ${after.title}`); pushNews('levelup', after.level); }
  saveUsers();
  renderLanGame();
  if (result === 'quit') { lanAfterGame(false); showToast('已退出对局，本局判负'); return; }
  const coinLine = `<div class="kv" style="margin-top:6px"><span>铜板</span><b class="coin">🪙 +${coins}（余额 ${money(u.coins)}）</b></div>
    ${pet ? `<div class="kv"><span>🐾 ${petName(pet)}</span><b>经验 +${petGain}${s.petFound.length ? ' · 本局捡到 ' + s.petFound.map(k => PROPS[k].name).join('、') : ''}</b></div>` : ''}
    <div class="kv"><span>段位分</span><b class="${delta >= 0 ? 'y' : ''}" style="color:${delta >= 0 ? 'var(--success)' : 'var(--danger)'}">${delta >= 0 ? '+' : ''}${delta} → ${u.rating}（${ratingTier(u.rating)}）</b></div>${battleReportHTML(u.history[0])}`;
  const lvLine = leveled ? `<div class="hl">⬆️ 升级！${after.icon} ${after.title} · Lv.${after.level}</div>` : '';
  const winInfo = oppQuit ? `对手 <b>${opp}</b> 已退出对局（完成度 ${oppPct}%）<br>你的完成度 ${myPct}%，按完成度计分`
    : isHuman() ? `你率先完成！用时 ${fmtTimeCN(s.seconds)}，错误 ${s.errors} 次<br>对手 <b>${opp}</b> 完成度 ${oppPct}%`
      : `对手 <b>${opp}</b> 用时 ${fmtTimeCN(s.opponentTime)}<br>你的用时 ${fmtTimeCN(s.seconds)}，错误 ${s.errors} 次`;
  const map = {
    win: ['🏆 您获胜！', `${winInfo}<div class="hl">🎯 已击败世界 ${rand(90, 99.9).toFixed(1)}% 的玩家</div><div class="hl">积分 +${score}</div>${lvLine}${coinLine}`],
    tie: ['🤝 平局！', `你和 <b>${opp}</b> 同时完成，用时 ${fmtTimeCN(s.seconds)}<div class="hl">积分 +${score}</div>${lvLine}${coinLine}`],
    lose: ['😅 对手获胜！', `对手 <b>${opp}</b> 用时 ${fmtTimeCN(s.opponentTime)}<br>你的完成度 ${myPct}%，再接再厉！${coinLine}`]
  };
  const show = () => showModal({
    title: map[result][0], html: map[result][1],
    buttons: [{ text: '返回大厅', cls: 'ghost', onClick: () => lanAfterGame(false) }, { text: '再来一局', onClick: () => lanAfterGame(true) }]
  });
  if (result === 'lose') FX.defeat().then(show);
  else if (result === 'tie') FX.draw().then(() => leveled ? FX.levelUp(after) : null).then(show);
  else celebrateWin(leveled ? after : null, '对战胜利').then(show);
}
// 再来一局：保留对手回到房间设置；返回大厅：离开房间
function lanAfterGame(again) {
  const old = lanState, human = isHuman();
  lanClearTimers(); lanState = newLanState(old.vsType);
  if (again && human && old.oppLeft) { showToast('对手已离开房间'); again = false; }
  if (!again) { if (human) NET.send({ t: 'leave' }); }
  else {
    Object.assign(lanState, { isMatched: true, opponentName: old.opponentName, opponentLevel: old.opponentLevel, opponentRating: old.opponentRating, opponentAvatar: old.opponentAvatar, levelIdx: old.levelIdx, propRoom: old.propRoom, propLimit: old.propLimit });
    if (human) NET.send({ t: 'rematch' });
  }
  $('lanGame').classList.add('hidden');
  if (curTab === lanState.scope) renderLanLobby();
}
function lanExit() {
  if (!lanState.isPlaying) return lanAfterGame(false);
  showModal({
    title: '退出对局？', html: '对局进行中，退出将视为认输。',
    buttons: [{ text: '继续对局', cls: 'ghost' }, { text: '认输退出', cls: 'danger', onClick: () => { if (isHuman()) NET.send({ t: 'quit' }); lanFinish('quit'); } }]
  });
}

/* ==================== 商城 ==================== */
const PROP_DESC = {
  smokeS: '遮住对手 3×3 范围内未完成的格子，干扰 10 秒',
  smokeM: '遮住对手 5×5 范围内未完成的格子，干扰 20 秒',
  smokeL: '遮住对手 7×7 范围内未完成的格子，干扰 30 秒',
  swap: '随机清除对手 3-6 个已经填对的数字',
  peek: '偷看对手当前的棋盘 3 秒（看清对手进度和填法）',
  freeze: '冰冻对手的数字键盘 5 秒，期间无法填数',
  shield: '自用：60 秒内自动抵挡对手的下一个道具',
  cleanse: '自用：立即驱散自己棋盘上的全部烟雾',
  hint: '自用：自动在一个空格填入正确数字'
};
// 礼包：按原价打折；once = 每个账号限购一次
const BUNDLES = [
  { id: 'starter', name: '新手礼包', icon: '🎁', items: { smokeS: 2, shield: 1, hint: 2 }, price: 30, once: true },
  { id: 'smoke3', name: '烟雾三件套', icon: '🌫', items: { smokeS: 1, smokeM: 1, smokeL: 1 }, price: 36 },
  { id: 'battle', name: '对战大礼包', icon: '⚔️', items: { peek: 1, freeze: 1, swap: 1, shield: 1, cleanse: 1 }, price: 75 }
];
const bundleOrig = B => Object.entries(B.items).reduce((a, [k, n]) => a + PROPS[k].cost * n, 0);
function buyBundle(id) {
  const u = currentUser, B = BUNDLES.find(b => b.id === id);
  if (!u || !B) return;
  if (u.isGuest) return guestLockModal('购买礼包需要注册账号。');
  if (B.once && u.bought[id]) return showToast('该礼包每个账号限购一次');
  if (u.coins < B.price) return showToast(`铜板不足，需要 ${B.price}，当前 ${moneyText(u.coins)}`);
  u.coins -= B.price; Object.entries(B.items).forEach(([k, n]) => u.items[k] += n);
  if (B.once) u.bought[id] = true;
  addActivity(`购买了「${B.name}」，花费 ${B.price} 铜板`);
  saveUsers(); SFX.coin(); showToast(`${B.icon} 购买成功：${B.name}`);
  if (curTab === 'shop') renderShop();
}
function renderShop() {
  const u = currentUser; if (!u) return;
  const guest = u.isGuest;
  const items = Object.entries(PROPS).map(([k, P]) => `
    <div class="card shop-item">
      <div class="shop-icon">${P.icon}</div>
      <div class="shop-main"><b>${P.name}</b><p>${PROP_DESC[k]}</p>
        <span class="coin">🪙 ${P.cost}</span>　<span class="own">已拥有 ×${u.items[k]}</span></div>
      <div class="shop-btns">
        <button class="btn sm" data-buy="${k}" data-n="1" ${!guest && u.coins < P.cost ? 'disabled' : ''}>${guest ? '注册后购买' : '购买 ×1'}</button>
        ${guest ? '' : `<button class="btn sm secondary" data-buy="${k}" data-n="5" ${u.coins < P.cost * 5 ? 'disabled' : ''}>购买 ×5 · ${P.cost * 5}</button>`}
      </div>
    </div>`).join('');
  $('page-shop').innerHTML = `
    <div class="page-title">🛒 商城<span class="muted">道具用于世界对战「道具房间」</span></div>
    ${guest ? '<div class="guest-bar"><span>游客只能浏览商城，注册账号后才能用铜板购买道具。</span><button class="btn sm" id="shopReg">去注册</button></div>' : ''}
    <div class="wallet"><div><span class="muted">我的钱包 · 100铜=1银 · 100银=1金</span><b>${guest ? '—' : money(u.coins)}</b></div>
      <div style="text-align:right"><span class="muted">背包道具</span><b>${guest ? '—' : Object.values(u.items).reduce((a, b) => a + b, 0)}</b></div></div>
    <div class="page-title" style="font-size:16px;margin-top:4px">🐾 宠物领养</div>
    ${Object.entries(PETS).map(([k, P]) => {
      const own = !guest && u.pets[k];
      return `<div class="card shop-item shop-pet"><div class="shop-icon" style="background:linear-gradient(135deg,#fef3c7,#fce7f3)">${petIcon(k, own ? petStageOfLv(own.lv) : 0)}</div>
        <div class="shop-main"><b>${P.name}</b><p>成长：${PET_FORMS[k].map(f => f.n).join(' → ')}<br>寻宝概率 ${Math.round(P.drop * 100)}% · 经验 ×${P.mult}${own ? ` · 已拥有 Lv.${own.lv}` : ''}</p>${money(P.price)}</div>
        <div class="shop-btns"><button class="btn sm" data-pet="${k}" ${!guest && (own || u.coins < P.price) ? 'disabled' : ''}>${guest ? '注册后领养' : own ? '已拥有' : '领养'}</button><button class="btn sm secondary" data-preview-pet="${k}">查看形态</button></div></div>`;
    }).join('')}
    <div class="page-title" style="font-size:16px;margin-top:4px">🍖 宠物食物</div>
    ${Object.entries(FOODS).map(([k, F]) => `<div class="card shop-item"><div class="shop-icon">${F.svg}</div>
      <div class="shop-main"><b>${F.name}</b><p>宠物经验 +${F.exp}（越高级的宠物加成越多）</p><span class="coin">🪙 ${F.cost}</span>　<span class="own">已拥有 ×${guest ? 0 : u.food[k]}</span></div>
      <div class="shop-btns"><button class="btn sm" data-food="${k}" data-n="1" ${!guest && u.coins < F.cost ? 'disabled' : ''}>${guest ? '注册后购买' : '购买 ×1'}</button>
      ${guest ? '' : `<button class="btn sm secondary" data-food="${k}" data-n="5" ${u.coins < F.cost * 5 ? 'disabled' : ''}>购买 ×5 · ${F.cost * 5}</button>`}</div></div>`).join('')}
    <div class="page-title" style="font-size:16px;margin-top:4px">🎁 超值礼包</div>
    ${BUNDLES.map(B => {
      const orig = bundleOrig(B), done = B.once && u.bought[B.id];
      return `<div class="card shop-item bundle"><div class="shop-icon">${B.icon}</div>
        <div class="shop-main"><b>${B.name}</b><span class="tag">${Math.round(B.price / orig * 10 * 10) / 10}折</span>${B.once ? '<span class="tag" style="background:#7c3aed">限购1次</span>' : ''}
          <p>${Object.entries(B.items).map(([k, n]) => `<span class="ico-inline">${PROPS[k].icon}</span>${PROPS[k].name}×${n}`).join('　')}</p>
          <span class="coin">🪙 ${B.price}</span><span class="old">🪙 ${orig}</span></div>
        <div class="shop-btns"><button class="btn sm" data-bundle="${B.id}" ${!guest && (done || u.coins < B.price) ? 'disabled' : ''}>${guest ? '注册后购买' : done ? '已购买' : '购买'}</button></div></div>`;
    }).join('')}
    <div class="page-title" style="font-size:16px;margin-top:4px">🧰 单个道具</div>
    ${items}
    <div class="card"><h3>💰 如何获得铜板</h3><div class="help-list">
      · 新注册账号赠送 ${START_COINS} 铜板<br>
      · 个人巅峰通关：${LEVELS.map((L, i) => L.name + ' ' + PEAK_COIN_REWARD[i]).join('，')}<br>
      · 世界对战：获胜 20 + 难度×5，平局 10，失败 5<br>
      · 货币换算：100 铜 = 1 银，100 银 = 1 金<br>
      · 每日签到：连续 7 天 ${SIGN_REWARD.join('/')}；每日任务额外 ${DAILY_TASKS.reduce((a, t) => a + t.reward, 0)} 铜板
    </div></div>`;
  if ($('shopReg')) $('shopReg').onclick = showAuth;
  $('page-shop').querySelectorAll('[data-buy]').forEach(b => b.onclick = () => buyItem(b.dataset.buy, +b.dataset.n));
  $('page-shop').querySelectorAll('[data-bundle]').forEach(b => b.onclick = () => buyBundle(b.dataset.bundle));
  $('page-shop').querySelectorAll('[data-pet]').forEach(b => b.onclick = () => buyPet(b.dataset.pet));
  $('page-shop').querySelectorAll('[data-preview-pet]').forEach(b => b.onclick = () => previewPet(b.dataset.previewPet));
  $('page-shop').querySelectorAll('[data-food]').forEach(b => b.onclick = () => buyFood(b.dataset.food, +b.dataset.n));
}
function buyItem(key, n = 1) {
  const u = currentUser, P = PROPS[key];
  if (!u || !P) return;
  if (u.isGuest) return guestLockModal('购买道具需要注册账号。<br>注册后新账号会赠送 ' + START_COINS + ' 铜板。');
  const cost = P.cost * n;
  if (u.coins < cost) return showToast(`铜板不足，需要 ${cost}，当前 ${moneyText(u.coins)}`);
  u.coins -= cost; u.items[key] += n;
  addActivity(`在商城购买了 ${P.name} ×${n}，花费 ${cost} 铜板`);
  saveUsers(); SFX.coin();
  showToast(`${P.emoji} 购买成功：${P.name} ×${n}`);
  if (curTab === 'shop') renderShop();
}
/* ==================== 模式钩子 ==================== */
const HOOKS = {
  peak: { render: renderPeak, save: savePeakGame, onError: peakOnError, onComplete: checkPeakWin },
  lan: {
    render: renderLanGame, save: () => {},
    onError: st => { showToast(`填写错误！已错 ${st.errors} 次`); petSay('lan', pick(['别慌，稳住！', '没事没事，继续！']), 0.4); },
    onComplete: lanOnComplete
  }
};
function bindTools(elId, mode) {
  $(elId).addEventListener('click', e => {
    const b = e.target.closest('.tool'); if (!b || b.disabled) return;
    ({
      undo: () => gUndo(mode), redo: () => gRedo(mode), erase: () => gErase(mode), note: () => gToggleNote(mode),
      cand: () => gCandidates(mode), hint: peakHint, think: peakThink
    })[b.dataset.act]();
  });
}

/* ==================== 键盘快捷键 ==================== */
document.addEventListener('keydown', e => {
  if (e.target instanceof Element && e.target.closest('input,textarea,form,.react-modal,.react-auth')) return;
  if (isModalOpen() || document.querySelector('.react-modal-mask,.react-auth') || e.ctrlKey && e.key.toLowerCase() !== 'z' || e.metaKey || e.altKey) return;
  const mode = curTab === 'peak' && peakState ? 'peak' : (curTab === lanState.scope && lanState.isPlaying ? 'lan' : null);
  if (!mode) return;
  const k = e.key, kl = k.toLowerCase();
  const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  let handled = true;
  if (/^[1-9]$/.test(k)) gInput(mode, +k);
  else if (moves[k]) gMove(mode, ...moves[k]);
  else if (kl === 'z') gUndo(mode);
  else if (kl === 'y') gRedo(mode);
  else if (k === 'Delete' || k === 'Backspace' || k === '0') gErase(mode);
  else if (kl === 'n') gToggleNote(mode);
  else if (kl === 'c') gCandidates(mode);
  else if (kl === 'h' && mode === 'peak') peakHint();
  else if (kl === 'm') toggleSound();
  else if ((kl === 'p' || k === 'Escape') && mode === 'peak') peakTogglePause();
  else handled = false;
  if (handled) e.preventDefault();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) autoPausePeak(); });
window.addEventListener('beforeunload', () => { savePeakGame(); if (window.SudokuApi) window.SudokuApi.flushProfile(); });

/* ==================== 初始化 ==================== */
function init() {
  loadUsers();
  const active = window.__SUDOKU_BOOTSTRAP && window.__SUDOKU_BOOTSTRAP.user;
  if (active) { usersDB = usersDB.filter(u => u.id !== active.id); usersDB.unshift(normalizeUser(active)); }
  currentUser = getCurrentUser();
  initPeakNumpad(); initLanNumpad();
  bindBoard('peakBoard', 'peak'); bindBoard('lanBoard', 'lan');
  bindTools('peakTools', 'peak'); bindTools('lanTools', 'lan');
  $('btnLogin').onclick = doLogin; $('btnRegister').onclick = doRegister; $('btnGuest').onclick = doGuest;
  $('btnAuthCancel').onclick = () => $('authPage').classList.add('hidden');
  document.querySelectorAll('.exp-opt').forEach(b => b.onclick = () => chooseExp(+b.dataset.exp));
  document.querySelectorAll('.tab').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
  $('peakBack').onclick = leavePeakGame;
  $('peakPauseBtn').onclick = () => peakTogglePause();
  $('peakResume').onclick = () => peakTogglePause(false);
  $('peakTipClose').onclick = () => $('peakTip').classList.add('hidden');
  $('lanExit').onclick = lanExit;
  $('lanEmoteBtn').onclick = lanToggleEmotes;
  $('lanEmotes').addEventListener('click', e => { const b = e.target.closest('[data-emo]'); if (b) lanSendEmote(+b.dataset.emo); });
  $('lanProps').addEventListener('click', e => { const b = e.target.closest('.prop'); if (b && !b.disabled) lanUseProp(b.dataset.prop); });
  document.addEventListener('click', e => {
    if (e.target.closest('.settings-open-btn')) openSettings();
  });
  document.addEventListener('pointerdown', () => { SFX.unlock(); Music.unlock(); }, { once: true });
  document.addEventListener('keydown', () => Music.unlock(), { once: true });
  $('modalMask').addEventListener('click', e => { if (e.target.id === 'modalMask') closeModal(); });
  window.addEventListener('sudoku:save-error', () => showToast('云端保存失败，请检查服务器连接后重试'));
  setInterval(() => { if (curTab === 'me') refreshLeaderboard(); }, 60000);   // 排行榜每 60 秒刷新
  setTimeout(mqNext, 300);                                                     // 跑马灯
  window.addEventListener('resize', () => { if (!MQ.busy) mqNext(); });
  if (!currentUser) showAuth();
  else if (!currentUser.isGuest && !currentUser.expLevel) $('expPage').classList.remove('hidden');
  else { currentUser.lastLogin = new Date().toISOString(); saveUsers(); enterMain(); }
}
window.SudokuGame = {
  acceptUser(user, registered) {
    const u = normalizeUser(user);
    usersDB = usersDB.filter(existing => existing.id !== u.id);
    usersDB.unshift(u); loginAs(u);
    $('authPage').classList.add('hidden');
    if (registered) { addActivity('注册并加入数独世界'); saveUsers(); }
    if (!u.isGuest && !u.expLevel) $('expPage').classList.remove('hidden'); else enterMain();
    showToast(registered ? '欢迎加入数独世界' : '欢迎回来，' + u.username);
  },
  showAuth,
  refreshConnection() { NET.reset(); netAutoConnect(); },
  toggleMusic() { Music.toggle(); openSettings(); },
  toggleSound() { toggleSound(false); openSettings(); },
  inventoryBack() { meView = 'main'; window.SudokuUi.close(); renderMe(); $('page-me').scrollTop = 0; },
  openShop() { window.SudokuUi.close(); switchTab('shop'); },
  logout: logoutCurrentAccount,
  toast: showToast
};
init();
}
