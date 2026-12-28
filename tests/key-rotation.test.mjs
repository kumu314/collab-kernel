import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const policyPath = path.resolve(here, '..', 'policy.json');

test('T3a actor key rotation keeps old and new event signatures valid', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-rot-'));
  const k = new Kernel(path.join(dir, 'ledger.db'), loadPolicy(policyPath), { home: dir });
  k.enroll('agent');
  const t1 = k.issueToken('default', 'agent');
  const a = k.append({ tenant: 'default', actor: 'agent', kind: 'note', payload: { n: 1 }, token: t1 });
  assert.equal(a.ok, true);
  const rot = k.rotateActorKey('agent');
  assert.equal(rot.ok, true);
  assert.equal(rot.keptKeys, 2);
  const t2 = k.issueToken('default', 'agent');
  const b = k.append({ tenant: 'default', actor: 'agent', kind: 'note', payload: { n: 2 }, token: t2 });
  assert.equal(b.ok, true);
  const c = k.verifyChain();
  assert.equal(c.ok, true);
  assert.equal(c.count, 2);
  assert.ok(fs.existsSync(path.join(dir, 'keys', 'agent.key.1')));
  k.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('T3a rotation of missing key returns no-key', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-rot2-'));
  const k = new Kernel(path.join(dir, 'ledger.db'), loadPolicy(policyPath), { home: dir });
  const r = k.rotateActorKey('nobody');
  assert.equal(r.ok, false);
  assert.equal(r.error, 'no-key');
  k.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
