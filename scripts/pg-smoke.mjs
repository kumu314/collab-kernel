// E2-03 Postgres adapter smoke test (requires a reachable Postgres; see docker run ck-pg).
// Usage: COLLAB_PG_URL=postgres://postgres@127.0.0.1:55432/collab_test node scripts/pg-smoke.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const url = process.env.COLLAB_PG_URL;
if (!url) { console.error('COLLAB_PG_URL required'); process.exit(2); }
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-pg-smoke-'));
fs.copyFileSync(path.join(root, 'policy.json'), path.join(home, 'policy.json'));
const policy = loadPolicy(path.join(home, 'policy.json'));
policy.skillRoot = path.join(home, 'skills'); fs.mkdirSync(policy.skillRoot, { recursive: true });
policy.archivedSkillRoot = path.join(home, 'skills-archive'); fs.mkdirSync(policy.archivedSkillRoot, { recursive: true });

const k = new Kernel(path.join(home, 'data', 'ledger.db'), policy, { home, backend: 'postgres', pgUrl: url });
const out = {};
try {
  const t = k.issueToken('default', 'zcode');
  const a = k.append({ tenant: 'default', actor: 'zcode', kind: 'note', payload: { summary: 'pg smoke 1' }, token: t });
  out.append = a.ok && a.seq === 1;
  const q = k.query({ tenant: 'default', limit: 5, token: t });
  out.query = q.ok && q.count === 1;
  const reg = k.register({ tenant: 'default', actor: 'zcode', task: 'pg-task', project: 'demo', evidence: ['a.txt'], why: 'smoke', token: t });
  out.register = reg.ok;
  const tasks = k.tasks();
  out.tasks = tasks.tasks?.length === 1 && tasks.tasks[0].task_key === 'pg-task';
  const def = k.taskDefine({ key: 'pg-task-2', title: 'second', project: 'demo', actor: 'zcode', token: t });
  out.taskDefine = def.ok;
  const claim = k.claim({ task: 'pg-task-2', actor: 'zcode', token: t });
  out.claim = claim.ok;
  const prog = k.progress({ task: 'pg-task-2', percent: 50, actor: 'zcode', token: t });
  out.progress = prog.ok;
  const done = k.complete({ task: 'pg-task-2', actor: 'zcode', token: t });
  out.complete = done.ok;
  const chk = k.check();
  out.check = chk.ok === true && chk.chain?.ok === true && chk.events >= 5;
  out.check_detail = { events: chk.events, chain: chk.chain?.ok, schema_extra: chk.schema_extra, sqlite_integrity: chk.sqlite_integrity };
  const msg = k.toolCall('board_message', { to: 'zcode', body: 'hello pg' }, { actor: 'zcode', tenant: 'default', token: t });
  out.message = msg?.ok !== false;
  const inbox = k.toolCall('board_inbox', {}, { actor: 'zcode', tenant: 'default', token: t });
  out.inbox = Array.isArray(inbox?.messages) || inbox?.ok !== false;
  const rec = k.reconcile();
  out.reconcile = rec.ok === true && rec.skills_indexed === 0;
  // signed actor events (actor HMAC over bytea payload) + skill index upsert (INSERT OR REPLACE)
  k.enroll('agent');
  const ta = k.issueToken('default', 'agent');
  const signed = k.append({ tenant: 'default', actor: 'agent', kind: 'note', payload: { summary: 'signed pg' }, token: ta });
  out.signed = signed.ok === true;
  fs.mkdirSync(path.join(policy.skillRoot, 'pg-demo-skill'), { recursive: true });
  fs.writeFileSync(path.join(policy.skillRoot, 'pg-demo-skill', 'SKILL.md'), '---\nname: pg-demo-skill\ndescription: postgres smoke skill\n---\n\n# demo\n');
  const rec2 = k.reconcile();
  const rec3 = k.reconcile();
  out.skillUpsert = rec2.skills_indexed === 1 && rec3.skills_indexed === 1 && k.skillStats().active.count === 1;
  const chk2 = k.check();
  out.verifySignedChain = chk2.ok === true && chk2.chain?.ok === true;
} catch (e) {
  out.error = e.stack || e.message;
} finally {
  try { k.db.close(); } catch {}
  try { fs.rmSync(home, { recursive: true, force: true }); } catch {}
}
const ok = out.append && out.query && out.register && out.tasks && out.taskDefine && out.claim && out.progress && out.complete && out.check && out.reconcile && out.signed && out.skillUpsert && out.verifySignedChain;
console.log(JSON.stringify({ ok, ...out }, null, 2));
process.exit(ok ? 0 : 1);
