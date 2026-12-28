// Soak / volume test: continuous append + query + gate + chain verification.
// Usage: node scripts/soak.mjs --home <dir> --ops 100000 --out <json>
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { Kernel, loadPolicy } from '../core.mjs';

const arg = (n, d) => {
  const i = process.argv.indexOf('--' + n);
  return i >= 0 ? process.argv[i + 1] : d;
};
const home = arg('home', '');
const ops = Number(arg('ops', 100000));
const out = arg('out', '');
if (!home) { console.error('--home required'); process.exit(2); }
const policyPath = path.join(home, 'policy.json');
const policy = loadPolicy(policyPath);
const dbDir = path.join(home, 'data'); fs.mkdirSync(dbDir, { recursive: true });
const k = new Kernel(path.join(dbDir, 'ledger.db'), policy, { home });
const token = k.issueToken('default', 'soak', 86400);
const writeMs = [], queryMs = [], gateMs = [];
let errors = 0, chainChecks = 0, chainBad = 0;
const t0 = performance.now();
for (let i = 0; i < ops; i++) {
  const tw = performance.now();
  const r = k.append({ tenant: 'default', actor: 'soak', kind: 'note', payload: { summary: 'soak-' + i, i, pad: 'x'.repeat(180) }, token });
  writeMs.push(performance.now() - tw);
  if (!r.ok) errors++;
  if (i % 50 === 0) {
    const tq = performance.now();
    const q = k.query({ tenant: 'default', limit: 10, token });
    queryMs.push(performance.now() - tq);
    if (!q.ok) errors++;
  }
  if (i % 10 === 0) {
    const tg = performance.now();
    const g = k.gate({ tenant: 'default', actor: 'soak', kind: 'note', payloadBytes: 100, token });
    gateMs.push(performance.now() - tg);
    if (!g.allowed) errors++;
  }
  if (i % 10000 === 0 && i > 0) { chainChecks++; if (!k.verifyChain().ok) chainBad++; }
}
chainChecks++; if (!k.verifyChain().ok) chainBad++;
const totalMs = performance.now() - t0;
const pct = (arr, p) => { const a = [...arr].sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.ceil(p * a.length) - 1)] : 0; };
const c = k.check();
const report = {
  generatedAt: new Date().toISOString(),
  ops, total_ms: +totalMs.toFixed(1), rate_per_s: +(ops / (totalMs / 1000)).toFixed(1),
  errors, chain_checks: chainChecks, chain_bad: chainBad,
  check_ok: c.ok, events: c.events, sqlite_integrity: c.sqlite_integrity,
  p50_write_ms: +pct(writeMs, 0.5).toFixed(3), p95_write_ms: +pct(writeMs, 0.95).toFixed(3), p99_write_ms: +pct(writeMs, 0.99).toFixed(3),
  p50_query_ms: +pct(queryMs, 0.5).toFixed(3), p95_query_ms: +pct(queryMs, 0.95).toFixed(3),
  p95_gate_ms: +pct(gateMs, 0.95).toFixed(4),
  rss_mb: +(process.memoryUsage().rss / 1048576).toFixed(1),
  db_bytes: fs.existsSync(path.join(dbDir, 'ledger.db')) ? fs.statSync(path.join(dbDir, 'ledger.db')).size : 0,
  slo: c.ok && errors === 0 && pct(writeMs, 0.95) <= policy.slo.p95_write_ms && pct(queryMs, 0.95) <= policy.slo.p95_query_ms
};
if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(report, null, 2)); }
console.log(JSON.stringify(report, null, 2));
k.db.close();
process.exit(report.slo ? 0 : 1);
