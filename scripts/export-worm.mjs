// E4-02 WORM export: write an append-only audit export with redactions applied, read-only file + manifest.
// Usage: node scripts/export-worm.mjs [--out FILE] [--manifest FILE]
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const here = path.dirname(fileURLToPath(import.meta.url));
const home = process.env.COLLAB_HOME || path.resolve(here, '..');
const out = arg('out', path.join(home, 'worm-audit-' + new Date().toISOString().slice(0, 10) + '.jsonl'));
const manifestPath = arg('manifest', out.replace(/\.jsonl$/, '') + '.manifest.json');
const k = new Kernel(path.join(home, 'data', 'ledger.db'), loadPolicy(path.join(home, 'policy.json')), { home });
const chain = k.verifyChain();
if (!chain.ok) { console.error(JSON.stringify({ ok: false, error: 'chain-broken', chain })); process.exit(1); }
const events = k.exportAll();
const redactions = new Map();
for (const e of events) {
  if (e.kind !== 'redaction') continue;
  const p = typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload;
  if (p && p.target_seq) redactions.set(Number(p.target_seq), String(p.reason || 'redacted'));
}
const body = events.map((e) => {
  const r = redactions.get(Number(e.seq));
  return JSON.stringify(r ? { ...e, payload: { redacted: true, reason: r }, redacted: true } : e);
}).join('\n') + '\n';
fs.writeFileSync(out, body);
try { fs.chmodSync(out, 0o444); } catch {}
const buf = fs.readFileSync(out);
const manifest = {
  generatedAt: new Date().toISOString(),
  kind: 'worm-audit-export',
  events: events.length,
  redactionsApplied: redactions.size,
  head: k.head(),
  chain: { ok: chain.ok, count: chain.count, headHash: chain.headHash },
  export: { path: out, bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), readOnly: true },
};
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
k.db.close();
console.log(JSON.stringify(manifest, null, 2));
