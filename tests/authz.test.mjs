import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const policyPath = path.resolve(here, '..', 'policy.json');

function fresh(prefix = 'ck-authz-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const k = new Kernel(path.join(dir, 'ledger.db'), loadPolicy(policyPath), { home: dir });
  return { dir, k, cleanup: () => { try { k.db.close(); } catch {} try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} } };
}

test('T2 default-deny: unknown actor is rejected', () => {
  const { k, cleanup } = fresh();
  const t = k.issueToken('default', 'mallory');
  const r = k.append({ tenant: 'default', actor: 'mallory', kind: 'note', payload: { x: 1 }, token: t });
  assert.equal(r.ok, false);
  assert.match(r.error, /unknown-actor/);
  const q = k.query({ tenant: 'default', limit: 5, token: t });
  assert.equal(q.ok, false);
  assert.match(q.error, /unknown-actor/);
  cleanup();
});

test('T2 dashboard token is read-only (query allowed, append and mcp denied)', () => {
  const { k, cleanup } = fresh();
  const t = k.issueToken('default', 'dashboard');
  const q = k.query({ tenant: 'default', limit: 5, token: t });
  assert.equal(q.ok, true);
  const a = k.append({ tenant: 'default', actor: 'dashboard', kind: 'note', payload: { x: 1 }, token: t });
  assert.equal(a.ok, false);
  assert.match(a.error, /role-forbidden/);
  const m = k.gate({ tenant: 'default', operation: 'mcp:board_note', token: t });
  assert.equal(m.allowed, false);
  cleanup();
});

test('T2 known agent actor works via actorRoles; kumu gets admin', () => {
  const { k, cleanup } = fresh();
  const tz = k.issueToken('default', 'zcode');
  const a = k.append({ tenant: 'default', actor: 'zcode', kind: 'note', payload: { x: 1 }, token: tz });
  assert.equal(a.ok, true);
  const tk = k.issueToken('default', 'kumu');
  const g = k.gate({ tenant: 'default', actor: 'kumu', operation: 'anything', token: tk });
  assert.equal(g.allowed, true);
  cleanup();
});

test('T2 legacy anon actor cannot write', () => {
  const { k, cleanup } = fresh();
  const t = k.issueToken('default', 'anon');
  const r = k.append({ tenant: 'default', actor: 'anon', kind: 'note', payload: { x: 1 }, token: t });
  assert.equal(r.ok, false);
  assert.match(r.error, /unknown-actor/);
  cleanup();
});

test('E1 per-tenant rate limit budget', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-rate-'));
  const p = loadPolicy(policyPath);
  p.slo = { ...p.slo, rateLimitPerMin: 2 };
  const k = new Kernel(path.join(dir, 'ledger.db'), p, { home: dir });
  assert.equal(k.rateAllows('default'), true);
  assert.equal(k.rateAllows('default'), true);
  assert.equal(k.rateAllows('default'), false);
  assert.equal(k.metrics.rate_limited, 1);
  assert.equal(k.rateAllows('enterprise'), true);
  k.db.close(); fs.rmSync(dir, { recursive: true, force: true });
});
