import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';
import { listApprovals, requestApproval, decideApproval, billingReport } from '../control.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const policyPath = path.resolve(here, '..', 'policy.json');

test('E3-04 approvals: agent requests, only admin (kumu) can approve', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-apr-'));
  const p = loadPolicy(policyPath);
  p.skillRoot = path.join(dir, 'skills'); fs.mkdirSync(p.skillRoot, { recursive: true });
  p.archivedSkillRoot = path.join(dir, 'archive'); fs.mkdirSync(p.archivedSkillRoot, { recursive: true });
  const k = new Kernel(path.join(dir, 'ledger.db'), p, { home: dir });
  const req = requestApproval(k, { tenant: 'default', actor: 'zcode', action: 'deploy', detail: 'release v2' });
  assert.equal(req.ok, true);
  let list = listApprovals(k, { tenant: 'default' });
  assert.equal(list.pending, 1);
  assert.equal(list.approvals[0].action, 'deploy');
  const bad = decideApproval(k, { tenant: 'default', approver: 'zcode', id: req.id, decision: 'approved' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'approver-must-be-admin');
  const ok = decideApproval(k, { tenant: 'default', approver: 'kumu', id: req.id, decision: 'approved', note: 'go' });
  assert.equal(ok.ok, true);
  list = listApprovals(k, { tenant: 'default' });
  assert.equal(list.pending, 0);
  assert.equal(list.approvals[0].status, 'approved');
  assert.equal(list.approvals[0].decided_by, 'kumu');
  k.db.close(); fs.rmSync(dir, { recursive: true, force: true });
});

test('E4-01 billing report aggregates usage by model and day', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-bill-'));
  const p = loadPolicy(policyPath);
  p.skillRoot = path.join(dir, 'skills'); fs.mkdirSync(p.skillRoot, { recursive: true });
  p.archivedSkillRoot = path.join(dir, 'archive'); fs.mkdirSync(p.archivedSkillRoot, { recursive: true });
  p.slo = { ...p.slo, pricing: { per1kTokensUSD: 0.002 } };
  const k = new Kernel(path.join(dir, 'ledger.db'), p, { home: dir });
  const t = k.issueToken('default', 'zcode');
  k.append({ tenant: 'default', actor: 'zcode', kind: 'usage', payload: { model: 'm1', total_tokens: 100 }, token: t });
  k.append({ tenant: 'default', actor: 'zcode', kind: 'usage', payload: { model: 'm1', total_tokens: 50 }, token: t });
  k.append({ tenant: 'default', actor: 'zcode', kind: 'usage', payload: { model: 'm2', total_tokens: 25 }, token: t });
  const r = billingReport(k, { tenant: 'default' });
  assert.equal(r.ok, true);
  assert.equal(r.totalTokens, 175);
  assert.equal(r.byModel.m1, 150);
  assert.equal(r.byModel.m2, 25);
  assert.equal(r.estimatedCostUSD, +(175 / 1000 * 0.002).toFixed(6));
  k.db.close(); fs.rmSync(dir, { recursive: true, force: true });
});
