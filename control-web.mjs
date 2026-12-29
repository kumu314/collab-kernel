// E3-04 Web control plane: read-only dashboard + approval/usage/tasks panels served from the ledger.
// Local-only bind; dashboard token is reader-scoped (query only); mutating approvals require admin CLI/HTTP.
import { adminSummary, listApprovals, billingReport, requestApproval, decideApproval } from './control.mjs';

export function controlHtml(k, tenant = 'default') {
  const token = k.issueToken(tenant, 'dashboard', 3600);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Collab Kernel · Control</title>
<style>body{font:14px/1.6 system-ui,Segoe UI,Microsoft YaHei,sans-serif;margin:0;background:#0b1220;color:#e2e8f0}header{padding:16px 26px;border-bottom:1px solid #1e293b;display:flex;justify-content:space-between;align-items:center}h1{font-size:17px;margin:0}.muted{color:#94a3b8}main{padding:20px 26px;display:grid;gap:18px}section{background:#111c33;border:1px solid #1e293b;border-radius:12px;padding:16px}.k{font-size:11px;letter-spacing:1px;color:#7dd3fc;text-transform:uppercase}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}.v{font-size:24px;font-weight:700;margin-top:4px}table{width:100%;border-collapse:collapse;margin-top:8px}td,th{text-align:left;padding:6px 8px;border-bottom:1px solid #1e293b;font-size:13px}code{color:#7dd3fc}.pill{padding:2px 8px;border-radius:99px;background:#1e293b;font-size:12px}</style></head><body>
<header><h1>Collab Kernel · 控制面</h1><span class="muted" id="ts">-</span></header><main>
<section><div class="k">Overview</div><div class="grid"><div><div class="k">Events</div><div class="v" id="events">-</div></div><div><div class="k">Tasks</div><div class="v" id="tasks">-</div></div><div><div class="k">Pending approvals</div><div class="v" id="pending">-</div></div><div><div class="k">Monthly tokens</div><div class="v" id="tokens">-</div></div></div></section>
<section><div class="k">Usage by model</div><div id="usage">-</div></section>
<section><div class="k">Approvals (human red line)</div><table><thead><tr><th>ID</th><th>Action</th><th>Status</th><th>Requested by</th><th>Decided by</th></tr></thead><tbody id="approvals"></tbody></table><p class="muted">Agent 只能申请；批准/驳回需 admin 角色（kumu）通过 CLI/HTTP。只读看板不提供审批按钮。</p></section>
<section><div class="k">Open tasks</div><div id="open"></div></section></main>
<script>const BOOT='${token}',T='${tenant}',esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const get=async(p)=>{const r=await fetch(p,{headers:{authorization:'Bearer '+BOOT}});return r.json()};async function load(){try{const [s,u,a]=await Promise.all([get('/state?tenant='+T),get('/billing-report?tenant='+T),get('/approvals?tenant='+T)]);document.getElementById('events').textContent=s.events||0;document.getElementById('tasks').textContent=(s.statuses||[]).reduce((x,y)=>x+(y.n||0),0);document.getElementById('pending').textContent=a.pending||0;document.getElementById('tokens').textContent=(u.totalTokens||0)+' / '+(u.quota||'∞');document.getElementById('usage').innerHTML=Object.entries(u.byModel||{}).map(([m,n])=>'<div><span class="pill">'+esc(m)+'</span> '+esc(n)+' tokens</div>').join('')||'<span class="muted">no usage yet</span>';document.getElementById('approvals').innerHTML=(a.approvals||[]).slice(0,20).map(x=>'<tr><td><code>'+esc(x.id)+'</code></td><td>'+esc(x.action)+'</td><td><span class="pill">'+esc(x.status)+'</span></td><td>'+esc(x.requested_by)+'</td><td>'+esc(x.decided_by||'-')+'</td></tr>').join('')||'<tr><td colspan="5" class="muted">no approvals</td></tr>';document.getElementById('open').innerHTML=(s.open||[]).map(x=>'<div><span class="pill">'+esc(x.status)+'</span> <code>'+esc(x.task_key)+'</code> '+esc(x.title||'')+'</div>').join('')||'<span class="muted">none</span>';document.getElementById('ts').textContent=new Date().toLocaleString()}catch(e){document.getElementById('ts').textContent='error: '+esc(e.message)}}load();setInterval(load,15000)</script></body></html>`;
}

export function wireControlRoutes(k, url, req, res, send, token, tenant, rateAllows) {
  if (url.pathname === '/control' || url.pathname === '/control/') {
    if (!rateAllows(tenant)) return send(res, 429, { ok: false, error: 'rate-limited' });
    return send(res, 200, controlHtml(k, tenant));
  }
  if (url.pathname === '/approvals' && req.method === 'GET') {
    if (!rateAllows(tenant)) return send(res, 429, { ok: false, error: 'rate-limited' });
    const g = k.gate({ tenant, operation: 'query', token });
    if (!g.allowed) return send(res, 401, { ok: false, error: g.reasons.join(',') });
    return send(res, 200, listApprovals(k, { tenant, token }));
  }
  if (url.pathname === '/billing-report' && req.method === 'GET') {
    if (!rateAllows(tenant)) return send(res, 429, { ok: false, error: 'rate-limited' });
    const g = k.gate({ tenant, operation: 'query', token });
    if (!g.allowed) return send(res, 401, { ok: false, error: g.reasons.join(',') });
    return send(res, 200, billingReport(k, { tenant }));
  }
  if (url.pathname === '/approvals' && req.method === 'POST') {
    if (!rateAllows(tenant)) return send(res, 429, { ok: false, error: 'rate-limited' });
    const a = JSON.parse(req._body || '{}');
    const target = a.id || (url.searchParams.get('id') || '');
    const actor = k.verifyToken(token)?.actor || 'anon';
    if (a.decision) return send(res, 200, decideApproval(k, { tenant, approver: actor, id: target, decision: a.decision, note: a.note || '' }));
    if (a.action) return send(res, 201, requestApproval(k, { tenant, actor, action: a.action, detail: a.detail || '' }));
    return send(res, 400, { ok: false, error: 'action-or-decision-required' });
  }
  return null;
}
