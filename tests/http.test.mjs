import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const policy = loadPolicy(path.resolve(here, '..', 'policy.json'));

async function withServer(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-http-'));
  const k = new Kernel(path.join(dir, 'ledger.db'), policy, { home: dir });
  const srv = await k.serve(0);
  const port = srv.address().port;
  const token = k.issueToken('default', 'admin', 3600);
  const base = `http://127.0.0.1:${port}`;
  try { await fn({ k, base, token, dir }); }
  finally { await new Promise(r => srv.close(r)); k.db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}

test('HTTP healthz is public', async () => {
  await withServer(async ({ base }) => {
    const r = await fetch(base + '/healthz'); const j = await r.json();
    assert.equal(r.status, 200); assert.equal(j.ok, true); assert.equal(j.service, 'collab-kernel');
  });
});

test('HTTP metrics exposes counters and SLO', async () => {
  await withServer(async ({ base }) => {
    const r = await fetch(base + '/metrics'); const j = await r.json();
    assert.equal(r.status, 200); assert.ok(j.counters); assert.ok(j.slo.audit_chain.pass);
  });
});

test('HTTP events requires bearer token', async () => {
  await withServer(async ({ base }) => {
    const r = await fetch(base + '/events?limit=5'); assert.equal(r.status, 401);
  });
});

test('HTTP append and query with token', async () => {
  await withServer(async ({ base, token }) => {
    const h = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
    const post = await fetch(base + '/events', { method: 'POST', headers: h, body: JSON.stringify({ actor: 'admin', kind: 'note', payload: { summary: 'http test' } }) });
    const pj = await post.json(); assert.equal(post.status, 201); assert.equal(pj.ok, true);
    const get = await fetch(base + '/events?limit=5', { headers: h }); const gj = await get.json();
    assert.equal(get.status, 200); assert.ok(gj.count >= 1);
  });
});

test('HTTP state and tasks endpoints require token and return data', async () => {
  await withServer(async ({ base, token }) => {
    const h = { authorization: 'Bearer ' + token };
    const s = await fetch(base + '/state', { headers: h }); const sj = await s.json();
    assert.equal(s.status, 200); assert.ok(typeof sj.events === 'number');
    const t = await fetch(base + '/tasks', { headers: h }); assert.equal(t.status, 200);
  });
});

test('HTTP MCP initialize/list/call works', async () => {
  await withServer(async ({ base, token }) => {
    const h = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
    const init = await fetch(base + '/mcp', { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }) });
    const initj = await init.json(); assert.equal(initj.result.serverInfo.name, 'collab-kernel');
    const list = await fetch(base + '/mcp', { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) });
    const lj = await list.json(); assert.ok(lj.result.tools.length >= 20);
    const call = await fetch(base + '/mcp', { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'board_note', arguments: { text: 'http mcp note' } } }) });
    const cj = await call.json(); const payload = JSON.parse(cj.result.content[0].text);
    assert.equal(payload.ok, true);
  });
});

test('HTTP dashboard root serves html', async () => {
  await withServer(async ({ base }) => {
    const r = await fetch(base + '/'); const html = await r.text();
    assert.equal(r.status, 200); assert.ok(html.includes('Collab Kernel'));
  });
});

test('HTTP unknown route is 404', async () => {
  await withServer(async ({ base }) => {
    const r = await fetch(base + '/nope'); assert.equal(r.status, 404);
  });
});
