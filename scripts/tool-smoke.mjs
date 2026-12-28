// Exercise every retained MCP capability once against an isolated kernel home.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Kernel, loadPolicy } from '../core.mjs';
import { TOOL_DEFS, callTool } from '../tools.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-tools-'));
const policyPath = process.env.COLLAB_POLICY || path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'policy.json');
const k = new Kernel(path.join(home, 'data', 'ledger.db'), loadPolicy(policyPath), { home });
const token = k.issueToken('default', 'smoke', 3600);
const ctx = { actor: 'smoke', tenant: 'default', token };
k.reconcile();
const args = {
  board_status: {}, board_timeline: { limit: 5 }, board_note: { text: 'smoke note', project: 'p' },
  board_claim: { key: 'smoke-task', title: 'Smoke' }, board_task_define: { key: 'smoke-task', title: 'Smoke', project: 'p' },
  board_verify: { ref: 'smoke-task', verdict: 'pass', summary: 'ok' }, board_task: { ref: 'smoke-task' }, board_tasks: {},
  board_assign: { ref: 'smoke-task', to: 'agent2' }, board_progress: { ref: 'smoke-task', percent: 50 },
  board_message: { to: 'agent2', body: 'hi', project: 'p' }, board_inbox: {}, board_mark_read: { all: true },
  board_outbox: {}, board_handoffs: {}, board_decision: { title: 'D', rationale: 'R', project: 'p' },
  board_evidence: { ref: 'D:/x', note: 'n', target: 'task:smoke-task', project: 'p' }, board_evidence_list: {},
  board_file_changed: { path: 'D:/x', change: 'modified' }, board_risk: { title: 'risk1' },
  board_resolve_risk: { ref: 'risk1', status: 'closed', note: 'ok' }, board_handoff: { to: 'agent2', summary: 'handoff' },
  session_start: { label: 'smoke' }, session_stop: {}, skill_search: { query: 'collab', k: 3 }, skill_load: { name: 'collab-kernel' },
  event_append: { kind: 'note', payload: { summary: 'generic' } }, event_query: { limit: 5 }
};
const results = {};
let okCount = 0;
for (const t of TOOL_DEFS) {
  const a = args[t.name] || {};
  let r;
  try { r = callTool(k, t.name, a, ctx); } catch (e) { r = { ok: false, error: e.message }; }
  const ok = !(r && r.ok === false);
  if (ok) okCount++;
  results[t.name] = { ok, error: r?.error || null };
}
const out = { generatedAt: new Date().toISOString(), capabilities: TOOL_DEFS.length, ok: okCount, failed: TOOL_DEFS.length - okCount, results, check: k.check() };
fs.writeFileSync(path.join(home, 'tool-smoke.json'), JSON.stringify(out, null, 2));
fs.mkdirSync('D:/ZCode/黑板/协作机制重构-20261227/bench', { recursive: true });
fs.writeFileSync('D:/ZCode/黑板/协作机制重构-20261227/bench/tool-smoke.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify({ capabilities: out.capabilities, ok: out.ok, failed: out.failed, failedNames: Object.entries(results).filter(([, v]) => !v.ok).map(([n]) => n) }));
k.db.close();
fs.rmSync(home, { recursive: true, force: true });
