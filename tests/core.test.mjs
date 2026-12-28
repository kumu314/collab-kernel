import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy, GENESIS } from '../core.mjs';
import { callTool } from '../tools.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const policyPath = path.resolve(here, '..', 'policy.json');

function fresh(prefix = 'ck-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const k = new Kernel(path.join(dir, 'ledger.db'), loadPolicy(policyPath), { home: dir });
  return { dir, k, cleanup: () => { try { k.db.close(); } catch {} try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
}
function tok(k, tenant = 'default', actor = 'admin') { return k.issueToken(tenant, actor, 3600); }

test('schema initializes with allowed tables only', () => {
  const { k, cleanup } = fresh();
  const t = k.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
  for (const x of ['events', 'facts', 'tasks_current', 'message_reads', 'meta', 'skill_index', 'sessions']) assert.ok(t.includes(x));
  assert.equal(k.check().schema_extra.length, 0);
  cleanup();
});

test('append creates contiguous hash chain', () => {
  const { k, cleanup } = fresh(); const token = tok(k);
  const a = k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { n: 1 }, token });
  const b = k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { n: 2 }, token });
  assert.equal(a.seq, 1); assert.equal(b.seq, 2);
  assert.equal(b.prev_hash, a.hash);
  const c = k.verifyChain(); assert.equal(c.ok, true); assert.equal(c.count, 2);
  cleanup();
});

test('tampering payload breaks chain', () => {
  const { k, cleanup } = fresh(); const token = tok(k);
  k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { n: 1 }, token });
  k.db.prepare('UPDATE events SET payload=? WHERE seq=1').run('{"n":999}');
  assert.equal(k.verifyChain().ok, false);
  cleanup();
});

test('enrolled actor signature is required and tamper-evident', () => {
  const { k, cleanup } = fresh();
  k.enroll('admin');
  const token = tok(k, 'default', 'admin');
  const r = k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { a: 1 }, token });
  assert.equal(r.ok, true);
  const row = k.db.prepare('SELECT actor_sig FROM events WHERE seq=?').get(r.seq);
  assert.ok(row.actor_sig && row.actor_sig.length === 64);
  assert.equal(k.verifyChain().ok, true);
  k.db.prepare('UPDATE events SET actor_sig=? WHERE seq=?').run('0'.repeat(64), r.seq);
  assert.equal(k.verifyChain().ok, false);
  cleanup();
});

test('tokens validate tenant boundary and expiry', () => {
  const { k, cleanup } = fresh();
  const t = k.issueToken('default', 'admin', 1);
  assert.equal(k.verifyToken(t, 'default').ok, true);
  assert.equal(k.verifyToken(t, 'enterprise').ok, false);
  assert.equal(k.verifyToken('forged.token', 'default').ok, false);
  const expired = k.issueToken('default', 'admin', -10);
  assert.equal(k.verifyToken(expired, 'default').ok, false);
  cleanup();
});

test('multi-tenant query isolation', () => {
  const { k, cleanup } = fresh();
  const t1 = tok(k, 'default'); const t2 = tok(k, 'enterprise');
  k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { x: 'default' }, token: t1 });
  k.append({ tenant: 'enterprise', actor: 'admin', kind: 'note', payload: { x: 'enterprise' }, token: t2 });
  assert.equal(k.query({ tenant: 'default', limit: 50, token: t1 }).rows.some(r => r.payload.x === 'enterprise'), false);
  assert.equal(k.query({ tenant: 'enterprise', limit: 50, token: t2 }).rows.some(r => r.payload.x === 'enterprise'), true);
  cleanup();
});

test('gate rejects unknown tenant, kind, oversize payload', () => {
  const { k, cleanup } = fresh();
  assert.equal(k.gate({ tenant: 'nope', token: tok(k) }).allowed, false);
  assert.equal(k.gate({ tenant: 'default', kind: 'evil', token: tok(k) }).allowed, false);
  assert.equal(k.gate({ tenant: 'default', kind: 'note', payloadBytes: 999999, token: tok(k) }).allowed, false);
  assert.equal(k.gate({ tenant: 'default', kind: 'note', payloadBytes: 10, token: tok(k) }).allowed, true);
  cleanup();
});

test('append rejects missing token when auth required', () => {
  const { k, cleanup } = fresh();
  const r = k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: {} });
  assert.equal(r.ok, false);
  cleanup();
});

