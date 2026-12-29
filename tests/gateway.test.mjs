import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';
import { gatewayChat } from '../gateway.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const policyPath = path.resolve(here, '..', 'policy.json');

function mockUpstream(usage) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let body = ''; req.on('data', (c) => body += c);
      req.on('end', () => {
        const reqBody = JSON.parse(body || '{}');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'mock', model: reqBody.model, choices: [{ message: { role: 'assistant', content: 'mock-answer' } }], usage }));
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

test('E3-03 gateway: chat proxy records usage and enforces tenant quota', async () => {
  const srv = await mockUpstream({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 });
  const port = srv.address().port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-gw-'));
  const p = loadPolicy(policyPath);
  p.skillRoot = path.join(dir, 'skills'); fs.mkdirSync(p.skillRoot, { recursive: true });
  p.archivedSkillRoot = path.join(dir, 'archive'); fs.mkdirSync(p.archivedSkillRoot, { recursive: true });
  p.slo = { ...p.slo, quota: { monthlyTokensPerTenant: 20 } };
  fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify(p));
  const base = { home: dir, tenant: 'default', model: 'mock-model', messages: [{ role: 'user', content: 'hi' }], upstreamUrl: `http://127.0.0.1:${port}/v1` };
  const r1 = await gatewayChat(base);
  assert.equal(r1.ok, true);
  assert.equal(r1.content, 'mock-answer');
  assert.equal(r1.usage.total_tokens, 15);
  const r2 = await gatewayChat(base);
  assert.equal(r2.ok, true);
  assert.equal(r2.used_after, 30);
  const r3 = await gatewayChat(base);
  assert.equal(r3.ok, false);
  assert.equal(r3.error, 'quota-exceeded');
  const k = new Kernel(path.join(dir, 'data', 'ledger.db'), loadPolicy(path.join(dir, 'policy.json')), { home: dir });
  const t = k.issueToken('default', 'zcode');
  const usage = k.query({ tenant: 'default', kind: 'usage', limit: 10, token: t });
  assert.equal(usage.count, 2);
  k.db.close(); fs.rmSync(dir, { recursive: true, force: true });
  await new Promise((r) => srv.close(r));
});
