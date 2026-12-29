// Synchronous Postgres store adapter (opt-in: COLLAB_BACKEND=postgres + COLLAB_PG_URL).
// Translates the SQLite-flavoured SQL used by core.mjs to PostgreSQL and runs it through
// a worker thread (pgwire.mjs) with a SharedArrayBuffer sync bridge.
import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';

function replaceQ(sql, next) {
  let out = '';
  let inS = false, inD = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (inS) { out += ch; if (ch === "'") { if (sql[i + 1] === "'") { out += sql[++i]; } else inS = false; } continue; }
    if (inD) { out += ch; if (ch === '"') inD = false; continue; }
    if (ch === "'") { inS = true; out += ch; continue; }
    if (ch === '"') { inD = true; out += ch; continue; }
    if (ch === '?') { out += next(); continue; }
    out += ch;
  }
  return out;
}

function translate(sql) {
  let s = String(sql);
  const names = [];
  if (/@[A-Za-z_][A-Za-z0-9_]*/.test(s)) {
    s = s.replace(/@([A-Za-z_][A-Za-z0-9_]*)/g, (_, n) => { names.push(n); return '$' + names.length; });
  } else if (s.includes('?')) {
    let i = 0;
    s = replaceQ(s, () => '$' + (++i));
  }
  s = s.replace(/INSERT\s+OR\s+REPLACE\s+INTO\s+skill_index\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i,
    (m, cols, vals) => `INSERT INTO skill_index (${cols}) VALUES (${vals}) ON CONFLICT (name) DO UPDATE SET description=EXCLUDED.description, path=EXCLUDED.path, tags=EXCLUDED.tags, bytes=EXCLUDED.bytes, sha256=EXCLUDED.sha256, active=EXCLUDED.active, tenant_id=EXCLUDED.tenant_id`);
  s = s.replace(/INSERT\s+OR\s+IGNORE\s+INTO\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i,
    (m, t, cols, vals) => `INSERT INTO ${t} (${cols}) VALUES (${vals}) ON CONFLICT DO NOTHING`);
  if (/sqlite_master/i.test(s)) {
    s = "SELECT table_name AS name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name NOT IN ('events','facts','tasks_current','message_reads','meta','skill_index','sessions') AND table_name NOT LIKE 'sqlite_%'";
  }
  if (/PRAGMA\s+quick_check/i.test(s)) s = "SELECT 'ok' AS quick_check";
  return { sql: s, names };
}

function cleanExec(sql) {
  let s = String(sql).replace(/\r\n/g, '\n');
  // drop SQLite-only pragma statements from multi-statement schema scripts
  s = s.split('\n').filter((line) => !/^\s*PRAGMA\b/i.test(line)).join('\n');
  s = s.replace(/BEGIN\s+IMMEDIATE/gi, 'BEGIN');
  s = s.replace(/\bBLOB\b/g, 'BYTEA');
  if (/VACUUM\s+INTO/i.test(s)) throw new Error('VACUUM INTO is not supported on the postgres backend');
  return s;
}

export function openPgStore(url) {
  if (!url) throw new Error('COLLAB_PG_URL is required for the postgres backend');
  const sab = new SharedArrayBuffer(4);
  const flag = new Int32Array(sab);
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(new URL('./pgworker.mjs', import.meta.url), { workerData: { url, sab } });
  worker.postMessage({ port: port2 }, [port2]);

  const wait = () => {
    while (Atomics.load(flag, 0) === 0) Atomics.wait(flag, 0, 0);
    Atomics.store(flag, 0, 0);
    const m = receiveMessageOnPort(port1);
    if (!m) throw new Error('pg bridge: no response');
    return m.message;
  };
  const ready = wait();
  if (!ready.ok) { try { worker.terminate(); } catch {} throw new Error('postgres connect failed: ' + ready.error); }

  let seq = 0;
  const request = (msg) => {
    const id = ++seq;
    worker.postMessage({ id, ...msg });
    const r = wait();
    if (!r.ok) throw new Error(r.error || 'postgres error');
    return r;
  };

  const exec = (sql) => { request({ kind: 'exec', sql: cleanExec(sql) }); return true; };
  const prepare = (sql) => {
    const tr = translate(sql);
    const makeArgs = (args) => {
      if (tr.names.length) { const obj = args[0] || {}; return tr.names.map((n) => obj[n]); }
      return args;
    };
    const runQuery = (args) => request({ kind: 'query', sql: tr.sql, params: makeArgs(args) }).rows || [];
    return {
      all: (...args) => runQuery(args),
      get: (...args) => { const rows = runQuery(args); return rows[0]; },
      run: (...args) => { runQuery(args); return { changes: 1 }; },
    };
  };

  return {
    backend: 'postgres',
    prepare,
    exec,
    close: () => { try { request({ kind: 'close' }); } catch {} try { worker.terminate(); } catch {} },
  };
}
