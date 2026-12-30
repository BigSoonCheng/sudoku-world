'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dir = path.join(__dirname, '..', '.cloudflare');
async function main() {
  const deployment = JSON.parse(fs.readFileSync(path.join(dir, 'deployment.json'), 'utf8'));
  const secret = JSON.parse(fs.readFileSync(path.join(dir, 'secrets.json'), 'utf8')).ADMIN_SETUP_KEY;
  const boot = await fetch(deployment.url + '/api/admin/bootstrap');
  if (!boot.ok) throw new Error('无法连接线上后台：' + boot.status);
  const state = await boot.json();
  if (!state.initialized) {
    const filename = path.join(dir, 'admin-credentials.json');
    const credentials = fs.existsSync(filename) ? JSON.parse(fs.readFileSync(filename, 'utf8')) : { username: 'admin', password: crypto.randomBytes(24).toString('base64url') };
    // Keep credentials locally before the network call so an interrupted call can be retried.
    if (!fs.existsSync(filename)) fs.writeFileSync(filename, JSON.stringify(credentials, null, 2) + '\n', { mode: 0o600 });
    const response = await fetch(deployment.url + '/api/admin/setup', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Setup-Key': secret }, body: JSON.stringify(credentials) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '管理员创建失败');
    await fetch(deployment.url + '/api/admin/session', { method: 'DELETE', headers: { Authorization: 'Bearer ' + data.token } });
  }
  const credentialsPath = path.join(dir, 'admin-credentials.json');
  const credentials = fs.existsSync(credentialsPath) ? JSON.parse(fs.readFileSync(credentialsPath, 'utf8')) : null;
  if (!credentials) throw new Error('已有管理员，请使用已有账号登录。');
  const login = await fetch(deployment.url + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials) });
  const session = await login.json();
  if (!login.ok) throw new Error(session.error || '无法验证后台登录');
  const users = await fetch(deployment.url + '/api/admin/users', { headers: { Authorization: 'Bearer ' + session.token } });
  const summary = await users.json();
  if (!users.ok) throw new Error(summary.error || '无法验证用户管理');
  await fetch(deployment.url + '/api/admin/session', { method: 'DELETE', headers: { Authorization: 'Bearer ' + session.token } });
  const note = [
    '数独世界 · Cloudflare 部署信息', '',
    '游戏：' + deployment.url,
    '管理后台：' + deployment.adminUrl, '',
    '管理员账号：' + credentials.username,
    '管理员密码：' + credentials.password, '',
    '这是全新开服，未迁移本机账号与数据。',
    '请妥善保管本文件。不要将 .cloudflare、.wrangler、数据库或密码上传到公开仓库。',
    '后续更新：在项目目录运行 npm run cf:deploy。',
    '管理员、玩家及对战数据位于 Cloudflare Durable Objects 持久化 SQLite 中。',
    '不要删除 SUDOKU_WORLD、SudokuWorld 类或更改 world-v1 名称来进行普通更新。',
    '本机 data/sudoku-world.sqlite 仍是原来的本地游戏数据库，与线上独立。', '',
    '当前为测试运行版本，金币、奖励和成绩的服务端校验尚待完善。',
    '本机直连 workers.dev 存在解析与连接异常；通过现有网络代理实测访问正常。',
    '部署与更新说明见项目目录 README.md。', ''
  ].join('\n');
  fs.writeFileSync(path.join(dir, '部署信息与后台账号.txt'), note, { mode: 0o600 });
  console.log('线上管理员已创建并验证；当前用户数：' + summary.summary.total);
  console.log('后台账号已保存到 .cloudflare/部署信息与后台账号.txt（未在日志中输出密码）');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
