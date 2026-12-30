'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const root = path.join(__dirname, '..');
const source = process.env.SUDOKU_DB_PATH || path.join(root, 'data', 'sudoku-world.sqlite');
const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = path.resolve(process.argv[2] || path.join(root, 'backups', 'sudoku-world-' + timestamp + '.sqlite'));

async function backup() {
  if (!fs.existsSync(source)) throw new Error('尚未找到游戏数据库，请先启动游戏服务或检查 SUDOKU_DB_PATH。');
  if (fs.existsSync(target)) throw new Error('备份目标已存在，请使用新的文件名。');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const database = new Database(source, { readonly: true, fileMustExist: true });
  try { await database.backup(target); }
  finally { database.close(); }
  const saved = new Database(target, { readonly: true, fileMustExist: true });
  try {
    if (saved.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('备份校验未通过，请保留原始数据库。');
  } finally { saved.close(); }
  process.stdout.write('数据库已备份并通过完整性校验：\n' + target + '\n');
}

backup().catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
