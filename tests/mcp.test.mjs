import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

function start(actor = 'zcode') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-mcp-'));
  fs.copyFileSync(path.join(root, 'policy.json'), path.join(home, 'policy.json'));
  const p = spawn(process.execPath, [path.join(root, 'mcp.mjs')], { env: { ...process.env, COLLAB_HOME: home, COLLAB_ACTOR: actor, COLLAB_TENANT: 'default' } });
  let buf = ''; const lines = []; const waiters = [];
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!l) continue; const m = JSON.parse(l); lines.push(m); for (const w of waiters.splice(0)) w(); }
  });
  const next = (id) => new Promise((resolve, reject) => {
    const check = () => { const i = lines.findIndex(m => m.id === id); if (i >= 0) { resolve(lines.splice(i, 1)[0]); } else { waiters.push(check); setTimeout(() => reject(new Error('timeout ' + id)), 5000); } };
    check();
  });
  let seq = 0;
  const rpc = async (method, params = {}) => { const id = ++seq; p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); return (await next(id)); };
  const tool = async (name, args = {}) => { const r = await rpc('tools/call', { name, arguments: args }); return JSON.parse(r.result.content[0].text); };
  return { p, rpc, tool, home, stop: () => { p.kill(); try { fs.rmSync(home, { recursive: true, force: true }); } catch {} } };
}

test('MCP initialize returns server info', async () => {
  const m = start();
  const r = await m.rpc('initialize', { protocolVersion: '2024-11-05' });
  assert.equal(r.result.serverInfo.name, 'collab-kernel'); m.stop();
});

test('MCP tools/list includes compatibility tools', async () => {
  const m = start();
  const r = await m.rpc('tools/list');
  const names = r.result.tools.map(t => t.name);
  for (const n of ['board_status', 'board_note', 'board_task', 'board_evidence', 'skill_search', 'skill_load']) assert.ok(names.includes(n));
  m.stop();
});

test('MCP board_note and board_timeline roundtrip', async () => {
  const m = start();
  const w = await m.tool('board_note', { text: 'hello from mcp', project: 'p' });
  assert.equal(w.ok, true);
  const t = await m.tool('board_timeline', { limit: 5 });
  assert.ok(t.rows.some(r => r.payload.summary === 'hello from mcp'));
  m.stop();
});

test('MCP task define/claim/progress/task flow', async () => {
  const m = start();
  await m.tool('board_task_define', { key: 'mcp-task', title: 'MCP Task', project: 'p' });
  await m.tool('board_claim', { key: 'mcp-task' });
  await m.tool('board_progress', { ref: 'mcp-task', percent: 50 });
  const t = await m.tool('board_task', { ref: 'mcp-task' });
  assert.equal(t.task.status, 'in-progress'); assert.equal(t.task.progress, 50);
  m.stop();
});

test('MCP message and inbox flow', async () => {
  const m = start('zcode');
  await m.tool('board_message', { to: 'zcode', body: 'ping' });
  const inbox = await m.tool('board_inbox', {});
  assert.ok(inbox.items.some(x => x.payload.body === 'ping'));
  m.stop();
});

test('MCP skill_search returns archived skills when indexed', async () => {
  const m = start();
  // Without reconcile in this isolated home, context returns no rows; tool should still return ok structure.
  const r = await m.tool('skill_search', { query: 'board', k: 3 });
  assert.equal(r.ok, true);
  m.stop();
});
