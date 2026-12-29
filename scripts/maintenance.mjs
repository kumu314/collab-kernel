// Daily maintenance: ecosystem skill update (best effort) + reconcile skill index + verify ledger + VACUUM backup + prune.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const home = process.env.COLLAB_HOME || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backupDir = process.env.COLLAB_BACKUP_DIR || 'D:/AgentHub/_cold/kernel-backups';
fs.mkdirSync(backupDir, { recursive: true });
// 2026-12-28: skills.sh ecosystem update merged into maintenance (old skills-auto-update disabled).
// Best effort only: npm/npx can be unavailable; a failure must not block reconcile/check/backup.
// Use the D: npm's npx-cli.js directly — the AppData npx shim is broken on node 26 (missing make-fetch-happen cache).
let ecosystem = { attempted: true, ok: false, code: null, tail: '' };
try {
  const npxCli = 'D:/node.js/node_modules/npm/bin/npx-cli.js';
  if (fs.existsSync(npxCli)) {
    const r = spawnSync(process.execPath, [npxCli, '--yes', 'skills', 'update', '-g'], { encoding: 'utf8', timeout: 120000, env: { ...process.env, npm_config_cache: process.env.npm_config_cache || 'D:/AgentHub/cache/npm-cache' } });
    ecosystem.code = r.status;
    ecosystem.ok = r.status === 0;
    ecosystem.tail = [r.stdout || '', r.stderr || ''].join('\n').trim().split(/\r?\n/).slice(-4).join('\n');
  } else {
    ecosystem.error = 'npx-cli.js not found at ' + npxCli;
  }
} catch (e) { ecosystem.error = e.message; }
const k = new Kernel(path.join(home, 'data', 'ledger.db'), loadPolicy(path.join(home, 'policy.json')), { home });
const rec = k.reconcile();
const chk = k.check();
let availability = false;
try { const hr = await fetch('http://127.0.0.1:4321/healthz', { signal: AbortSignal.timeout(3000) }); availability = hr.ok; } catch {}
const sloDaily = { date: new Date().toISOString().slice(0, 10), at: new Date().toISOString(), availability, chain_ok: !!chk.chain?.ok, check_ok: !!chk.ok, events: chk.events, sqlite_integrity: chk.sqlite_integrity ?? null };
fs.appendFileSync(path.join(home, 'slo-history.jsonl'), JSON.stringify(sloDaily) + '\n');
const stamp = new Date().toISOString().slice(0, 10).replaceAll('-', '');
const dest = path.join(backupDir, `ledger-${stamp}.db`);
const bak = k.backup(dest);
// 2026-12-28 (T1): store backups gzip-compressed to keep the cold footprint <= 63.4 MiB.
const gzDest = dest + '.gz';
const gzBuf = zlib.gzipSync(fs.readFileSync(dest), { level: 9 });
fs.writeFileSync(gzDest, gzBuf);
try { fs.unlinkSync(dest); } catch {}
const out = {
  generatedAt: new Date().toISOString(), home, ecosystem, reconcile: rec, check: chk, sloDaily,
  backup: { dest: gzDest, bytes: gzBuf.length, rawBytes: bak.bytes, sha256: createHash('sha256').update(gzBuf).digest('hex') }
};
fs.writeFileSync(path.join(home, 'maintenance.last.json'), JSON.stringify(out, null, 2));
// retention: keep the newest KEEP_BACKUPS gz files (default 2); older generated backups are removed
// (they are reproducible from the ledger; keeps the cold footprint inside the 63.4 MiB budget).
const keep = Number(process.env.COLLAB_KEEP_BACKUPS || 2);
const baks = fs.readdirSync(backupDir).filter(f => /^ledger-\d{8}\.db\.gz$/.test(f)).sort().reverse();
for (const f of baks.slice(keep)) { try { fs.unlinkSync(path.join(backupDir, f)); } catch {} }
for (const f of fs.readdirSync(backupDir).filter(f => /^ledger-\d{8}\.db$/.test(f))) { try { fs.unlinkSync(path.join(backupDir, f)); } catch {} }
k.db.close();
console.log(JSON.stringify(out, null, 2));
process.exit(chk.ok ? 0 : 1);
