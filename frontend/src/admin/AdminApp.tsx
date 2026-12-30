import { useEffect, useRef, useState } from 'react';
import './admin.css';

type Identity = { id: string; username: string };
type Item = { key: string; name: string; icon: string };
type User = { id: string; username: string; isGuest: boolean; isDisabled: boolean; disabledReason: string; createdAt: string; updatedAt: string; version: number; coins: number; totalScore: number; gamesPlayed: number; wins: number; rating: number; items: Record<string, number> };
type UsersResult = { users: User[]; total: number; page: number; pageSize: number; summary: { total: number; active: number; disabled: number; registered: number } };
type Audit = { id: number; adminName: string; userId: string; username: string; action: string; detail: { reason?: string; operation?: 'grant' | 'revoke'; amount?: number; unit?: string; itemName?: string; before?: string | number | boolean; after?: string | number | boolean }; createdAt: string };
type AuditResult = { records: Audit[]; total: number; page: number; pageSize: number };
type Session = { admin: Identity; catalog: Item[]; token?: string };
type Operation = { action: string; body: Record<string, unknown>; description: string; label: string; user: User };
const KEY = 'sudoku_world_admin_session';
const units: Record<string, { label: string; factor: number }> = { copper: { label: '铜板', factor: 1 }, silver: { label: '银币', factor: 100 }, gold: { label: '金币', factor: 10000 } };
const money = (n: number) => Math.floor(n / 10000).toLocaleString() + ' 金 ' + Math.floor(n % 10000 / 100) + ' 银 ' + n % 100 + ' 铜';
const date = (value: string) => new Date(value.replace(' ', 'T') + (value.endsWith('Z') ? '' : 'Z')).toLocaleString('zh-CN', { hour12: false });
async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers), token = sessionStorage.getItem(KEY);
  if (token) headers.set('Authorization', 'Bearer ' + token);
  if (init.body) headers.set('Content-Type', 'application/json');
  const response = await fetch('/api/admin' + path, { ...init, headers, cache: 'no-store', signal: AbortSignal.timeout(15000) });
  const body = await response.json();
  if (!response.ok) {
    if (response.status === 401 && token && path !== '/login') { sessionStorage.removeItem(KEY); window.dispatchEvent(new Event('admin:expired')); }
    throw new Error(body.error || '操作失败，请稍后重试');
  }
  return body as T;
}

export default function AdminApp() {
  const [boot, setBoot] = useState<{ initialized: boolean; canSetup: boolean; setupMode?: string } | null>(null);
  const [identity, setIdentity] = useState<Identity | null>(null), [catalog, setCatalog] = useState<Item[]>([]);
  const [ready, setReady] = useState(false), [error, setError] = useState('');
  async function start() {
    setReady(false); setError('');
    try {
      setBoot(await api('/bootstrap'));
      if (sessionStorage.getItem(KEY)) {
        try { const s = await api<Session>('/session'); setIdentity(s.admin); setCatalog(s.catalog); } catch (e) { if (sessionStorage.getItem(KEY)) throw e; }
      }
    } catch (e) { setError((e as Error).message); }
    finally { setReady(true); }
  }
  useEffect(() => { void start(); const expired = () => { setIdentity(null); setError('管理会话已过期，请重新登录'); }; window.addEventListener('admin:expired', expired); return () => window.removeEventListener('admin:expired', expired); }, []);
  function accept(s: Session) { if (s.token) sessionStorage.setItem(KEY, s.token); setIdentity(s.admin); setCatalog(s.catalog); setBoot({ initialized: true, canSetup: true }); setError(''); }
  async function logout() { try { await api('/session', { method: 'DELETE' }); } catch { /* Local logout remains available if the service is offline. */ } sessionStorage.removeItem(KEY); setIdentity(null); }
  if (!ready) return <div className="admin-loading" role="status">正在连接管理后台…</div>;
  if (!boot) return <div className="admin-login"><div className="admin-auth-card"><h1>数独世界管理后台</h1><p role="alert">{error}</p><button onClick={() => void start()}>重新连接</button></div></div>;
  if (!identity) return <Auth setup={!boot.initialized} canSetup={boot.canSetup} cloud={boot.setupMode === 'cloudflare'} accept={accept} initialError={error} />;
  return <Dashboard identity={identity} catalog={catalog} logout={logout} />;
}

