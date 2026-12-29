// E4-03 evidence pack: collect chain/tests/SLO/policy/export hashes into one JSON + markdown summary.
// Usage: node scripts/evidence-pack.mjs [--out FILE]
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const here = path.dirname(fileURLToPath(import.meta.url));
const home = process.env.COLLAB_HOME || path.resolve(here, '..');
const out = arg('out', path.join(home, 'evidence-pack-' + new Date().toISOString().slice(0, 10) + '.json'));
const shaFile = (p) => { try { return createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } catch { return null; } };
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

const k = new Kernel(path.join(home, 'data', 'ledger.db'), loadPolicy(path.join(home, 'policy.json')), { home });
const check = k.check();
const chain = k.verifyChain();
k.db.close();
const slo = fs.existsSync(path.join(home, 'slo-history.jsonl')) ? fs.readFileSync(path.join(home, 'slo-history.jsonl'), 'utf8').trim().split(/\r?\n/).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
const ci = readJson(path.join(home, 'ci-gate.json'));
const pack = {
  generatedAt: new Date().toISOString(),
  ledger: { ok: check.ok, events: check.events, facts: check.facts, chain_ok: chain.ok, chain: { count: chain.count, headHash: chain.headHash } },
  tests: ci?.tests || null,
  sloDays: slo.length,
  sloLast: slo[slo.length - 1] || null,
  files: {
    policy: { path: path.join(home, 'policy.json'), sha256: shaFile(path.join(home, 'policy.json')) },
    openapi: { path: path.join(home, 'openapi.json'), sha256: shaFile(path.join(home, 'openapi.json')) },
    core: { path: path.join(home, 'core.mjs'), sha256: shaFile(path.join(home, 'core.mjs')) },
  },
  auditExports: fs.readdirSync(home).filter((f) => /^worm-audit-.*\.manifest\.json$/.test(f)).map((f) => ({ file: f, manifest: readJson(path.join(home, f)) })),
};
fs.writeFileSync(out, JSON.stringify(pack, null, 2));
const md = [
  '# Evidence Pack (SOC2-style)', '', '- generated: ' + pack.generatedAt,
  '- ledger: ok=' + pack.ledger.ok + ', events=' + pack.ledger.events + ', chain_ok=' + pack.ledger.chain_ok + ', head=' + pack.ledger.chain.headHash,
  '- tests: ' + JSON.stringify(pack.tests), '- SLO days recorded: ' + pack.sloDays + ' (last: ' + JSON.stringify(pack.sloLast) + ')',
  '- policy sha256: ' + pack.files.policy.sha256, '- openapi sha256: ' + pack.files.openapi.sha256,
  '- audit exports: ' + pack.auditExports.length,
].join('\n') + '\n';
fs.writeFileSync(out.replace(/\.json$/, '.md'), md);
console.log(md);
