// T4 (2026-12-28): import read-only documentation layers (memory/ + team docs) into the kernel ledger.
// Idempotent by (path, sha256, part); source files stay untouched (dual-run).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const home = process.env.COLLAB_HOME || path.resolve(here, '..');
const k = new Kernel(path.join(home, 'data', 'ledger.db'), loadPolicy(path.join(home, 'policy.json')), { home });
const token = k.issueToken('default', 'docs-import', 3600);
const CHUNK_CHARS = 12000;

const sources = [
  ['D:/AgentHub/memory/facts', 'memory.fact'],
  ['D:/AgentHub/memory/procedures', 'memory.procedure'],
  ['D:/AgentHub/memory/lessons', 'memory.lesson'],
  ['D:/AgentHub/memory/profile', 'memory.profile'],
  ['D:/AgentHub/team/AGENTS.md', 'team.constitution'],
  ['D:/AgentHub/team/inbox', 'team.inbox'],
  ['D:/AgentHub/team/tasks', 'team.task'],
];

function walk(p, out) {
  let st; try { st = fs.lstatSync(p); } catch { return; }
  if (st.isSymbolicLink()) return;
  if (st.isFile()) { out.push(p); return; }
  if (!st.isDirectory()) return;
  for (const e of fs.readdirSync(p)) walk(path.join(p, e), out);
}

const existing = new Set();
{
  const r = k.query({ tenant: 'default', kind: 'doc.import', limit: 1000, token });
  for (const row of (r.rows || [])) {
    const p = row.payload || {};
    if (p.path && p.sha256) existing.add(`${p.path}|${p.sha256}|${p.part ?? 1}`);
  }
}

const summary = { files: 0, chunks_added: 0, chunks_skipped: 0, bytes: 0, byCategory: {} };
for (const [src, category] of sources) {
  if (!fs.existsSync(src)) continue;
  const files = [];
  walk(src, files);
  for (const f of files) {
    let buf; try { buf = fs.readFileSync(f); } catch { continue; }
    if (buf.length > 5 * 1024 * 1024) continue;
    const text = buf.toString('utf8');
    const sha = createHash('sha256').update(buf).digest('hex');
    const parts = Math.max(1, Math.ceil(text.length / CHUNK_CHARS));
    summary.files++;
    summary.bytes += buf.length;
    summary.byCategory[category] = (summary.byCategory[category] || 0) + 1;
    for (let i = 0; i < parts; i++) {
      const part = i + 1;
      const key = `${f}|${sha}|${part}`;
      if (existing.has(key)) { summary.chunks_skipped++; continue; }
      const content = text.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS);
      const payload = { path: f, category, sha256: sha, bytes: buf.length, part, parts, content };
      const r = k.append({ tenant: 'default', actor: 'docs-import', kind: 'doc.import', payload, token });
      if (r.ok) { summary.chunks_added++; existing.add(key); }
      else { console.error('append failed', f, r.error); }
    }
  }
}
summary.total_doc_events = k.db.prepare("SELECT count(*) c FROM events WHERE kind='doc.import'").get().c;
summary.check_ok = k.check().ok;
console.log(JSON.stringify(summary, null, 2));
k.db.close();
