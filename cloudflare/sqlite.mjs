// Adapt the existing synchronous data store to Cloudflare's persistent SQLite.
export class CloudflareSQLite {
  constructor(storage) { this.storage = storage; this.sql = storage.sql; }
  execute(query, bindings = []) {
    try { return this.sql.exec(query, ...bindings); }
    catch (error) {
      if (/UNIQUE constraint|PRIMARY KEY constraint/.test(error.message)) error.code = 'SQLITE_CONSTRAINT_UNIQUE';
      throw error;
    }
  }
  exec(query) { this.execute(query).toArray(); }
  prepare(query) {
    const execute = args => {
      let sql = query, values = args;
      if (args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0])) {
        values = [];
        sql = query.replace(/@([a-zA-Z_][a-zA-Z_0-9]*)/g, (_match, key) => {
          if (!Object.hasOwn(args[0], key)) throw new Error('Missing SQL parameter: ' + key);
          values.push(args[0][key]); return '?';
        });
      }
      return this.execute(sql, values);
    };
    return {
      all: (...args) => execute(args).toArray(),
      get: (...args) => execute(args).toArray()[0],
      run: (...args) => {
        execute(args).toArray();
        const row = this.sql.exec('SELECT changes() AS changes, last_insert_rowid() AS lastInsertRowid').one();
        return { changes: row.changes, lastInsertRowid: row.lastInsertRowid };
      }
    };
  }
  transaction(fn) { return (...args) => this.storage.transactionSync(() => fn(...args)); }
  close() {}
}