test('query filters by kind, project, task, since and limit', () => {
  const { k, cleanup } = fresh(); const t = tok(k);
  k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { project: 'p1', task: 't1', summary: 'a' }, token: t });
  k.append({ tenant: 'default', actor: 'admin', kind: 'decision', payload: { project: 'p2', task: 't2', summary: 'b' }, token: t });
  const q1 = k.query({ tenant: 'default', kind: 'decision', token: t });
  assert.equal(q1.count, 1); assert.equal(q1.rows[0].payload.project, 'p2');
  const q2 = k.query({ tenant: 'default', project: 'p1', token: t });
  assert.equal(q2.count, 1);
  const q3 = k.query({ tenant: 'default', task: 't2', token: t });
  assert.equal(q3.rows[0].payload.task, 't2');
  const q4 = k.query({ tenant: 'default', since: 1, token: t });
  assert.equal(q4.rows[0].seq, 2);
  cleanup();
});

test('register SDU is one command and projects a done task with evidence/why', () => {
  const { k, cleanup } = fresh(); const t = tok(k);
  const r = k.register({ tenant: 'default', actor: 'admin', task: 'sdu-1', project: 'p', title: 'SDU', evidence: ['D:/a.txt', 'D:/b.txt'], why: 'because', token: t });
  assert.equal(r.ok, true); assert.equal(r.sdu.evidence_count, 2); assert.equal(r.sdu.has_why, true);
  const task = k.task('sdu-1').task;
  assert.equal(task.status, 'done'); assert.equal(task.progress, 100); assert.equal(task.project, 'p');
  cleanup();
});

test('task lifecycle open -> claimed -> in-progress -> done', () => {
  const { k, cleanup } = fresh(); const t = tok(k);
  k.taskDefine({ key: 'life', title: 'Life', project: 'p', actor: 'admin', tenant: 'default', token: t });
  assert.equal(k.task('life').task.status, 'open');
  k.claim({ task: 'life', actor: 'admin', tenant: 'default', token: t });
  assert.equal(k.task('life').task.status, 'claimed');
  k.progress({ task: 'life', percent: 40, actor: 'admin', tenant: 'default', token: t });
  assert.equal(k.task('life').task.progress, 40);
  k.complete({ task: 'life', actor: 'admin', tenant: 'default', token: t });
  assert.equal(k.task('life').task.status, 'done'); assert.equal(k.task('life').task.progress, 100);
  cleanup();
});

test('claim reports conflict for another holder', () => {
  const { k, cleanup } = fresh();
  const tAdmin = tok(k, 'default', 'admin');
  const tAgent = k.issueToken('default', 'agent', 3600);
  k.taskDefine({ key: 'c1', actor: 'admin', tenant: 'default', token: tAdmin });
  // admin role required for taskDefine? role admin wildcard; agent role allows append
  k.claim({ task: 'c1', actor: 'admin', tenant: 'default', token: tAdmin });
  const r = k.claim({ task: 'c1', actor: 'agent', tenant: 'default', token: tAgent });
  assert.equal(r.ok, false); assert.equal(r.error, 'claimed-by-other');
  cleanup();
});

test('rebuild is idempotent and repairs missing projection', () => {
  const { k, cleanup } = fresh(); const t = tok(k);
  k.register({ tenant: 'default', actor: 'admin', task: 'r1', title: 'R', token: t });
  k.db.exec('DELETE FROM tasks_current');
  assert.equal(k.check().ok, false);
  const r = k.rebuild();
  assert.equal(r.tasks, 1); assert.equal(k.check().ok, true);
  const r2 = k.rebuild(); assert.equal(r2.tasks, 1); assert.equal(k.check().ok, true);
  cleanup();
});

test('schema guard detects extra table', () => {
  const { k, cleanup } = fresh();
  k.db.exec('CREATE TABLE rogue (x INTEGER)');
  const c = k.check(); assert.equal(c.ok, false); assert.ok(c.schema_extra.includes('rogue'));
  cleanup();
});

test('message inbox/mark-read is per identity', () => {
  const { k, cleanup } = fresh();
  const t = tok(k, 'default', 'admin');
  callTool(k, 'board_message', { to: 'all', body: 'hello all', agent: 'admin' }, { actor: 'admin', tenant: 'default', token: t });
  const inboxA = callTool(k, 'board_inbox', {}, { actor: 'alpha', tenant: 'default', token: t });
  const inboxB = callTool(k, 'board_inbox', {}, { actor: 'beta', tenant: 'default', token: t });
  assert.equal(inboxA.count, 1); assert.equal(inboxB.count, 1);
  callTool(k, 'board_mark_read', { all: true }, { actor: 'alpha', tenant: 'default', token: t });
  assert.equal(callTool(k, 'board_inbox', {}, { actor: 'alpha', tenant: 'default', token: t }).count, 0);
  assert.equal(callTool(k, 'board_inbox', {}, { actor: 'beta', tenant: 'default', token: t }).count, 1);
  cleanup();
});

