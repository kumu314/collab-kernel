// E3-04 control-plane summary + E4-01 usage/billing report (read-only aggregations from the ledger).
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
  const approvals = k.query({ tenant, kind: 'approval', limit: 100, token }).rows || [];
  const quota = k.policy.slo?.quota?.monthlyTokensPerTenant ?? null;
  return {
    ok: true, tenant, tenants: k.policy.tenants,
    events: state.events, tasks: tasks.length, byStatus,
    usage: { totalTokens, byModel: usageByModel, quota, remaining: quota === null ? null : Math.max(0, quota - totalTokens) },
    approvals: approvals.length,
  };
}
