// E3-03 model gateway: OpenAI-compatible chat proxy with per-tenant token quota + usage ledger.
import path from 'node:path';
import { Kernel, loadPolicy } from './core.mjs';

export function monthStartIso(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

export function tenantTokenUsage(k, tenant, token, sinceIso = monthStartIso()) {
  const r = k.query({ tenant, kind: 'usage', limit: 1000, token });
  let total = 0;
  for (const row of (r.rows || [])) if (String(row.ts || '') >= sinceIso) total += Number(row.payload?.total_tokens || 0);
  return total;
}

export async function gatewayChat({ home, tenant = 'default', actor = 'gateway', model, messages, maxTokens = 256, upstreamUrl = process.env.COLLAB_UPSTREAM_URL || 'http://127.0.0.1:3425/v1', apiKey = process.env.COLLAB_UPSTREAM_KEY || null, fetchImpl = fetch } = {}) {
  const k = new Kernel(path.join(home, 'data', 'ledger.db'), loadPolicy(path.join(home, 'policy.json')), { home });
  try {
    const token = k.issueToken(tenant, actor, 3600);
    const quota = Number(k.policy.slo?.quota?.monthlyTokensPerTenant || 0);
    const used = quota ? tenantTokenUsage(k, tenant, token) : 0;
    if (quota && used >= quota) return { ok: false, error: 'quota-exceeded', used, quota };
    const r = await fetchImpl(String(upstreamUrl).replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: 'Bearer ' + apiKey } : {}) },
      body: JSON.stringify({ model, messages, max_tokens: maxTokens }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: 'upstream-' + r.status, detail: j?.error?.message || null };
    const u = j.usage || {};
    const total = Number(u.total_tokens || ((u.prompt_tokens || 0) + (u.completion_tokens || 0)) || 0);
    const ev = k.append({ tenant, actor, kind: 'usage', payload: { model, prompt_tokens: u.prompt_tokens || 0, completion_tokens: u.completion_tokens || 0, total_tokens: total, tenant }, token });
    return { ok: true, content: j.choices?.[0]?.message?.content ?? null, model, usage: { prompt_tokens: u.prompt_tokens || 0, completion_tokens: u.completion_tokens || 0, total_tokens: total }, event: ev.seq, used_after: used + total, quota };
  } finally { try { k.db.close(); } catch {} }
}
