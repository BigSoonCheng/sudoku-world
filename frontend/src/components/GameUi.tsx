import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { sudokuApi } from '../api';
import { sudokuUi, useUiState } from '../ui-store';

export function GameUi() {
  const state = useUiState();
  const target = document.getElementById('app');
  if (!target || state.view === 'none') return null;
  if (state.view === 'auth') return createPortal(<AuthPanel current={state.user} key="auth" />, target);
  if (state.view === 'password') return createPortal(<PasswordPanel key="password" />, target);
  if (state.view === 'settings') return createPortal(
    <div className="react-modal-mask" onClick={event => { if (event.target === event.currentTarget) sudokuUi.close(); }}>
      <section className="react-modal" role="dialog" aria-modal="true" aria-label="设置">
        <h2>⚙️ 设置</h2>
        <div className="settings-row"><div className="settings-label"><b>🎵 背景音乐</b><span>欢快、紧凑的轻旋律</span></div>
          <button className="btn sm" aria-pressed={state.music} onClick={() => window.SudokuGame.toggleMusic()}>{state.music ? '已开启' : '已关闭'}</button></div>
        <div className="settings-row"><div className="settings-label"><b>🔔 游戏音效</b><span>操作、提示与通关反馈</span></div>
          <button className="btn sm" aria-pressed={state.sound} onClick={() => window.SudokuGame.toggleSound()}>{state.sound ? '已开启' : '已关闭'}</button></div>
        <div className="settings-row"><div className="settings-label"><b>👤 当前账号</b><span>{state.user.username} · {state.user.isGuest ? '游客' : '注册账号'}</span></div></div>
        <div className="settings-actions">
          <button className="btn secondary" onClick={() => state.user.isGuest ? window.SudokuGame.showAuth() : sudokuUi.openPassword(state.user)}>{state.user.isGuest ? '注册 / 登录' : '修改密码'}</button>
          <button className="btn secondary" onClick={() => window.SudokuGame.showAuth()}>切换账号</button>
        </div>
        {import.meta.env.MODE !== 'cloudflare' && <MigrationImport />}
        <LogoutButton />
        <p className="settings-note">账号与游戏进度保存在游戏数据库中。音乐和音效偏好保存在本设备。</p>
        <button className="btn block" onClick={() => sudokuUi.close()}>完成</button>
      </section>
    </div>, target);
  const items = state.items;
  return createPortal(
    <section className="react-inventory" aria-label="我的道具">
      <div className="page-title"><button className="back-btn" onClick={() => window.SudokuGame.inventoryBack()}>‹ 返回</button><span>🎒 我的道具</span><span className="muted">共 {items.reduce((n, item) => n + item.quantity, 0)} 件</span></div>
      {items.length ? items.map(item => <article className="card shop-item" key={item.key}>
        <div className="shop-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: item.icon }} />
        <div className="shop-main"><b>{item.name}</b><p>{item.description}</p><span className="own">已拥有 ×{item.quantity}</span></div>
      </article>) : <div className="card"><div className="empty">背包里还没有道具</div></div>}
      <div className="card notice-card"><p>{items.length ? '道具可在道具对战中使用。' : '前往商城购买道具，准备好再来挑战吧。'}</p><button className="btn block" onClick={() => window.SudokuGame.openShop()}>🛒 前往商城</button></div>
    </section>, target);
}

