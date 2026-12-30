'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');

const root = path.join(__dirname, '..');
const batch = path.join(root, '启动数独世界.bat');
const windows = process.platform === 'win32';

function launch(filename, cwd, env) {
  const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `""${filename}""`], {
    cwd, env: { ...process.env, SUDOKU_NO_BROWSER: '1', ...env },
    windowsHide: true, windowsVerbatimArguments: true, stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', data => { output += data.toString('utf8'); });
  child.stderr.on('data', data => { output += data.toString('utf8'); });
  const closed = new Promise((resolve, reject) => {
    child.once('close', resolve);
    child.once('error', reject);
  });
  return {
    child, closed, get output() { return output; },
    async stop() {
      if (child.exitCode === null) {
        await new Promise(resolve => execFile('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, resolve));
      }
      await closed;
    },
    async ready() {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error('Launcher timed out: ' + output)), 45000);
        const check = () => {
          const match = output.match(/http:\/\/localhost:(\d+)/);
          if (match) finish(null, 'http://127.0.0.1:' + match[1]);
        };
        const ended = code => finish(new Error('Launcher exited ' + code + ': ' + output));
        function finish(error, url) {
          clearTimeout(timer);
          child.stdout.off('data', check);
          child.off('close', ended);
          if (error) reject(error); else resolve(url);
        }
        child.stdout.on('data', check);
        child.once('close', ended);
        check();
      });
    }
  };
}

test('Windows launcher retains CRLF line endings without a BOM', () => {
  const bytes = fs.readFileSync(batch);
  assert.notEqual(bytes.subarray(0, 3).toString('hex'), 'efbbbf');
  const source = bytes.toString('utf8');
  assert.match(source, /\r\n/);
  assert.doesNotMatch(source, /(?<!\r)\n/);
});

test('real CMD launcher builds and serves the game from a Chinese path with spaces', { skip: !windows, timeout: 60000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '数独启动 测试 (临时)-'));
  const database = path.join(dir, 'data', 'launcher.sqlite');
  const service = launch(batch, dir, { PORT: '0', SUDOKU_DB_PATH: database, SUDOKU_STARTUP_LOG: path.join(dir, 'startup.log') });
  t.after(async () => { await service.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = await service.ready();
  assert.equal((await (await fetch(base + '/health')).json()).database, 'sqlite');
  assert.equal((await (await fetch(base + '/api/health')).json()).database, 'sqlite');
  const index = await fetch(base + '/');
  assert.equal(index.status, 200);
  const html = await index.text();
  const asset = html.match(/src="([^"]+\.js)"/);
  assert.ok(asset, 'built React entry exists');
  assert.equal((await fetch(base + asset[1])).status, 200);
  assert.equal(fs.existsSync(database), true);
  assert.doesNotMatch(service.output, /is not recognized|不是内部或外部命令/);
});

test('failed builds leave a visible error, a log and a failing exit code', { skip: !windows, timeout: 15000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '数独启动 失败 (临时)-'));
  fs.copyFileSync(batch, path.join(dir, path.basename(batch)));
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ private: true, scripts: { build: 'node -e "console.error(\"INTENTIONAL_BUILD_FAILURE\");process.exit(2)"' } }));
  const service = launch(path.join(dir, path.basename(batch)), os.tmpdir(), {});
  t.after(async () => { await service.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  assert.equal(await service.closed, 1);
  assert.match(service.output, /INTENTIONAL_BUILD_FAILURE/);
  assert.match(service.output, /启动失败/);
  assert.match(fs.readFileSync(path.join(dir, 'startup.log'), 'utf8'), /INTENTIONAL_BUILD_FAILURE/);
});

test('an occupied port reports the server error through the actual launcher', { skip: !windows, timeout: 60000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sudoku-port-test-'));
  const occupied = http.createServer();
  await new Promise(resolve => occupied.listen(0, '0.0.0.0', resolve));
  const service = launch(batch, os.tmpdir(), { PORT: String(occupied.address().port), SUDOKU_DB_PATH: path.join(dir, 'test.sqlite'), SUDOKU_STARTUP_LOG: path.join(dir, 'startup.log') });
  t.after(async () => {
    await service.stop();
    await new Promise(resolve => occupied.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  assert.equal(await service.closed, 1);
  assert.match(service.output, /EADDRINUSE/);
  assert.match(service.output, /启动失败/);
});
