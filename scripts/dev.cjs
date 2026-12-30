'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const root = path.join(__dirname, '..');
const children = [
  spawn(process.execPath, ['--watch', 'server.js'], { cwd: root, stdio: 'inherit' }),
  spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'frontend/vite.config.mts'], { cwd: root, stdio: 'inherit' })
];
let closing = false;
function stop(code = 0) {
  if (closing) return;
  closing = true;
  children.forEach(child => child.kill());
  process.exitCode = code;
}
for (const child of children) {
  child.on('error', error => { process.stderr.write(error.message + '\n'); stop(1); });
  child.on('exit', code => { if (!closing) stop(code || 0); });
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