function AuthPanel({ current }: { current: { username: string; isGuest: boolean } | null }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(action: 'login' | 'register' | 'guest') {
    setError('');
    if (action !== 'guest' && (!name.trim() || !password)) { setError('请输入昵称和密码'); return; }
    setBusy(true);
    try {
      const user = action === 'guest' ? await sudokuApi.guest()
        : action === 'register' ? await sudokuApi.register(name.trim(), password)
          : await sudokuApi.login(name.trim(), password);
      window.SudokuGame.acceptUser(user, action === 'register');
      sudokuUi.close();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="fullpage react-auth"><form className="auth-box" onSubmit={e => { e.preventDefault(); if (!busy) void submit('login'); }}>
    <div className="logo">🧩</div><h1>数独世界</h1><p className="muted">解开每一道谜题，慢慢长出属于你的世界</p>
    <input aria-label="昵称" autoFocus maxLength={12} autoComplete="username" placeholder="昵称（最长12个字符）" value={name} onChange={e => setName(e.target.value)} disabled={busy} />
    <input aria-label="密码" type="password" maxLength={256} autoComplete="current-password" placeholder="密码" value={password} onChange={e => setPassword(e.target.value)} disabled={busy} />
    <p className="err-text" role="alert">{error}</p>
    <button className="btn block" type="submit" disabled={busy}>{busy ? '正在处理…' : '登录'}</button>
    <button className="btn secondary block" type="button" disabled={busy} onClick={() => void submit('register')}>注册并开始</button>
    <button className="btn ghost block" type="button" disabled={busy} onClick={() => void submit('guest')}>以游客身份进入</button>
    {import.meta.env.MODE !== 'cloudflare' && <MigrationImport />}
    {current && <button className="link" type="button" disabled={busy} onClick={() => sudokuUi.close()}>← 返回当前账号</button>}
  </form></div>;
}

function PasswordPanel() {
  const [oldPassword, setOld] = useState(''), [nextPassword, setNext] = useState(''), [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function submit() {
    setError('');
    if (nextPassword !== confirm) { setError('两次输入的新密码不一致'); return; }
    if (nextPassword === oldPassword) { setError('新密码需要与当前密码不同'); return; }
    setBusy(true);
    try { await sudokuApi.changePassword(oldPassword, nextPassword); sudokuUi.close(); window.SudokuGame.toast('密码已更新'); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="react-modal-mask"><section className="react-modal" role="dialog" aria-modal="true" aria-label="修改密码">
    <h2>修改密码</h2><form className="settings-form" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <label htmlFor="password-old">当前密码</label><input id="password-old" type="password" autoComplete="current-password" maxLength={256} required value={oldPassword} onChange={e => setOld(e.target.value)} />
      <label htmlFor="password-new">新密码</label><input id="password-new" type="password" autoComplete="new-password" maxLength={256} required value={nextPassword} onChange={e => setNext(e.target.value)} />
      <label htmlFor="password-confirm">确认新密码</label><input id="password-confirm" type="password" autoComplete="new-password" maxLength={256} required value={confirm} onChange={e => setConfirm(e.target.value)} />
      <p className="err-text" role="alert">{error}</p><button className="btn block" disabled={busy}>{busy ? '正在保存…' : '保存新密码'}</button>
      <button className="btn ghost block" type="button" disabled={busy} onClick={() => sudokuUi.close()}>取消</button>
    </form>
  </section></div>;
}

function MigrationImport() {
  const file = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState('');
  const [guests, setGuests] = useState<Record<string, unknown>[]>([]);
  const [busy, setBusy] = useState(false);
  async function importFile(selected?: File) {
    if (!selected) return;
    try {
      const count = await sudokuApi.importLegacyFile(selected);
      const importedGuests = sudokuApi.getLegacyGuests();
      setGuests(importedGuests);
      setMessage('已读取 ' + count + ' 个旧账号。' + (importedGuests.length ? '注册账号请用旧昵称和密码登录；游客请在下方选择要迁移的进度。' : '请使用旧昵称和密码登录完成迁移。'));
    } catch (e) { setMessage((e as Error).message); }
  }
  async function migrateGuest(guest: Record<string, unknown>) {
    setBusy(true);
    try {
      const user = await sudokuApi.guest(guest);
      window.SudokuGame.acceptUser(user, false);
      sudokuUi.close();
    } catch (e) { setMessage((e as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="migration-import">
    <input ref={file} type="file" accept=".json,application/json" hidden onChange={e => void importFile(e.target.files?.[0])} />
    <button type="button" className="link" disabled={busy} onClick={() => file.current?.click()}>导入旧版游戏数据</button>
    {message && <p role="status" className="settings-note">{message}</p>}
    {guests.map(guest => <button type="button" className="link" disabled={busy} key={String(guest.id)} onClick={() => void migrateGuest(guest)}>迁移游客「{String(guest.username)}」的进度</button>)}
  </div>;
}

function LogoutButton() {
  const [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function logout() {
    setBusy(true);
    try { await window.SudokuGame.logout(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <div>
    {confirm ? <div className="logout-confirm"><p>退出前会先保存当前游戏进度。</p><button className="btn danger sm" disabled={busy} onClick={() => void logout()}>{busy ? '正在保存…' : '确认退出'}</button><button className="btn ghost sm" disabled={busy} onClick={() => setConfirm(false)}>取消</button></div>
      : <button className="link" style={{ color: 'var(--danger)' }} onClick={() => setConfirm(true)}>退出当前账号</button>}
    {error && <p className="err-text" role="alert">{error}</p>}
  </div>;
}

export function SaveStatus() {
  const [failure, setFailure] = useState('');
  const [invalid, setInvalid] = useState('');
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ state: string; message: string }>).detail;
      setFailure(detail.state === 'error' ? detail.message : '');
    };
    window.addEventListener('sudoku:save-status', listener);
    const expired = (event: Event) => setInvalid((event as CustomEvent<{ message: string }>).detail.message);
    window.addEventListener('sudoku:session-invalid', expired);
    return () => { window.removeEventListener('sudoku:save-status', listener); window.removeEventListener('sudoku:session-invalid', expired); };
  }, []);
  if (invalid) return <div className="react-modal-mask"><section className="react-modal" role="alertdialog" aria-modal="true" aria-label="账号状态"><h2>账号状态已更新</h2><p>{invalid}</p><button className="btn block" onClick={() => window.location.reload()}>返回登录</button></section></div>;
  return failure ? <div className="save-warning" role="alert"><span>{failure}</span><button onClick={() => void sudokuApi.flushProfile()}>重试</button><button onClick={() => window.location.reload()}>刷新</button></div> : null;
}
