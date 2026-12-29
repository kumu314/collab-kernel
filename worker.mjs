// E3-02 worker pool + sandbox: claim tasks that carry a cmd, run it with allowlist + timeout,
// record evidence, complete on exit 0. Single-process polling worker (run with --once for CI/tests).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Kernel, loadPolicy } from './core.mjs';

function taskCmd(k, key, token) {
  const card = k.task(key);
  if (!card.ok) return null;
  const created = (card.events || []).find((e) => e.kind === 'task.created');
  const p = created?.payload || {};
  if (!p.cmd) return null;
  return { cmd: String(p.cmd), cwd: p.cwd || null, title: card.task?.title || '' };
}

export function runWorker({ home, actor = 'worker', allow = null, timeoutMs = 60000, maxTasks = 10, once = false, pollMs = 2000, maxOutput = 4000 } = {}) {
  const policyPath = path.join(home, 'policy.json');
  const k = new Kernel(path.join(home, 'data', 'ledger.db'), loadPolicy(policyPath), { home });
  const token = k.issueToken('default', actor, 3600);
  const allowList = allow ?? (process.env.COLLAB_WORKER_ALLOW ? String(process.env.COLLAB_WORKER_ALLOW).split(',').map((s) => s.trim()).filter(Boolean).map((s) => new RegExp(s)) : []);
  const allowed = (cmd) => allowList.some((re) => (re instanceof RegExp ? re : new RegExp(re)).test(cmd));
  const results = [];

  const tick = () => {
    const list = k.tasks().tasks || [];
    const candidates = list.filter((t) => t.status === 'open' || t.status === 'released');
    for (const t of candidates) {
      if (results.length >= maxTasks) break;
      const meta = taskCmd(k, t.task_key, token);
      if (!meta) continue;
      if (!allowed(meta.cmd)) { results.push({ task: t.task_key, skipped: 'not-allowed', cmd: meta.cmd }); continue; }
      const claim = k.claim({ task: t.task_key, actor, token });
      if (!claim.ok) { results.push({ task: t.task_key, skipped: claim.error || 'claim-failed' }); continue; }
      k.progress({ task: t.task_key, percent: 5, actor, token });
      const t0 = Date.now();
      const r = spawnSync(meta.cmd, { shell: true, cwd: meta.cwd && fs.existsSync(meta.cwd) ? meta.cwd : home, timeout: timeoutMs, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, env: { ...process.env, COLLAB_TASK: t.task_key, COLLAB_ACTOR: actor } });
      const ms = Date.now() - t0;
      const out = String(r.stdout || '').slice(-maxOutput);
      const err = String(r.stderr || '').slice(-maxOutput);
      const exit = r.status === null ? -1 : r.status;
      k.append({ tenant: 'default', actor, kind: 'evidence', payload: { key: t.task_key, task: t.task_key, cmd: meta.cmd, exit, signal: r.signal || null, ms, stdout_tail: out, stderr_tail: err }, token });
      if (exit === 0) {
        k.complete({ task: t.task_key, actor, token, summary: `worker ok: ${meta.cmd} (${ms}ms)` });
        results.push({ task: t.task_key, ok: true, exit, ms });
      } else {
        k.append({ tenant: 'default', actor, kind: 'note', payload: { summary: `worker failed: ${meta.cmd} exit=${exit}`, key: t.task_key }, token });
        results.push({ task: t.task_key, ok: false, exit, ms });
      }
    }
    return results.length;
  };

  if (once) { tick(); try { k.db.close(); } catch {} }
  else {
    tick();
    const timer = setInterval(() => { try { tick(); } catch {} }, pollMs);
    timer.unref();
  }
  return { ok: results.every((r) => r.ok !== false), results, allow: allowList.length };
}