test('direct message only reaches target', () => {
  const { k, cleanup } = fresh(); const t = tok(k);
  callTool(k, 'board_message', { to: 'alpha', body: 'secret' }, { actor: 'admin', tenant: 'default', token: t });
  assert.equal(callTool(k, 'board_inbox', {}, { actor: 'beta', tenant: 'default', token: t }).count, 0);
  assert.equal(callTool(k, 'board_inbox', {}, { actor: 'alpha', tenant: 'default', token: t }).count, 1);
  cleanup();
});

test('evidence and register evidence appear in evidence list', () => {
  const { k, cleanup } = fresh(); const t = tok(k);
  callTool(k, 'board_evidence', { ref: 'D:/proof.txt', note: 'n', target: 'task:ev1', project: 'p', task: 'ev1', kind: 'test' }, { actor: 'admin', tenant: 'default', token: t });
  k.register({ tenant: 'default', actor: 'admin', task: 'ev2', project: 'p', evidence: ['D:/proof2.txt'], why: 'w', token: t });
  const list = callTool(k, 'board_evidence_list', { project: 'p' }, { actor: 'admin', tenant: 'default', token: t });
  assert.ok(list.count >= 2);
  cleanup();
});

test('decision and risk events persist and can be queried', () => {
  const { k, cleanup } = fresh(); const t = tok(k);
  callTool(k, 'board_decision', { title: 'D1', rationale: 'R', project: 'p' }, { actor: 'admin', tenant: 'default', token: t });
  callTool(k, 'board_risk', { title: 'risk1', severity: 'high' }, { actor: 'admin', tenant: 'default', token: t });
  assert.ok(k.query({ tenant: 'default', kind: 'decision', token: t }).count >= 1);
  assert.ok(k.query({ tenant: 'default', kind: 'risk', token: t }).count >= 1);
  cleanup();
});

