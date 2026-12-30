const SESSION_KEY = 'sudoku_world_session';
const USERS_KEY = 'sudoku_world_users';
const GUEST_KEY = 'sudoku_world_guest';
const CURRENT_KEY = 'sudoku_world_current';
const importedPeakSaves = new Map<string, unknown>();
let activeUserId = '';

type ApiResponse = { user?: Record<string, unknown>; token?: string; users?: Record<string, unknown>[]; error?: string; migrated?: boolean };

function localUsers(): Record<string, unknown>[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(USERS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((user): user is Record<string, unknown> => !!user && typeof user === 'object') : [];
  } catch { return []; }
}

function localPeakSave(id: unknown): unknown {
  if (typeof id !== 'string') return null;
  if (importedPeakSaves.has(id)) return importedPeakSaves.get(id);
  try { return JSON.parse(localStorage.getItem('peak_save_' + id) || 'null'); }
  catch { return null; }
}

async function request(path: string, init: RequestInit = {}, auth = true): Promise<ApiResponse> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('Content-Type', 'application/json');
  if (auth) {
    const token = localStorage.getItem(SESSION_KEY);
    if (token) headers.set('Authorization', 'Bearer ' + token);
  }
  let response: Response;
  try { response = await fetch(path, { ...init, headers, cache: 'no-store', signal: init.signal ?? AbortSignal.timeout(15000) }); }
  catch (error) {
    throw new Error((error as Error).name === 'TimeoutError' ? '服务器响应超时，请检查网络后重试' : '无法连接游戏服务器，请检查网络后重试');
  }
  const result = await response.json().catch(() => ({})) as ApiResponse;
  if (!response.ok) {
    if (auth && response.status === 401 && !path.startsWith('/api/auth/')) invalidateSession(result.error || '登录状态已失效，请重新登录');
    const failure = new Error(result.error || '无法连接到游戏服务器') as Error & { status?: number };
    failure.status = response.status;
    throw failure;
  }
  return result;
}

function acceptSession(result: ApiResponse): Record<string, unknown> {
  if (!result.user || !result.token) throw new Error('服务器没有返回有效的账号信息');
  localStorage.setItem(SESSION_KEY, result.token);
  if (typeof result.user.id === 'string' && typeof result.user.version === 'number') versions.set(result.user.id, result.user.version);
  if (typeof result.user.id === 'string') localStorage.setItem(CURRENT_KEY, result.user.id);
  activeUserId = String(result.user.id);
  confirmedProfiles.set(activeUserId, profileSignature(result.user));
  return result.user;
}

function removeLegacyUser(id: string) {
  const remaining = localUsers().filter(user => user.id !== id);
  if (remaining.length) localStorage.setItem(USERS_KEY, JSON.stringify(remaining));
  else localStorage.removeItem(USERS_KEY);
  if (localStorage.getItem(GUEST_KEY) === id) localStorage.removeItem(GUEST_KEY);
  localStorage.removeItem('peak_save_' + id);
  importedPeakSaves.delete(id);
  if (window.__SUDOKU_BOOTSTRAP) window.__SUDOKU_BOOTSTRAP.legacyUsers = window.__SUDOKU_BOOTSTRAP.legacyUsers.filter(user => user.id !== id);
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let pendingProfile: Record<string, unknown> | undefined;
let saving = false;
let inFlight: Promise<void> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryDelay = 2000;
let lastError = '';
const versions = new Map<string, number>();
const confirmedProfiles = new Map<string, string>();
function invalidateSession(message: string) {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = undefined; }
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = undefined; }
  pendingProfile = undefined;
  activeUserId = '';
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(CURRENT_KEY);
  window.dispatchEvent(new CustomEvent('sudoku:session-invalid', { detail: { message } }));
}
function profileSignature(user: Record<string, unknown>) {
  const { version: _version, ...data } = user;
  return JSON.stringify(data);
}

