'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const root = path.join(__dirname, '..', '..');

async function startServer(filename) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: '0', SUDOKU_DB_PATH: filename },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  let output = '';
  const base = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Test server startup timed out: ' + output)); }, 10000);
    child.once('error', error => { clearTimeout(timeout); reject(error); });
    child.once('exit', code => { clearTimeout(timeout); reject(new Error('Test server exited ' + code + ': ' + output)); });
    child.stderr.on('data', data => { output += data.toString(); });
    child.stdout.on('data', data => {
      output += data.toString();
      const match = output.match(/http:\/\/localhost:(\d+)/);
      if (match) { clearTimeout(timeout); resolve('http://127.0.0.1:' + match[1]); }
    });
  });
  return {
    base,
    async stop() {
      if (child.exitCode !== null) return;
      await new Promise(resolve => {
        const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
        child.once('exit', () => { clearTimeout(timeout); resolve(); });
        child.kill();
      });
    }
  };
}

function connectSocket(base, token) {
  const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws', token ? ['sudoku-world', 'auth.' + token] : ['sudoku-world']);
  const inbox = [], waiters = [];
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const index = waiters.findIndex(waiter => waiter.type === message.t);
    if (index >= 0) { const [waiter] = waiters.splice(index, 1); clearTimeout(waiter.timeout); waiter.resolve(message); }
    else inbox.push(message);
  });
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('WebSocket authentication failed')), { once: true });
  });
  return {
    ws, ready,
    send(message) { ws.send(JSON.stringify(message)); },
    next(type, duration = 4000) {
      const index = inbox.findIndex(message => message.t === type);
      if (index >= 0) return Promise.resolve(inbox.splice(index, 1)[0]);
      return new Promise((resolve, reject) => {
        const waiter = { type, resolve, timeout: undefined };
        waiter.timeout = setTimeout(() => { const i = waiters.indexOf(waiter); if (i >= 0) waiters.splice(i, 1); reject(new Error('Missing WebSocket message: ' + type)); }, duration);
        waiters.push(waiter);
      });
    }
  };
}

module.exports = { startServer, connectSocket };
