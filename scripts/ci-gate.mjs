// Local CI gate: syntax, tests, ledger check, skill budget, acceptance invariants.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = process.env.COLLAB_HOME || root;
const policyPath = path.join(home, 'policy.json');
const dbPath = path.join(home, 'data', 'ledger.db');
const steps = [];
function run(name, cmd, args, opts = {}) {
  const t0 = performance.now();
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', timeout: 180000, ...opts });
  steps.push({ name, exit: r.status, ok: r.status === 0, ms: +(performance.now() - t0).toFixed(1), tail: (r.stdout || '').trim().split('\n').slice(-4).join('\n') });
  return r;
}
for (const f of ['core.mjs', 'cli.mjs', 'mcp.mjs', 'tools.mjs']) run('syntax:' + f, process.execPath, ['--check', path.join(root, f)]);
const tests = run('tests', process.execPath, ['--test', 'tests/'], { cwd: root });
let pass = 0, fail = 0;
for (const line of (tests.stdout || '').split('\n')) {
  const m = line.match(/^ℹ pass (\d+)/); if (m) pass = Number(m[1]);
  const n = line.match(/^ℹ fail (\d+)/); if (n) fail = Number(n[1]);
}
let ledger = { ok: false };
try {
  const k = new Kernel(dbPath, loadPolicy(policyPath), { home });
  ledger = k.check();
  const stats = k.skillStats();
  const tokenBudget = { active_tokens: stats.active.estimated_tokens, active_catalog_tokens_zcode_two_roots: stats.active.estimated_tokens * 2 };
  ledger.skill_stats = stats;
  ledger.token_budget = tokenBudget;
  k.db.close();
} catch (e) { ledger.error = e.message; }
steps.push({ name: 'ledger:check', exit: ledger.ok ? 0 : 1, ok: !!ledger.ok, tail: JSON.stringify({ events: ledger.events, chain: ledger.chain?.ok, schema_extra: ledger.schema_extra, view_drift: ledger.view_drift }) });
const ok = steps.every(s => s.ok) && fail === 0 && pass >= 30;
const report = { generatedAt: new Date().toISOString(), ok, node: process.version, home, tests: { pass, fail }, ledger, steps };
fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
fs.writeFileSync(path.join(root, 'ci-gate.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(ok ? 0 : 1);
