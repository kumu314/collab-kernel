import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';
import { runWorker } from '../worker.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const policyPath = path.resolve(here, '..', 'policy.json');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-worker-'));
  const p = loadPolicy(policyPath);
  p.skillRoot = path.join(dir, 'skills'); fs.mkdirSync(p.skillRoot, { recursive: true });
  p.archivedSkillRoot = path.join(dir, 'archive'); fs.mkdirSync(p.archivedSkillRoot, { recursive: true });
  fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify(p));
  return dir;
}

test('E3-02 worker: runs allowed task cmd, records evidence, completes task', () => {
  const home = setup();
  const k = new Kernel(path.join(home, 'data', 'ledger.db'), loadPolicy(path.join(home, 'policy.json')), { home });
  const t = k.issueToken('default', 'zcode');
  k.taskDefine({ key: 'w-ok', title: 'worker ok', actor: 'zcode', token: t, cmd: 'node -e "console.log(\'worker-ok\')"' });
  const r = runWorker({ home, actor: 'worker', allow: [/^node -e /], once: true, maxTasks: 5 });
  assert.equal(r.results.length, 1);
  assert.equal(r.results[0].ok, true);
  const card = k.task('w-ok');
  assert.equal(card.task.status, 'done');
  const ev = k.query({ tenant: 'default', kind: 'evidence', limit: 10, token: t });
  assert.ok(ev.rows.some((x) => x.payload?.task === 'w-ok' && /worker-ok/.test(x.payload?.stdout_tail || '')));
  k.db.close(); fs.rmSync(home, { recursive: true, force: true });
});

test('E3-02 worker: disallowed cmd is skipped and task stays open', () => {
  const home = setup();
  const k = new Kernel(path.join(home, 'data', 'ledger.db'), loadPolicy(path.join(home, 'policy.json')), { home });
  const t = k.issueToken('default', 'zcode');
  k.taskDefine({ key: 'w-deny', title: 'worker deny', actor: 'zcode', token: t, cmd: 'echo should-not-run' });
  const r = runWorker({ home, actor: 'worker', allow: [/^node -e /], once: true, maxTasks: 5 });
  assert.equal(r.results[0].skipped, 'not-allowed');
  assert.equal(k.task('w-deny').task.status, 'open');
  k.db.close(); fs.rmSync(home, { recursive: true, force: true });
});
