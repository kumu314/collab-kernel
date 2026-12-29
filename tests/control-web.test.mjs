import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const policyPath = path.resolve(here, '..', 'policy.json');

test('E3-04 Web control plane: /control html, /approvals + /billing-report auth, POST approval human red line', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-cweb-'));
  const p = loadPolicy(policyPath);
  p.skillRoot = path.join(dir, 'skills'); fs.mkdirSync(p.skillRoot, { recursive: true });
  p.archivedSkillRoot = path.join(dir, 'archive'); fs.mkdirSync(p.archivedSkillRoot, { recursive: true });
  fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify(p));
  const k = new Kernel(path.join(dir, 'ledger.db'), loadPolicy(path.join(dir, 'policy.json')), { home: dir });
  const srv = await k.serve(0);
  const base = 'http://127.0.0.1:' + srv.address().port;
  try {
    const htmlRes = await fetch(base + '/control');
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Collab Kernel · 控制面/);
    const dashTok = html.match(/BOOT='([^']+)'/)[1];
    const apr = await (await fetch(base + '/approvals', { headers: { authorization: 'Bearer ' + dashTok } })).json();
    assert.equal(apr.ok, true); assert.equal(apr.pending, 0);
    const bill = await (await fetch(base + '/billing-report', { headers: { authorization: 'Bearer ' + dashTok } })).json();
    assert.equal(bill.ok, true); assert.equal(bill.totalTokens, 0);
    // dashboard cannot request approvals (no append)
    const bad = await (await fetch(base + '/approvals', { method: 'POST', headers: { authorization: 'Bearer ' + dashTok, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'deploy' }) })).json();
    assert.equal(bad.ok, false);
    // admin (kumu) can request and decide
    const adminTok = k.issueToken('default', 'kumu', 3600);
    const req = await (await fetch(base + '/approvals', { method: 'POST', headers: { authorization: 'Bearer ' + adminTok, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'deploy', detail: 'v2' }) })).json();
    assert.equal(req.ok, true);
    const dec = await (await fetch(base + '/approvals', { method: 'POST', headers: { authorization: 'Bearer ' + adminTok, 'content-type': 'application/json' }, body: JSON.stringify({ id: req.id, decision: 'approved' }) })).json();
    assert.equal(dec.ok, true);
    const apr2 = await (await fetch(base + '/approvals', { headers: { authorization: 'Bearer ' + adminTok } })).json();
    assert.equal(apr2.pending, 0);
    assert.equal(apr2.approvals[0].status, 'approved');
  } finally {
    await new Promise((r) => srv.close(r));
    k.db.close(); fs.rmSync(dir, { recursive: true, force: true });
  }
});
