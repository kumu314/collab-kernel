import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
function home() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-cli-'));
  fs.copyFileSync(path.join(root, 'policy.json'), path.join(d, 'policy.json'));
  return d;
}
function cli(homeDir, args) {
  const r = spawnSync(process.execPath, [path.join(root, 'cli.mjs'), ...args], { env: { ...process.env, COLLAB_HOME: homeDir, COLLAB_ACTOR: 'admin' }, encoding: 'utf8', timeout: 30000 });
  let j = null; try { j = JSON.parse(r.stdout); } catch {}
  return { code: r.status, out: r.stdout, err: r.stderr, j };
}

test('CLI init and state', () => {
  const h = home(); const r = cli(h, ['init', '--json']);
  assert.equal(r.code, 0); assert.equal(r.j.ok, true);
  const s = cli(h, ['state', '--json']); assert.equal(s.j.ok, true); assert.equal(s.j.events, 0);
});

test('CLI register + check + tasks', () => {
  const h = home();
  const r = cli(h, ['register', '--task', 'cli-t1', '--project', 'p', '--evidence', 'D:/e.txt', '--why', 'because', '--json']);
  assert.equal(r.code, 0); assert.equal(r.j.ok, true);
  const c = cli(h, ['check', '--json']); assert.equal(c.code, 0); assert.equal(c.j.ok, true);
  const t = cli(h, ['tasks', '--json']); assert.ok(t.j.tasks.some(x => x.task_key === 'cli-t1' && x.status === 'done'));
});

test('CLI append/query json', () => {
  const h = home();
  const a = cli(h, ['append', '--kind', 'note', '--summary', 'cli note', '--json']);
  assert.equal(a.code, 0); assert.equal(a.j.ok, true);
  const q = cli(h, ['query', '--kind', 'note', '--json']);
  assert.ok(q.j.rows.some(x => x.payload.summary === 'cli note'));
});

test('CLI backup and restore preserves events', () => {
  const h = home();
  cli(h, ['register', '--task', 'b1', '--json']);
  const dest = path.join(h, 'bak.db');
  const b = cli(h, ['backup', dest]);
  assert.equal(b.code, 0); assert.equal(b.j.ok, true);
  const h2 = home();
  const rs = cli(h2, ['restore', dest, '--json']);
  assert.equal(rs.code, 0); assert.equal(rs.j.ok, true);
  const s = cli(h2, ['state', '--json']); assert.equal(s.j.events, 1);
});

test('CLI enroll and token', () => {
  const h = home();
  const e = cli(h, ['enroll', 'alice']); assert.equal(e.j.ok, true);
  const t = cli(h, ['token', '--actor', 'alice', '--json']); assert.equal(t.j.ok, true); assert.ok(t.j.token.includes('.'));
});

test('CLI check fails after corrupting event payload', () => {
  const h = home();
  cli(h, ['register', '--task', 'x', '--json']);
  const fsdb = path.join(h, 'data', 'ledger.db');
  const db = new DatabaseSync(fsdb); db.prepare('UPDATE events SET payload=? WHERE seq=1').run('{"tampered":true}'); db.close();
  const c = cli(h, ['check', '--json']); assert.notEqual(c.code, 0); assert.equal(c.j.ok, false);
});