function Auth({ setup, canSetup, cloud, accept, initialError }: { setup: boolean; canSetup: boolean; cloud: boolean; accept: (s: Session) => void; initialError: string }) {
  const [username, setUsername] = useState(''), [password, setPassword] = useState(''), [confirm, setConfirm] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(initialError);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError('');
    if (setup && password !== confirm) { setError('两次输入的密码不一致'); return; }
    setBusy(true);
    try { accept(await api<Session>(setup ? '/setup' : '/login', { method: 'POST', headers: setup && cloud ? { 'X-Admin-Setup-Key': setupKey.trim() } : undefined, body: JSON.stringify({ username, password }) })); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <main className="admin-login"><section className="admin-auth-card">
    <div className="admin-brand-mark" aria-hidden="true">▦</div><p className="admin-eyebrow">SUDOKU WORLD · ADMIN</p>
    <h1>{setup ? '创建首位管理员' : '欢迎回来'}</h1><p className="admin-muted">{setup ? '为数独世界设置独立的管理账号。' : '登录数独世界管理后台，管理用户与游戏资产。'}</p>
    {setup && !canSetup ? <p className="admin-notice">{cloud ? '尚未配置后台初始化密钥，请先完成部署配置。' : '请在运行游戏服务的电脑上，使用 localhost 地址创建首位管理员。'}</p> : <form onSubmit={event => void submit(event)}>
      {setup && cloud && <label>初始化密钥<input type="password" autoComplete="off" required maxLength={256} value={setupKey} disabled={busy} onChange={e => setSetupKey(e.target.value)} placeholder="输入部署时保存的初始化密钥" /><span className="admin-muted">仅首次创建管理员时需要，请妥善保管。</span></label>}
      <label>管理员账号<input autoFocus autoComplete="username" maxLength={32} required value={username} disabled={busy} onChange={e => setUsername(e.target.value)} placeholder="输入管理员账号" /></label>
      <label>管理员密码<input type="password" autoComplete={setup ? 'new-password' : 'current-password'} minLength={8} maxLength={128} required value={password} disabled={busy} onChange={e => setPassword(e.target.value)} placeholder="至少 8 个字符" /></label>
      {setup && <label>确认管理员密码<input type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirm} disabled={busy} onChange={e => setConfirm(e.target.value)} placeholder="再次输入密码" /></label>}
      {error && <p className="admin-error" role="alert">{error}</p>}<button className="admin-primary admin-wide" disabled={busy}>{busy ? '正在处理…' : setup ? '创建并进入后台' : '登录管理后台'}</button>
    </form>}
    <p className="admin-footnote">管理员账号与游戏账号独立，不会自动授予普通玩家管理权限。</p><a className="admin-text-link" href="/">← 返回游戏</a>
  </section></main>;
}

