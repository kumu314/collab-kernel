// E3-04 control plane (summary + approvals) and E4-01 usage/billing report.
// Approvals implement the human red line: only an admin-role actor (kumu/admin) can approve/reject;
// agents can only request. Every transition is an append-only ledger event (kind=approval).

export function adminSummary(k, { tenant = 'default' } = {}) {
  const token = k.issueToken(tenant, 'admin', 3600);
  const state = k.state(tenant);
  const tasks = k.tasks().tasks || [];
  const byStatus = {};
  for (const t of tasks) byStatus[t.status] = (byStatus[t.status] || 0) + 1;
  const u = k.query({ tenant, kind: 'usage', limit: 1000, token });
  const usageByModel = {};
  let totalTokens = 0;
  for (const r of (u.rows || [])) {
    const m = r.payload?.model || 'unknown';
    const n = Number(r.payload?.total_tokens || 0);
    usageByModel[m] = (usageByModel[m] || 0) + n;
    totalTokens += n;
  }
  const apr = listApprovals(k, { tenant, token });
  const quota = k.policy.slo?.quota?.monthlyTokensPerTenant ?? null;
  return {
    ok: true, tenant, tenants: k.policy.tenants,
    events: state.events, tasks: tasks.length, byStatus,
    usage: { totalTokens, byModel: usageByModel, quota, remaining: quota === null ? null : Math.max(0, quota - totalTokens) },
    approvals: { total: apr.approvals.length, pending: apr.pending },
  };
}

export function listApprovals(k, { tenant = 'default', token = null } = {}) {
  const t = token || k.issueToken(tenant, 'admin', 3600);
  const rows = k.query({ tenant, kind: 'approval', limit: 1000, token: t }).rows || [];
  const map = new Map();
  for (const r of [...rows].reverse()) {
    const p = r.payload || {};
    if (!p.id) continue;
    const cur = map.get(p.id) || { id: p.id, status: 'pending' };
    if (p.status === 'pending') {
      cur.action = p.action; cur.detail = p.detail; cur.requested_at = p.requested_at; cur.requested_by = r.actor;
    } else {
      cur.status = p.status; cur.decided_by = r.actor; cur.decided_at = p.decided_at; cur.note = p.note || '';
    }
    map.set(p.id, cur);
  }
  const approvals = [...map.values()];
  return { ok: true, approvals, pending: approvals.filter((x) => x.status === 'pending').length };
}

export function requestApproval(k, { tenant = 'default', actor = 'agent', action, detail = '', id = null } = {}) {
  if (!action) return { ok: false, error: 'action-required' };
  const token = k.issueToken(tenant, actor, 3600);
  const aid = id || ('apr_' + Math.random().toString(36).slice(2, 10));
  const r = k.append({ tenant, actor, kind: 'approval', payload: { id: aid, status: 'pending', action, detail, requested_at: new Date().toISOString() }, token });
  return r.ok ? { ok: true, id: aid, seq: r.seq } : r;
}

export function decideApproval(k, { tenant = 'default', approver = 'kumu', id, decision, note = '' } = {}) {
  if (!id) return { ok: false, error: 'id-required' };
  const role = k.policy.roles?.actorRoles?.[approver] || (Array.isArray(k.policy.roles?.[approver]) ? approver : null);
  if (role !== 'admin') return { ok: false, error: 'approver-must-be-admin', approver };
  if (!['approved', 'rejected'].includes(decision)) return { ok: false, error: 'bad-decision' };
  const token = k.issueToken(tenant, approver, 3600);
  const r = k.append({ tenant, actor: approver, kind: 'approval', payload: { id, status: decision, note, decided_at: new Date().toISOString() }, token });
  return r.ok ? { ok: true, id, decision, seq: r.seq } : r;
}

export function billingReport(k, { tenant = 'default' } = {}) {
  const token = k.issueToken(tenant, 'admin', 3600);
  const u = k.query({ tenant, kind: 'usage', limit: 1000, token });
  const byModel = {}, byDay = {};
  let totalTokens = 0;
  for (const r of (u.rows || [])) {
    const p = r.payload || {};
    const n = Number(p.total_tokens || 0);
    const m = p.model || 'unknown';
    const d = String(r.ts || '').slice(0, 10);
    totalTokens += n;
    byModel[m] = (byModel[m] || 0) + n;
    byDay[d] = (byDay[d] || 0) + n;
  }
  const price = Number(k.policy.slo?.pricing?.per1kTokensUSD || 0);
  const quota = k.policy.slo?.quota?.monthlyTokensPerTenant ?? null;
  return {
    ok: true, tenant, totalTokens, byModel, byDay,
    quota, remaining: quota === null ? null : Math.max(0, quota - totalTokens),
    pricing: { per1kTokensUSD: price }, estimatedCostUSD: price ? +((totalTokens / 1000) * price).toFixed(6) : 0,
    note: 'tokens from ledger usage events; cost uses policy.slo.pricing.per1kTokensUSD (0 if unset)',
  };
}