test('skill reconcile indexes active and archived roots', () => {
  const { k, cleanup } = fresh();
  const p = JSON.parse(fs.readFileSync(policyPath, 'utf8'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-skills-'));
  fs.mkdirSync(path.join(root, 'active-skill'), { recursive: true });
  fs.writeFileSync(path.join(root, 'active-skill', 'SKILL.md'), '---\nname: active-skill\ndescription: active test skill\n---\nbody');
  const arch = path.join(root, 'arch'); fs.mkdirSync(path.join(arch, 'archived-skill'), { recursive: true });
  fs.writeFileSync(path.join(arch, 'archived-skill', 'SKILL.md'), '---\nname: archived-skill\ndescription: archived test skill\n---\nbody');
  const k2 = new Kernel(path.join(root, 'ledger.db'), { ...p, skillRoot: path.join(root), archivedSkillRoot: arch }, { home: root });
  // skillRoot itself contains arch dir; move active skill into subdir root/skills
  fs.mkdirSync(path.join(root, 'skills', 'active-skill'), { recursive: true });
  fs.renameSync(path.join(root, 'active-skill', 'SKILL.md'), path.join(root, 'skills', 'active-skill', 'SKILL.md'));
  k2.policy.skillRoot = path.join(root, 'skills');
  const r = k2.reconcile();
  assert.equal(r.active, 1); assert.equal(r.archived, 1);
  const c = k2.context('archived test', 3, true); assert.equal(c.skills[0].name, 'archived-skill');
  const l = k2.skillLoad('archived-skill'); assert.equal(l.ok, true); assert.equal(l.active, false);
  k2.db.close(); fs.rmSync(root, { recursive: true, force: true });
  cleanup();
});

test('skill stats counts active vs archived', () => {
  const { k, cleanup } = fresh();
  const p = JSON.parse(fs.readFileSync(policyPath, 'utf8'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-skills2-'));
  fs.mkdirSync(path.join(root, 'skills', 'a-skill'), { recursive: true });
  fs.writeFileSync(path.join(root, 'skills', 'a-skill', 'SKILL.md'), '---\nname: a-skill\ndescription: alpha\n---\nhead');
  fs.mkdirSync(path.join(root, 'arch', 'b-skill'), { recursive: true });
  fs.writeFileSync(path.join(root, 'arch', 'b-skill', 'SKILL.md'), '---\nname: b-skill\ndescription: beta\n---\nhead');
  const k2 = new Kernel(path.join(root, 'ledger.db'), { ...p, skillRoot: path.join(root, 'skills'), archivedSkillRoot: path.join(root, 'arch') }, { home: root });
  k2.reconcile();
  const st = k2.skillStats();
  assert.equal(st.active.count, 1); assert.equal(st.archived.count, 1); assert.equal(st.total.count, 2);
  k2.db.close(); fs.rmSync(root, { recursive: true, force: true }); cleanup();
});

test('fanout reports zero copy bytes for 4 endpoints', () => {
  const { k, cleanup } = fresh();
  const p = JSON.parse(fs.readFileSync(policyPath, 'utf8'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-fan-'));
  fs.mkdirSync(path.join(root, 's', 'x'), { recursive: true });
  fs.writeFileSync(path.join(root, 's', 'x', 'SKILL.md'), 'hello');
  const k2 = new Kernel(path.join(root, 'ledger.db'), { ...p, skillRoot: path.join(root, 's') }, { home: root });
  const r = k2.fanout();
  assert.equal(r.endpoints, 4); assert.equal(r.planned_copy_bytes, 0); assert.ok(r.avoided_copy_bytes > 0);
  k2.db.close(); fs.rmSync(root, { recursive: true, force: true }); cleanup();
});

test('importBoard4 refuses broken source chain', () => {
  const { k, dir, cleanup } = fresh();
  const f = path.join(dir, 'b4.jsonl');
  fs.writeFileSync(f, '{"seq":1,"prev_hash":"a","hash":"b","kind":"note","summary":"x","actor":"a"}\n{"seq":2,"prev_hash":"WRONG","hash":"c","kind":"note","summary":"y","actor":"a"}\n');
  const r = k.importBoard4(f); assert.equal(r.ok, false); assert.equal(r.error, 'source-chain-broken');
  cleanup();
});

test('importBoard4 imports legacy events and dedupes on re-import', () => {
  const { k, dir, cleanup } = fresh();
  const f = path.join(dir, 'b4.jsonl');
  fs.writeFileSync(f, '{"seq":1,"prev_hash":"' + GENESIS + '","hash":"h1","kind":"note","summary":"x","actor":"legacy","ts":"2026-01-01T00:00:00Z"}\n');
  const r1 = k.importBoard4(f); assert.equal(r1.imported, 1);
  const r2 = k.importBoard4(f); assert.equal(r2.imported, 0); assert.equal(r2.skipped, 1);
  assert.equal(k.head().seq, 1); assert.equal(k.verifyChain().ok, true);
  cleanup();
});

test('importFacts upserts and dedupes', () => {
  const { k, dir, cleanup } = fresh();
  const f = path.join(dir, 'facts.jsonl');
  fs.writeFileSync(f, '{"path":"D:/x","size":1,"mtime":"2026-01-01"}\n{"path":"D:/x","size":2,"mtime":"2026-01-02"}\n');
  const r = k.importFacts(f); assert.equal(r.ok, true);
  const row = k.db.prepare('SELECT size FROM facts WHERE path=?').get('D:/x');
  assert.equal(row.size, 2);
  cleanup();
});

test('backup produces independently verifiable sqlite copy', () => {
  const { k, dir, cleanup } = fresh(); const t = tok(k);
  k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { n: 1 }, token: t });
  const dest = path.join(dir, 'backup.db');
  const r = k.backup(dest);
  assert.equal(r.ok, true); assert.ok(fs.existsSync(dest)); assert.equal(r.sha256.length, 64);
  const k2 = new Kernel(dest, loadPolicy(policyPath), { home: dir });
  assert.equal(k2.verifyChain().ok, true); assert.equal(k2.head().seq, 1); k2.db.close();
  cleanup();
});

test('state digest stays compact', () => {
  const { k, cleanup } = fresh(); const t = tok(k);
  for (let i = 0; i < 50; i++) k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { summary: 'x'.repeat(200) }, token: t });
  const s = k.state();
  assert.ok(s.state_chars < 400); assert.equal(s.events, 50);
  cleanup();
});

test('export returns tenant events with stable count', () => {
  const { k, cleanup } = fresh(); const t = tok(k);
  k.append({ tenant: 'default', actor: 'admin', kind: 'note', payload: { n: 1 }, token: t });
  const e = k.export('default'); assert.equal(e.count, 1); assert.equal(e.rows[0].seq, 1);
  cleanup();
});