function Dashboard({ identity, catalog, logout }: { identity: Identity; catalog: Item[]; logout: () => Promise<void> }) {
  const [view, setView] = useState<'users' | 'audit'>('users'), [result, setResult] = useState<UsersResult | null>(null);
  const [search, setSearch] = useState(''), [status, setStatus] = useState('all'), [query, setQuery] = useState({ search: '', status: 'all', page: 1 });
  const [selected, setSelected] = useState<User | null>(null), [tab, setTab] = useState('profile');
  const [audit, setAudit] = useState<AuditResult | null>(null), [auditPage, setAuditPage] = useState(1);
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(false), [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [operation, setOperation] = useState<Operation | null>(null);
  const loadId = useRef(0), detailId = useRef(0);
  async function load() {
    const id = ++loadId.current; setLoading(true);
    try { const data = await api<UsersResult>('/users?' + new URLSearchParams({ ...query, page: String(query.page) })); if (id === loadId.current) setResult(data); }
    catch (e) { if (id === loadId.current) setError((e as Error).message); }
    finally { if (id === loadId.current) setLoading(false); }
  }
  async function loadAudit() { try { setAudit(await api<AuditResult>('/audit?page=' + auditPage)); } catch (e) { setError((e as Error).message); } }
  useEffect(() => { void load(); }, [query]);
  useEffect(() => { if (view === 'audit') void loadAudit(); }, [view, auditPage]);
  async function choose(user: User, reset = true) {
    const id = ++detailId.current; setDetailLoading(true); setError('');
    if (reset) { setSelected(null); setTab('profile'); }
    try { const data = await api<{ user: User }>('/users/' + encodeURIComponent(user.id)); if (id === detailId.current) setSelected(data.user); }
    catch (e) { if (id === detailId.current) setError((e as Error).message); }
    finally { if (id === detailId.current) setDetailLoading(false); }
  }
  function prepare(action: string, body: Record<string, unknown>, description: string, label: string) {
    if (!selected) return; setError(''); setMessage(''); setOperation({ action, body, description, label, user: selected });
  }
  async function execute() {
    if (!operation || busy) return; setBusy(true); setError('');
    try {
      const data = await api<{ user: User; message: string }>('/users/' + encodeURIComponent(operation.user.id) + '/' + operation.action, { method: 'POST', body: JSON.stringify({ ...operation.body, version: operation.user.version }) });
      setSelected(data.user); setMessage(operation.label + '成功。' + (operation.action === 'status' ? data.user.isDisabled ? '账号已停用，现有登录与对战连接已撤销。' : '用户可以重新登录。' : '用户刷新或重新登录游戏后即可看到更新。'));
      setOperation(null); await load();
    } catch (e) { setOperation(null); setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const summary = result?.summary;
  return <div className="admin-layout">
    <aside className="admin-sidebar"><a className="admin-brand" href="/admin.html"><span className="admin-brand-mark">▦</span><span>数独世界<small>管理后台</small></span></a>
      <p className="admin-nav-label">工作空间</p><nav aria-label="管理导航"><button className={view === 'users' ? 'active' : ''} onClick={() => setView('users')}>◉ <span>用户管理</span></button><button className={view === 'audit' ? 'active' : ''} onClick={() => setView('audit')}>≡ <span>操作记录</span></button></nav>
      <div className="admin-sidebar-bottom"><a href="/" target="_blank" rel="noopener noreferrer">↗ 打开游戏</a><div className="admin-identity"><span className="admin-avatar">{identity.username.slice(0, 1)}</span><div><b>{identity.username}</b><small>管理员</small></div></div><button className="admin-logout" onClick={() => void logout()}>退出管理后台</button></div>
    </aside>
    <main className="admin-main"><header className="admin-page-header"><div><p className="admin-eyebrow">SUDOKU WORLD / {view === 'users' ? 'USERS' : 'ACTIVITY'}</p><h1>{view === 'users' ? '用户管理' : '操作记录'}</h1><p className="admin-muted">{view === 'users' ? '查看用户资料，管理账号状态，发放或收回货币与道具。' : '每一次账号调整、赠送与收回都有据可查。'}</p></div><button disabled={loading || busy} onClick={() => { setError(''); void load(); if (selected) void choose(selected, false); if (view === 'audit') void loadAudit(); }}>↻ 刷新</button></header>
      {error && <div className="admin-banner admin-error" role="alert">{error}</div>}{message && <div className="admin-banner admin-success" role="status">{message}</div>}
      <section className="admin-stats" aria-label="用户概况">{[['全部用户', summary?.total, '◉'], ['正常账号', summary?.active, '✓'], ['已禁用', summary?.disabled, '⊘'], ['注册账号', summary?.registered, '♙']].map(([name, value, icon]) => <article key={name}><span className="admin-stat-icon">{icon}</span><div><p>{name}</p><b>{typeof value === 'number' ? value.toLocaleString() : '—'}</b></div></article>)}</section>
      {view === 'users' ? <div className="admin-workspace"><section className="admin-panel admin-user-list" aria-label="用户列表"><div className="admin-panel-title"><h2>用户列表</h2><span>{result?.total ?? 0} 位用户</span></div>
        <form className="admin-filters" onSubmit={e => { e.preventDefault(); setError(''); setQuery({ search, status, page: 1 }); }}><input aria-label="搜索用户" placeholder="搜索昵称或用户 ID" maxLength={80} value={search} onChange={e => setSearch(e.target.value)} /><select aria-label="筛选账号状态" value={status} onChange={e => setStatus(e.target.value)}><option value="all">全部状态</option><option value="active">正常</option><option value="disabled">已禁用</option></select><button className="admin-primary" disabled={loading}>查询</button></form>
        <div className="admin-table-scroll"><table><thead><tr><th>用户</th><th>状态</th><th>余额</th><th>注册时间</th><th><span className="admin-sr-only">操作</span></th></tr></thead><tbody>{result?.users.map(user => <tr key={user.id} className={selected?.id === user.id ? 'selected' : ''}><td><b>{user.username}</b><small>{user.isGuest ? '游客' : '注册账号'}</small></td><td><Status user={user} /></td><td className="admin-nowrap">{money(user.coins)}</td><td className="admin-nowrap admin-muted">{date(user.createdAt)}</td><td><button className="admin-small-button" disabled={busy} aria-label={'管理用户 ' + user.username} onClick={() => void choose(user)}>管理</button></td></tr>)}</tbody></table></div>
        {!result?.users.length && <p className="admin-empty">{loading ? '正在加载用户…' : '没有找到符合条件的用户'}</p>}<Pager page={query.page} total={result?.total || 0} disabled={loading} change={page => setQuery({ ...query, page })} />
      </section><section className="admin-panel admin-detail" aria-label="用户详情">
        {detailLoading ? <div className="admin-empty">正在读取最新资料…</div> : !selected ? <div className="admin-detail-empty"><span>♙</span><h2>选择一位用户</h2><p>点击列表中的「管理」，查看资料并进行操作。</p></div> : <><div className="admin-detail-heading"><div className="admin-avatar">{selected.username.slice(0, 1)}</div><div><h2>{selected.username}</h2><Status user={selected} /></div><button className="admin-icon-button" aria-label="刷新用户资料" disabled={busy} onClick={() => void choose(selected, false)}>↻</button></div><p className="admin-user-id">{selected.id}</p>
          <div className="admin-detail-tabs" role="tablist" aria-label="用户管理操作">{[['profile', '资料'], ['currency', '货币管理'], ['items', '道具管理'], ['status', '账号状态']].map(([key, label]) => <button role="tab" aria-selected={tab === key} key={key} onClick={() => setTab(key)} disabled={busy}>{label}</button>)}</div>
          <UserForm key={selected.id + ':' + tab + ':' + selected.version} user={selected} tab={tab} catalog={catalog} prepare={prepare} busy={busy} />
        </>}
      </section></div> : <section className="admin-panel" aria-label="管理操作记录"><div className="admin-panel-title"><h2>最近操作</h2><span>{audit?.total || 0} 条记录</span></div><div className="admin-table-scroll"><table><thead><tr><th>时间 / 管理员</th><th>用户</th><th>操作</th><th>明细</th><th>说明</th></tr></thead><tbody>{audit?.records.map(record => <tr key={record.id}><td className="admin-nowrap">{date(record.createdAt)}<small>{record.adminName}</small></td><td><b>{record.username}</b></td><td>{actionName(record)}</td><td>{auditDetail(record)}</td><td>{record.detail.reason || '—'}</td></tr>)}</tbody></table></div>{!audit?.records.length && <p className="admin-empty">还没有管理操作记录</p>}<Pager page={auditPage} total={audit?.total || 0} change={setAuditPage} /></section>}
      <footer className="admin-footer">数独世界管理后台 · 数据与游戏共用同一数据库 · 100 铜 = 1 银 · 100 银 = 1 金</footer>
    </main>
    {operation && <div className="admin-modal-mask"><section className="admin-confirm" role="alertdialog" aria-modal="true" aria-labelledby="admin-confirm-title"><p className="admin-eyebrow">确认管理操作</p><h2 id="admin-confirm-title">{operation.label}</h2><p>用户：<b>{operation.user.username}</b></p><p>{operation.description}</p>{!!operation.body.reason && <p className="admin-muted">说明：{String(operation.body.reason)}</p>}<div className="admin-confirm-actions"><button disabled={busy} onClick={() => setOperation(null)}>取消</button><button className={(operation.action === 'status' && operation.body.disabled) || operation.body.operation === 'revoke' ? 'admin-danger' : 'admin-primary'} disabled={busy} onClick={() => void execute()}>{busy ? '正在保存…' : '确认' + operation.label}</button></div></section></div>}
  </div>;
}

function Status({ user }: { user: User }) { return <span className={'admin-status ' + (user.isDisabled ? 'disabled' : 'enabled')}>{user.isDisabled ? '已禁用' : '正常'}</span>; }
function Pager({ page, total, change, disabled = false }: { page: number; total: number; change: (page: number) => void; disabled?: boolean }) { const pages = Math.max(1, Math.ceil(total / 20)); return <div className="admin-pager"><span>第 {page} / {pages} 页 · 共 {total} 条</span><div><button aria-label="上一页" disabled={disabled || page <= 1} onClick={() => change(page - 1)}>←</button><button aria-label="下一页" disabled={disabled || page >= pages} onClick={() => change(page + 1)}>→</button></div></div>; }
type Prepare = (action: string, body: Record<string, unknown>, description: string, label: string) => void;
function UserForm({ user, tab, catalog, prepare, busy }: { user: User; tab: string; catalog: Item[]; prepare: Prepare; busy: boolean }) {
  const [amount, setAmount] = useState('1'), [unit, setUnit] = useState('copper'), [item, setItem] = useState(catalog[0]?.key || 'hint'), [reason, setReason] = useState(''), [name, setName] = useState(user.username);
  const [assetOperation, setAssetOperation] = useState('grant');
  const revoke = assetOperation === 'revoke', quantity = Number(amount);
  const note = <label>操作说明{tab === 'status' && !user.isDisabled ? '（必填）' : '（可选）'}<textarea maxLength={200} required={tab === 'status' && !user.isDisabled} value={reason} onChange={e => setReason(e.target.value)} placeholder="填写发放、收回或调整原因，便于日后核对" rows={3} /></label>;
  if (tab === 'profile') return <div className="admin-detail-body"><div className="admin-balance"><span>当前余额</span><b>{money(user.coins)}</b><small>合计 {user.coins.toLocaleString()} 铜板</small></div><div className="admin-mini-stats"><div><span>总积分</span><b>{user.totalScore.toLocaleString()}</b></div><div><span>对战总局数</span><b>{user.gamesPlayed}</b></div><div><span>胜场</span><b>{user.wins}</b></div></div><h3>已拥有的道具</h3><div className="admin-inventory">{catalog.map(i => <div key={i.key}><span>{i.icon} {i.name}</span><b>× {user.items[i.key] || 0}</b></div>)}</div><p className="admin-footnote">注册于 {date(user.createdAt)}<br />更新于 {date(user.updatedAt)}</p>{!user.isGuest && <form onSubmit={e => { e.preventDefault(); prepare('profile', { username: name, reason }, '将昵称“' + user.username + '”修改为“' + name + '”。', '修改昵称'); }}><label>用户昵称<input maxLength={12} required value={name} onChange={e => setName(e.target.value)} /></label>{note}<button className="admin-wide" disabled={busy || name.trim() === user.username}>保存昵称</button></form>}</div>;
  if (tab === 'currency') {
    const label = revoke ? '收回货币' : '发放货币', copper = quantity * units[unit].factor;
    const after = user.coins + (revoke ? -copper : copper);
    const max = revoke ? Math.min(100000000, Math.floor(user.coins / units[unit].factor)) : 100000000;
    const valid = Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= max && after <= 1000000000000;
    return <form className="admin-detail-body" onSubmit={e => {
      e.preventDefault(); if (!valid || busy) return;
      prepare('currency', { operation: assetOperation, amount: quantity, unit, reason },
        (revoke ? '收回 ' : '发放 ') + amount + ' ' + units[unit].label + '，折合 ' + copper.toLocaleString() + ' 铜板。余额：' + money(user.coins) + ' → ' + money(after) + '。', label);
    }}>
      <h3>管理用户货币</h3><p className="admin-muted">当前：{money(user.coins)}</p>
      <label>货币操作<select aria-label="货币操作" value={assetOperation} onChange={e => { setAssetOperation(e.target.value); setAmount('1'); }}><option value="grant">发放货币</option><option value="revoke">收回货币</option></select></label>
      <label>货币单位<select aria-label="货币单位" value={unit} onChange={e => setUnit(e.target.value)}>{Object.entries(units).map(([key, value]) => <option value={key} key={key}>{value.label}</option>)}</select></label>
      <label>{revoke ? '收回数量' : '发放数量'}<input type="number" min={1} max={max} step={1} required value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <div className={'admin-notice' + (revoke ? ' admin-warning' : '')}>本次{revoke ? '减少' : '增加'} <b>{(copper || 0).toLocaleString()}</b> 铜板<br />{valid ? <>调整后余额：<b>{money(after)}</b></> : <span>{revoke && copper > user.coins ? '余额不足，请减少数量或切换货币单位。' : '请输入有效数量，且调整后余额不能超过上限。'}</span>}<br /><small>100 铜 = 1 银，100 银 = 1 金</small></div>
      {note}<button className={(revoke ? 'admin-danger' : 'admin-primary') + ' admin-wide'} disabled={busy || !valid}>{label}</button>
      <p className="admin-footnote">调整后直接保存到数据库并记录明细，用户刷新游戏即可查看。</p>
    </form>;
  }
  if (tab === 'items') {
    const label = revoke ? '收回道具' : '赠送道具', before = user.items[item] || 0;
    const after = before + (revoke ? -quantity : quantity);
    const max = revoke ? Math.min(1000000, before) : 1000000;
    const valid = Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= max && after <= 1000000000;
    return <form className="admin-detail-body" onSubmit={e => {
      e.preventDefault(); if (!valid || busy) return;
      prepare('items', { operation: assetOperation, item, amount: quantity, reason },
        (revoke ? '收回 ' : '赠送 ') + (catalog.find(i => i.key === item)?.name || '') + ' ×' + amount + '。背包数量：' + before + ' → ' + after + ' 件。', label);
    }}>
      <h3>管理用户道具</h3>
      <label>道具操作<select aria-label="道具操作" value={assetOperation} onChange={e => { setAssetOperation(e.target.value); setAmount('1'); }}><option value="grant">赠送道具</option><option value="revoke">收回道具</option></select></label>
      <label>{revoke ? '收回道具' : '赠送道具'}<select aria-label={label} value={item} onChange={e => setItem(e.target.value)}>{catalog.map(i => <option value={i.key} key={i.key}>{i.icon} {i.name}</option>)}</select></label>
      <p className="admin-muted">用户当前拥有：{before} 件</p>
      <label>{revoke ? '收回数量' : '赠送数量'}<input type="number" min={1} max={max} step={1} required value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <div className={'admin-notice' + (revoke ? ' admin-warning' : '')}>{valid ? <>调整后拥有：<b>{after}</b> 件</> : <span>{revoke && quantity > before ? '道具数量不足，请减少数量或选择其他道具。' : '请输入有效数量，且调整后道具数量不能超过上限。'}</span>}</div>
      {note}<button className={(revoke ? 'admin-danger' : 'admin-primary') + ' admin-wide'} disabled={busy || !valid}>{label}</button>
      <p className="admin-footnote">用户刷新游戏后，可在「我的 → 我的道具」中查看。每次赠送与收回均记录明细。</p>
    </form>;
  }
  return <form className="admin-detail-body" onSubmit={e => { e.preventDefault(); prepare('status', { disabled: !user.isDisabled, reason }, user.isDisabled ? '恢复后，用户可以使用原密码重新登录，游戏资料会保留。' : '禁用后将立即撤销该用户的登录与对战连接，禁止再次登录。游戏资料会保留。', user.isDisabled ? '恢复账号' : '禁用账号'); }}><h3>账号状态</h3><div className={'admin-notice ' + (user.isDisabled ? 'admin-warning' : '')}><Status user={user} /><p>{user.isDisabled ? '此账号目前无法登录游戏。' : '此账号可以正常登录和游玩。'}</p>{user.disabledReason && <p>禁用原因：{user.disabledReason}</p>}</div>{note}<button className={(user.isDisabled ? 'admin-primary' : 'admin-danger') + ' admin-wide'} disabled={busy}>{user.isDisabled ? '恢复账号' : '禁用账号'}</button><p className="admin-footnote">禁用不会删除用户资料，恢复后可继续使用。</p></form>;
}
function actionName(record: Audit) { return ({ currency: record.detail.operation === 'revoke' ? '收回货币' : '发放货币', items: record.detail.operation === 'revoke' ? '收回道具' : '赠送道具', profile: '修改昵称', status: record.detail.after ? '禁用账号' : '恢复账号' } as Record<string, string>)[record.action] || record.action; }
function auditDetail(record: Audit) { const d = record.detail, sign = d.operation === 'revoke' ? '−' : '+'; if (record.action === 'currency') return sign + d.amount + ' ' + (units[d.unit || '']?.label || '') + '（' + d.before + ' → ' + d.after + ' 铜）'; if (record.action === 'items') return d.itemName + ' ' + sign + d.amount + '（' + d.before + ' → ' + d.after + '）'; if (record.action === 'profile') return String(d.before) + ' → ' + d.after; return d.after ? '已撤销登录会话' : '已恢复登录权限'; }
