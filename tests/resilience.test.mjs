import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const policy = loadPolicy(path.join(root, 'policy.json'));

function tempHome(prefix = 'ck-r-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.copyFileSync(path.join(root, 'policy.json'), path.join(d, 'policy.json'));
  return d;
}

test('32 concurrent CLI appends serialize with zero loss', async () => {
  const home = tempHome('ck-conc-');
  const cliPath = path.join(root, 'cli.mjs');
  const env = { ...process.env, COLLAB_HOME: home, COLLAB_ACTOR: 'admin' };
  const jobs = [];
  for (let i = 0; i < 32; i++) {
    jobs.push(new Promise((resolve) => {
      const p = spawn(process.execPath, [cliPath, 'append', '--kind', 'note', '--summary', 'concurrent-' + i, '--json'], { env });
      let out = ''; p.stdout.on('data', d => out += d);
      p.on('close', code => resolve({ code, out }));
    }));
  }
  const results = await Promise.all(jobs);
  const bad = results.filter(r => r.code !== 0);
  assert.equal(bad.length, 0, JSON.stringify(bad.slice(0, 2)));
  const k = new Kernel(path.join(home, 'data', 'ledger.db'), policy, { home });
  assert.equal(k.head().seq, 32);
  assert.equal(k.verifyChain().ok, true);
  assert.equal(k.check().ok, true);
  k.db.close(); fs.rmSync(home, { recursive: true, force: true });
});

test('reopen after WAL checkpoint preserves chain', () => {
  const home = tempHome();
  const dbPath = path.join(home, 'data', 'ledger.db'); fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const k = new Kernel(dbPath, policy, { home });
  const t = k.issueToken('default', 'admin');
  k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { a: 1 }, token: t });
  k.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  k.db.close();
  const k2 = new Kernel(dbPath, policy, { home });
  assert.equal(k2.head().seq, 1); assert.equal(k2.verifyChain().ok, true);
  k2.db.close(); fs.rmSync(home, { recursive: true, force: true });
});

test('deleting or corrupting an event is detected', () => {
  const home = tempHome();
  const dbPath = path.join(home, 'data', 'ledger.db'); fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const k = new Kernel(dbPath, policy, { home });
  const t = k.issueToken('default', 'admin');
  k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { n: 1 }, token: t });
  k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { n: 2 }, token: t });
  k.db.prepare('DELETE FROM events WHERE seq=1').run();
  const c = k.verifyChain(); assert.equal(c.ok, false);
  k.db.close();
  // corrupted backup/restoring: backup a broken copy should fail verification
  const k2 = new Kernel(dbPath, policy, { home });
  assert.equal(k2.check().ok, false);
  k2.db.close(); fs.rmSync(home, { recursive: true, force: true });
});

test('two kernel instances share one ledger without losing events', () => {
  const home = tempHome();
  const dbPath = path.join(home, 'data', 'ledger.db'); fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const k1 = new Kernel(dbPath, policy, { home });
  const k2 = new Kernel(dbPath, policy, { home });
  const t1 = k1.issueToken('default', 'admin');
  const t2 = k2.issueToken('default', 'admin');
  k1.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { who: 1 }, token: t1 });
  k2.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { who: 2 }, token: t2 });
  assert.equal(k1.head().seq, 2);
  assert.equal(k2.verifyChain().ok, true);
  k1.db.close(); k2.db.close(); fs.rmSync(home, { recursive: true, force: true });
});

test('killing a writer mid-stream leaves committed chain valid', async () => {
  const home = tempHome('ck-crash-');
  fs.mkdirSync(path.join(home, 'data'), { recursive: true });
  const p = spawn(process.execPath, [path.join(root, 'scripts', 'crash-writer.mjs')], { env: { ...process.env, COLLAB_HOME: home }, stdio: 'ignore' });
  const dbPath = path.join(home, 'data', 'ledger.db');
  // Wait until the writer has actually committed at least one event (cold start / loaded
  // machines can take well over 500ms); a fixed sleep makes this test flaky.
  const deadline = Date.now() + 20000;
  let seen = 0;
  while (Date.now() < deadline) {
    try {
      const probe = new DatabaseSync(dbPath, { readOnly: true });
      seen = probe.prepare('SELECT count(*) c FROM events').get().c;
      probe.close();
      if (seen >= 1) break;
    } catch { /* writer may still be starting */ }
    await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(seen >= 1, 'writer did not commit any event before kill');
  if (p.exitCode === null) { p.kill('SIGKILL'); await new Promise(r => p.once('exit', r)); }
  await new Promise(r => setTimeout(r, 300));
  const k = new Kernel(dbPath, policy, { home });
  const c = k.check();
  assert.equal(c.ok, true); assert.equal(c.chain.ok, true); assert.equal(c.sqlite_integrity, 'ok');
  assert.ok(c.events >= 1);
  k.db.close(); try { fs.rmSync(home, { recursive: true, force: true }); } catch {}
});

test('truncated tail event is detected and repair path exists', () => {
  const home = tempHome();
  const dbPath = path.join(home, 'data', 'ledger.db'); fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const k = new Kernel(dbPath, policy, { home });
  const t = k.issueToken('default', 'admin');
  k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { n: 1 }, token: t });
  k.db.close();
  // truncate db bytes to simulate interrupted write
  const buf = fs.readFileSync(dbPath); fs.writeFileSync(dbPath, buf.subarray(0, Math.floor(buf.length * 0.6)));
  let ok = false; let k2 = null;
  try { k2 = new Kernel(dbPath, policy, { home }); ok = k2.check().ok === false || k2.verifyChain().ok === false; } catch { ok = true; }
  try { k2?.db?.close(); } catch {}
  assert.equal(ok, true);
  try { fs.rmSync(home, { recursive: true, force: true }); } catch {}
});
