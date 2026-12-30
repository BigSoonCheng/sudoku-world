'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const privateDir = path.join(root, '.cloudflare');
const configPath = path.join(root, 'wrangler.jsonc');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
fs.mkdirSync(privateDir, { recursive: true });
// Select a new name once, so first publish cannot replace an unrelated Worker.
if (config.name === 'sudoku-world') {
  config.name = 'sudoku-world-' + crypto.randomBytes(3).toString('hex');
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');
}
const secretPath = path.join(privateDir, 'secrets.json');
// A restored source checkout can lack its private setup key. Ordinary updates
// keep the existing cloud secret instead of silently generating a replacement.
if (!fs.existsSync(secretPath) && !fs.existsSync(path.join(privateDir, 'deployment.json'))) fs.writeFileSync(secretPath, JSON.stringify({ ADMIN_SETUP_KEY: crypto.randomBytes(32).toString('base64url') }, null, 2) + '\n', { mode: 0o600 });
const wrangler = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const args = [wrangler, 'deploy', ...(fs.existsSync(secretPath) ? ['--secrets-file', secretPath] : []), '--strict'];
const result = spawnSync(process.execPath, args, {
  cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024
});
process.stdout.write(result.stdout || '');
process.stderr.write(result.stderr || '');
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
const url = result.stdout.match(/https:\/\/[a-z0-9.-]+\.workers\.dev\b/i)?.[0];
if (!url) throw new Error('发布完成，但未识别到访问网址，请查看上方发布结果。');
const info = { name: config.name, url, adminUrl: url + '/admin.html', deployedAt: new Date().toISOString(), version: result.stdout.match(/Current Version ID:\s*([^\s]+)/)?.[1] || null };
fs.writeFileSync(path.join(privateDir, 'deployment.json'), JSON.stringify(info, null, 2) + '\n');
console.log('访问网址已保存到 .cloudflare/deployment.json');
