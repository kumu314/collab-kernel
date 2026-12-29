#!/usr/bin/env node
// collab-kernel CLI - one entry point for the local collaboration ledger.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from './core.mjs';
import { runWorker } from './worker.mjs';
import { gatewayChat } from './gateway.mjs';
import { adminSummary, listApprovals, requestApproval, decideApproval, billingReport } from './control.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const home = path.resolve(process.env.COLLAB_HOME || here);
const dataDir = path.join(home, 'data');
const dbPath = path.join(dataDir, 'ledger.db');
const policyPath = process.env.COLLAB_POLICY || path.join(home, 'policy.json');
fs.mkdirSync(dataDir, { recursive: true });

const argv = process.argv.slice(2);
const cmd = argv[0] || 'help';
function getOpt(name, def) {
  const idx = argv.indexOf('--' + name);
  if (idx < 0) return def;
  const next = argv[idx + 1];
  if (next === undefined || next.startsWith('--')) return true;
  return next;
}
function getAll(name) {
  const out = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === '--' + name && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) out.push(argv[i + 1]);
  return out;
}
const actor = getOpt('actor', process.env.COLLAB_ACTOR || process.env.OCTOBOARD_AGENT || 'agent');
const tenant = getOpt('tenant', process.env.COLLAB_TENANT || 'default');
const asJson = argv.includes('--json');
const respond = (obj, code = 0) => { console.log(asJson ? JSON.stringify(obj, null, 2) : (obj.text || obj.state_text || JSON.stringify(obj, null, 2))); process.exitCode = obj && obj.ok === false ? (code || 1) : code; };

if (cmd === 'help' || cmd === '--help') {
  console.log(`collab-kernel <command> [options]
Commands:
  init
  append --kind K --project P --task T --summary "..." [--target X] [--payload JSON]
  register --task T [--project P] [--title ...] [--status done] [--progress 100] --evidence E [--why "..."] [--summary "..."]
  state | check | rebuild | metrics | export [--out FILE] | blob-put <file> | blob-get <sha> <out> | blob-stats
  query [--limit N] [--kind K] [--project P] [--task T] [--since N]
  timeline [--limit N]
  tasks [--status S] | task <ref>
  claim <task> | progress <task> <percent> | complete <task>
  import-legacy [--board4 FILE] [--board2 DB] [--facts FILE]
  reconcile | skills | context "query" [--k N] | skill-load <name> | fanout
  enroll <actor> | rotate-key <actor> | token [--actor A] [--tenant T]
  backup <dest> | restore <src>
  serve [--port 4321] [--host 127.0.0.1] | mcp
  worker [--once] [--allow REGEX,...] [--timeout MS] [--max N]
  gw-chat --model M --prompt "..." [--max-tokens N]
  admin-summary [--tenant T]
  approvals [--tenant T] | approval-request --action A [--detail D] | approval-decide <id> --decision approved|rejected [--approver kumu] [--note N]
  billing-report [--tenant T]
  redact <seq> --reason "..."
`);
  process.exit(0);
}

const k = new Kernel(dbPath, loadPolicy(policyPath), { home });
const token = k.issueToken(tenant, actor, 3600);
const base = { tenant, actor, token };

