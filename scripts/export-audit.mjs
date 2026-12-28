// E1 audit export: write all events as JSONL + manifest (chain verified), for offline audit/compliance.
// Usage: node scripts/export-audit.mjs [--out FILE] [--manifest FILE]
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const here = path.dirname(fileURLToPath(import.meta.url));
const home = process.env.COLLAB_HOME || path.resolve(here, '..');
const out = arg('out', path.join(home, 'export-audit.jsonl'));
const manifestPath = arg('manifest', out.replace(/\.jsonl$/, '') + '.manifest.json');
const k = new Kernel(path.join(home, 'data', 'ledger.db'), loadPolicy(path.join(home, 'policy.json')), { home });
const chain = k.verifyChain();
if (!chain.ok) { console.error(JSON.stringify({ ok: false, error: 'chain-broken', chain })); process.exit(1); }
const rows = k.exportAll();
const body = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
fs.writeFileSync(out, body);
const buf = fs.readFileSync(out);
const manifest = {
  generatedAt: new Date().toISOString(),
  events: rows.length,
  head: k.head(),
  chain: { ok: chain.ok, count: chain.count, headHash: chain.headHash },
  export: { path: out, bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') },
};
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
k.db.close();
console.log(JSON.stringify(manifest, null, 2));