function savingStatus(state: 'saving' | 'saved' | 'error', message = '') {
  window.dispatchEvent(new CustomEvent('sudoku:save-status', { detail: { state, message } }));
}
async function flushProfile() {
  if (saving) {
    await inFlight;
    if (pendingProfile) await flushProfile();
    return;
  }
  if (!pendingProfile) return;
  saving = true;
  const payload = pendingProfile;
  pendingProfile = undefined;
  const id = String(payload.id);
  if (confirmedProfiles.get(id) === profileSignature(payload)) { saving = false; return; }
  const version = versions.get(id) ?? payload.version;
  savingStatus('saving');
  inFlight = request('/api/me', { method: 'PUT', body: JSON.stringify({ user: { ...payload, version } }) }).then(result => {
    if (result.user && typeof result.user.version === 'number') versions.set(id, result.user.version);
    confirmedProfiles.set(id, profileSignature(payload));
    retryDelay = 2000;
    lastError = '';
    savingStatus('saved');
  }).catch((error: Error & { status?: number }) => {
    if (error.status !== 401 && error.status !== 403) pendingProfile ??= payload;
    lastError = error.message || '数据库保存失败';
    savingStatus('error', lastError);
    if (error.status !== 409 && error.status !== 401 && error.status !== 403 && error.status !== 400 && !retryTimer) {
      retryTimer = setTimeout(() => { retryTimer = undefined; void flushProfile(); }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30000);
    }
  }).finally(() => {
    saving = false;
  });
  await inFlight;
  inFlight = undefined;
  if (!lastError && pendingProfile) await flushProfile();
}

async function flushBeforeAccountChange() {
  await flushProfile();
  if (pendingProfile) throw new Error('资料尚未保存，请恢复连接或刷新解决冲突后再切换账号。');
}

export async function startApi(): Promise<void> {
  await request('/api/health', {}, false);
  const oldUsers = localUsers();
  const activeId = localStorage.getItem(CURRENT_KEY);
  let user: Record<string, unknown> | null = null;
  const token = localStorage.getItem(SESSION_KEY);
  if (token) {
    try {
      user = (await request('/api/session')).user || null;
      if (user) { versions.set(String(user.id), Number(user.version)); confirmedProfiles.set(String(user.id), profileSignature(user)); }
    } catch (error) {
      if ((error as Error & { status?: number }).status !== 401) throw error;
      localStorage.removeItem(SESSION_KEY); localStorage.removeItem(CURRENT_KEY);
    }
  }
  if (!user && activeId) {
    const oldGuest = oldUsers.find(item => item.id === activeId && item.isGuest === true);
    if (oldGuest) {
      try {
        const result = await request('/api/auth/guest', {
          method: 'POST',
          body: JSON.stringify({ user: oldGuest, peakSave: localPeakSave(activeId) })
        }, false);
        user = acceptSession(result);
        removeLegacyUser(activeId);
      } catch { /* 登录页仍可进入；游客迁移后续再次尝试。 */ }
    }
  }
  if (!user) localStorage.removeItem(CURRENT_KEY);
  activeUserId = user ? String(user.id) : '';
  if (user) localStorage.setItem(CURRENT_KEY, activeUserId);
  const users = (await request('/api/leaderboard', {}, false)).users || [];
  if (user && !users.some(item => item.id === user?.id)) users.unshift(user);
  window.__SUDOKU_BOOTSTRAP = { users, legacyUsers: localUsers().filter(item => !user || item.id !== user.id), user };
}