switch (cmd) {
  case 'init': {
    k.enroll(actor);
    const r = k.rebuild();
    respond({ ok: true, home, dbPath, actor, ...r }, 0); break;
  }
  case 'append': {
    const payloadRaw = getOpt('payload', null);
    let payload;
    if (payloadRaw) { payload = typeof payloadRaw === 'string' ? JSON.parse(payloadRaw) : payloadRaw; }
    else payload = { summary: getOpt('summary', ''), project: getOpt('project', ''), task: getOpt('task', ''), target: getOpt('target', '') };
    const r = k.append({ ...base, kind: getOpt('kind', 'note'), payload, ts: getOpt('ts', null) });
    respond(r, r.ok ? 0 : 1); break;
  }
  case 'register': {
    const ev = getAll('evidence');
    const r = k.register({ ...base, task: getOpt('task', ''), project: getOpt('project', ''), title: getOpt('title', ''),
      status: getOpt('status', 'done'), progress: Number(getOpt('progress', 100)), evidence: ev,
      why: getOpt('why', ''), summary: getOpt('summary', '') });
    respond(r, r.ok ? 0 : 1); break;
  }
  case 'state': {
    const s = k.state(tenant);
    if (asJson) respond({ ok: true, ...s });
    else respond({ ok: true, state_text: s.text, text: s.text });
    break;
  }
  case 'check': {
    const r = k.check(); respond(r, r.ok ? 0 : 1); break;
  }
  case 'rebuild': respond(k.rebuild()); break;
  case 'export': {
    const rows = k.exportAll();
    const out = getOpt('out', null);
    if (out) fs.writeFileSync(out, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    respond({ ok: true, exported: rows.length, out, head: k.head(), chain: k.verifyChain().ok });
    break;
  }
  case 'blob-put': {
    const f = argv[1];
    if (!f || !fs.existsSync(f)) { respond({ ok: false, error: 'file-not-found', file: f }, 1); break; }
    respond(k.blobPut(fs.readFileSync(f), { name: path.basename(f), tenant }));
    break;
  }
  case 'blob-get': {
    const sha = argv[1]; const outFile = argv[2] || null;
    const r = k.blobGet(sha);
    if (!r.ok) { respond(r, 1); break; }
    if (outFile) fs.writeFileSync(outFile, r.buffer);
    respond({ ok: true, sha256: r.sha256, bytes: r.bytes, out: outFile });
    break;
  }
  case 'blob-stats': respond(k.blobStats()); break;
  case 'metrics': respond({ ok: true, counters: k.metrics, chain: k.verifyChain(), slo: k.sloStatus(), state: k.state(tenant) }); break;
  case 'query': {
    const r = k.query({ tenant, limit: Number(getOpt('limit', 20)), kind: getOpt('kind', null), project: getOpt('project', null), task: getOpt('task', null), category: getOpt('category', null), since: Number(getOpt('since', 0)), token });
    if (asJson) respond(r); else respond({ ok: r.ok, text: (r.rows || []).map(x => `${x.seq} ${x.actor} ${x.kind} ${x.payload?.summary || x.payload?.title || ''}`).join('\n'), rows: r.rows });
    break;
  }
  case 'timeline': {
    const r = k.timeline(Number(getOpt('limit', 30)), tenant, token);
    respond(asJson ? r : { ok: r.ok, text: (r.rows || []).map(x => `#${x.seq} ${x.ts} ${x.actor} ${x.kind} ${x.payload?.summary || x.payload?.title || ''}`).join('\n'), rows: r.rows });
    break;
  }
  case 'tasks': {
    const r = k.tasks({ status: getOpt('status', null) });
    respond(asJson ? r : { ok: r.ok, text: r.tasks.map(t => `${t.task_key}\t${t.status}\t${t.progress}%\t${t.holder || '-'}\t${t.project || ''}`).join('\n'), tasks: r.tasks });
    break;
  }
  case 'task': {
    const r = k.task(argv[1] || getOpt('ref', '')); respond(r, r.ok ? 0 : 1); break;
  }
  case 'claim': {
    const r = k.claim({ task: argv[1], title: getOpt('title', ''), ...base }); respond(r, r.ok ? 0 : 1); break;
  }
  case 'progress': {
    const r = k.progress({ task: argv[1], percent: Number(argv[2]), ...base }); respond(r, r.ok ? 0 : 1); break;
  }
  case 'complete': {
    const r = k.complete({ task: argv[1], summary: getOpt('summary', ''), ...base }); respond(r, r.ok ? 0 : 1); break;
  }
  case 'import-legacy': {
    const out = { ok: true };
    const b4 = getOpt('board4', null); if (b4) out.board4 = k.importBoard4(b4, tenant);
    const b2 = getOpt('board2', null); if (b2) out.board2 = k.importBoard2(b2, tenant);
    const facts = getOpt('facts', null); if (facts) out.facts = k.importFacts(facts);
    out.rebuild = k.rebuild();
    out.check = k.check();
    respond(out, out.check.ok ? 0 : 1); break;
  }
  case 'reconcile': respond(k.reconcile()); break;
  case 'skills': respond(k.skillStats()); break;
  case 'context': {
    const q = argv[1] || getOpt('query', '');
    respond(k.context(q, Number(getOpt('k', 3)), true)); break;
  }
  case 'skill-load': respond(k.skillLoad(argv[1] || getOpt('name', '')), 0); break;
  case 'fanout': respond(k.fanout()); break;
  case 'enroll': respond(k.enroll(argv[1] || actor)); break;
  case 'rotate-key': respond(k.rotateActorKey(argv[1] || getOpt('actor', actor))); break;
  case 'token': respond({ ok: true, token: k.issueToken(tenant, actor, Number(getOpt('ttl', 3600))) }); break;
  case 'backup': {
    const dest = argv[1] || getOpt('dest', '');
    if (!dest) respond({ ok: false, error: 'dest-required' }, 1); else respond(k.backup(dest));
    break;
  }
  case 'restore': {
    const src = argv[1] || getOpt('src', '');
    if (!src || !fs.existsSync(src)) { respond({ ok: false, error: 'src-missing' }, 1); break; }
    k.db.close();
    for (const suffix of ['-wal', '-shm']) { try { fs.rmSync(dbPath + suffix, { force: true }); } catch {} }
    fs.copyFileSync(src, dbPath);
    const k2 = new Kernel(dbPath, loadPolicy(policyPath), { home });
    respond({ ok: k2.verifyChain().ok, restoredFrom: src, ...k2.check() }, k2.verifyChain().ok ? 0 : 1);
    k2.db.close();
    break;
  }
  case 'serve': {
    const port = Number(getOpt('port', 4321));
    const srv = await k.serve(port, { host: getOpt('host', '127.0.0.1') });
    if (getOpt('watch-legacy', 'on') !== 'off') {
      const b4 = 'D:/AgentHub/temp/usn-monitor/board4-final/events.jsonl';
      const b2 = 'D:/AgentHub/blackboard/.octoboard/board.db';
      let lastB4 = '', lastB2 = '';
      const tick = () => {
        try {
          if (fs.existsSync(b4)) { const st = fs.statSync(b4); const sig = st.size + ':' + st.mtimeMs; if (sig !== lastB4) { k.importBoard4(b4, 'default'); lastB4 = sig; } }
          if (fs.existsSync(b2)) { const st = fs.statSync(b2); const sig = st.size + ':' + st.mtimeMs; if (sig !== lastB2) { k.importBoard2(b2, 'default'); lastB2 = sig; } }
        } catch (e) { k.metrics.errors++; }
      };
      tick(); setInterval(tick, 5000).unref();
    }
    console.log(JSON.stringify({ ok: true, listening: srv.address().port, home }));
    break; // keep process alive
  }
  case 'mcp': {
    const mod = await import('./mcp.mjs');
    mod.startMcp({ home, policyPath, dbPath });
    break;
  }
  case 'worker': {
    const allow = getOpt('allow', null);
    const r = runWorker({ home, actor: getOpt('worker-actor', actor), allow: allow ? allow.split(',').map((s) => new RegExp(s.trim())) : null, timeoutMs: Number(getOpt('timeout', 60000)), maxTasks: Number(getOpt('max', 10)), once: argv.includes('--once') || getOpt('once', '') === 'true' });
    respond(r, r.ok ? 0 : 1); break;
  }
  case 'gw-chat': {
    const r = await gatewayChat({ home, tenant, actor: getOpt('gw-actor', actor), model: getOpt('model', ''), messages: [{ role: 'user', content: getOpt('prompt', '') }], maxTokens: Number(getOpt('max-tokens', 256)) });
    respond(r, r.ok ? 0 : 1); break;
  }
  case 'admin-summary': respond(adminSummary(k, { tenant: getOpt('tenant', tenant) })); break;
  case 'approvals': respond(listApprovals(k, { tenant: getOpt('tenant', tenant) })); break;
  case 'approval-request': respond(requestApproval(k, { tenant, actor, action: getOpt('action', ''), detail: getOpt('detail', '') }), 0); break;
  case 'approval-decide': respond(decideApproval(k, { tenant, approver: getOpt('approver', 'kumu'), id: argv[1] || getOpt('id', ''), decision: getOpt('decision', ''), note: getOpt('note', '') })); break;
  case 'billing-report': respond(billingReport(k, { tenant: getOpt('tenant', tenant) })); break;
  case 'redact': respond(k.append({ tenant, actor, kind: 'redaction', payload: { target_seq: Number(argv[1] || getOpt('seq', 0)), reason: getOpt('reason', '') }, token })); break;
  default:
    respond({ ok: false, error: 'unknown-command: ' + cmd }, 1);
}
if (cmd !== 'serve' && cmd !== 'mcp') { try { k.db.close(); } catch {} }
