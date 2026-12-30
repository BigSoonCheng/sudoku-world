'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const shared = require('./store.cjs');

class GameDatabase extends shared.GameStore {
  constructor(filename = process.env.SUDOKU_DB_PATH || path.join(__dirname, '..', 'data', 'sudoku-world.sqlite')) {
    if (filename !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
    const db = new Database(filename);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    super(db);
  }
}
module.exports = { ...shared, GameDatabase };
