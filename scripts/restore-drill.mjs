// E2-05 restore drill: verify a gzip ledger backup restores to a valid, chain-intact ledger.
// Usage: node scripts/restore-drill.mjs [--backup FILE] [--out FILE]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const here = path.dirname(fileURLToPath(import.meta.url));
const home = process.env.COLLAB_HOME || path.resolve(here, '..');
const backupDir = process.env.COLLAB_BACKUP_DIR || 'D:/AgentHub/_cold/kernel-backups';

function latestBackup() {
  if (!fs.existsSync(backupDir)) return null;
  const files = fs.readdirSync(backupDir).filter((f) => /^ledger-\d{8}\.db\.gz$/.test(f)).sort();
  return files.length ? path.join(backupDir, files[files.length - 1]) : null;
}

const src = arg('backup', latestBackup());
if (!src || !fs.existsSync(src)) { console.error(JSON.stringify({ ok: false, error: 'backup-not-found', src })); process.exit(1); }
const outPath = arg('out', path.join(home, 'restore-drill.last.json'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-restore-'));
let report;
try {
  const raw = zlib.gunzipSync(fs.readFileSync(src));
  fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'data', 'ledger.db'), raw);
  fs.copyFileSync(path.join(home, 'policy.json'), path.join(tmp, 'policy.json'));
  // actor HMAC keys are part of the restore set: without them signed kernel events fail verifyActor.
  if (fs.existsSync(path.join(home, 'keys'))) fs.cpSync(path.join(home, 'keys'), path.join(tmp, 'keys'), { recursive: true });
  const k = new Kernel(path.join(tmp, 'data', 'ledger.db'), loadPolicy(path.join(tmp, 'policy.json')), { home: tmp });
  const chk = k.check();
  const live = new Kernel(path.join(home, 'data', 'ledger.db'), loadPolicy(path.join(home, 'policy.json')), { home });
  const liveHead = live.head();
  live.db.close();
  report = {
    ok: !!(chk.ok && chk.chain?.ok),
    generatedAt: new Date().toISOString(),
    backup: { path: src, bytes: fs.statSync(src).size, sha256: createHash('sha256').update(fs.readFileSync(src)).digest('hex') },
    restored: { bytes: raw.length, events: chk.events, facts: chk.facts, chain_ok: !!chk.chain?.ok, chain_head: chk.chain?.headHash, sqlite_integrity: chk.sqlite_integrity },
    liveHead,
    lagEvents: Math.max(0, liveHead.seq - chk.events),
  };
  k.db.close();
} catch (e) {
  report = { ok: false, generatedAt: new Date().toISOString(), backup: src, error: e.message };
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);