export const sudokuApi = {
  invalidateSession,
  async register(username: string, password: string) {
    await flushBeforeAccountChange();
    const result = await request('/api/auth/register', { method: 'POST', body: JSON.stringify({ username, password }) }, false);
    return acceptSession(result);
  },
  async login(username: string, password: string) {
    await flushBeforeAccountChange();
    try {
      return acceptSession(await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }, false));
    } catch (error) {
      if ((error as Error & { status?: number }).status !== 401) throw error;
      const legacy = window.__SUDOKU_BOOTSTRAP.legacyUsers.find(user =>
        user.isGuest !== true && typeof user.username === 'string' &&
        user.username.normalize('NFKC').toLocaleLowerCase('en-US') === username.normalize('NFKC').trim().toLocaleLowerCase('en-US'));
      if (!legacy) throw error;
      const result = await request('/api/auth/migrate-login', {
        method: 'POST',
        body: JSON.stringify({ user: legacy, password, peakSave: localPeakSave(legacy.id) })
      }, false);
      const migrated = acceptSession(result);
      removeLegacyUser(String(legacy.id));
      return migrated;
    }
  },
  async guest(legacyUser?: Record<string, unknown> | null) {
    await flushBeforeAccountChange();
    const result = await request('/api/auth/guest', {
      method: 'POST',
      body: JSON.stringify({ user: legacyUser || undefined, peakSave: legacyUser ? localPeakSave(legacyUser.id) : null })
    }, false);
    const user = acceptSession(result);
    if (legacyUser && typeof legacyUser.id === 'string') removeLegacyUser(legacyUser.id);
    return user;
  },
  saveUser(user: Record<string, unknown>) {
    if (user.id !== activeUserId) return;
    if (!saving && !pendingProfile && confirmedProfiles.get(activeUserId) === profileSignature(user)) return;
    pendingProfile = JSON.parse(JSON.stringify(user)) as Record<string, unknown>;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = undefined; void flushProfile(); }, 180);
  },
  flushProfile,
  async changePassword(oldPassword: string, newPassword: string) {
    await flushBeforeAccountChange();
    const result = await request('/api/auth/password', {
      method: 'POST', body: JSON.stringify({ oldPassword, newPassword })
    });
    acceptSession(result);
    window.SudokuGame?.refreshConnection();
  },
  async logout() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = undefined; }
    await flushBeforeAccountChange();
    await request('/api/session', { method: 'DELETE' }).catch(() => undefined);
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(CURRENT_KEY);
    pendingProfile = undefined;
    activeUserId = '';
  },
  async getLeaderboard() {
    return (await request('/api/leaderboard', {}, false)).users || [];
  },
  async importLegacyFile(file: File) {
    if (file.size > 8 * 1024 * 1024) throw new Error('旧版数据文件过大，请按账号分别导出');
    let payload: { format?: string; users?: Record<string, unknown>[]; peakSaves?: Record<string, unknown> };
    try { payload = JSON.parse(await file.text()); }
    catch { throw new Error('无法读取数据，请选择旧版导出的 JSON 文件'); }
    if (!payload || payload.format !== 'sudoku-world-legacy' || !Array.isArray(payload.users)) throw new Error('这不是有效的数独世界备份文件');
    const users = payload.users.filter(user => user && typeof user === 'object' && typeof user.id === 'string' && typeof user.username === 'string');
    if (!users.length || users.length > 100) throw new Error('备份中没有可迁移的账号，或账号数量超过 100 个');
    const byId = new Map(window.__SUDOKU_BOOTSTRAP.legacyUsers.map(user => [String(user.id), user]));
    for (const user of users) {
      byId.set(String(user.id), user);
      if (payload.peakSaves && Object.hasOwn(payload.peakSaves, String(user.id))) importedPeakSaves.set(String(user.id), payload.peakSaves[String(user.id)]);
    }
    window.__SUDOKU_BOOTSTRAP.legacyUsers = [...byId.values()];
    return users.length;
  },
  getLegacyGuests() { return window.__SUDOKU_BOOTSTRAP.legacyUsers.filter(user => user.isGuest === true); },
  consumeLegacyUser(id: string) { removeLegacyUser(id); }
};

window.addEventListener('online', () => { void flushProfile(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) void flushProfile(); });
window.addEventListener('beforeunload', event => {
  if (pendingProfile || saving) { event.preventDefault(); event.returnValue = ''; }
});

export function readLegacyUsers() { return localUsers(); }
