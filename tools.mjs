// MCP tool definitions + dispatch shared by stdio mcp.mjs and HTTP /mcp.
const AGENT = { type: 'string', description: 'acting agent identity (defaults to server actor)' };

export const TOOL_DEFS = [
  { name: 'board_status', description: 'Read board status: open tasks, unread messages, open risks, recent history.', inputSchema: { type: 'object', properties: { slim: { type: 'boolean' }, recentLimit: { type: 'number' }, agent: AGENT } } },
  { name: 'board_timeline', description: 'Read the append-only hash-chained event timeline.', inputSchema: { type: 'object', properties: { limit: { type: 'number', default: 30 }, agent: AGENT } } },
  { name: 'board_note', description: 'Broadcast a status note.', inputSchema: { type: 'object', properties: { text: { type: 'string' }, project: { type: 'string' }, task: { type: 'string' }, tag: { type: 'string' }, noTaskReason: { type: 'string' }, agent: AGENT }, required: ['text'] } },
  { name: 'board_claim', description: 'Claim a task by key.', inputSchema: { type: 'object', properties: { key: { type: 'string' }, title: { type: 'string' }, agent: AGENT }, required: ['key'] } },
  { name: 'board_task_define', description: 'Create or update a task card.', inputSchema: { type: 'object', properties: { key: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' }, project: { type: 'string' }, stream: { type: 'string' }, impact: { type: 'string' }, riskLevel: { type: 'string' }, acceptance: { type: 'object' }, agent: AGENT }, required: ['key'] } },
  { name: 'board_verify', description: 'Record a verification outcome for a task.', inputSchema: { type: 'object', properties: { ref: { type: 'string' }, verdict: { type: 'string', enum: ['pass', 'fail'] }, level: { type: 'string' }, summary: { type: 'string' }, checks: { type: 'array' }, agent: AGENT }, required: ['ref', 'verdict'] } },
  { name: 'board_task', description: 'Get one task card by key or number.', inputSchema: { type: 'object', properties: { ref: { type: 'string' }, agent: AGENT }, required: ['ref'] } },
  { name: 'board_tasks', description: 'List all task cards.', inputSchema: { type: 'object', properties: { status: { type: 'string' }, agent: AGENT } } },
  { name: 'board_assign', description: 'Assign a task to an agent and leave a message.', inputSchema: { type: 'object', properties: { ref: { type: 'string' }, to: { type: 'string' }, agent: AGENT }, required: ['ref', 'to'] } },
  { name: 'board_progress', description: 'Report task progress 0-100.', inputSchema: { type: 'object', properties: { ref: { type: 'string' }, percent: { type: 'number' }, agent: AGENT }, required: ['ref', 'percent'] } },
  { name: 'board_message', description: 'Leave a message for an agent (or all).', inputSchema: { type: 'object', properties: { to: { type: 'string' }, body: { type: 'string' }, project: { type: 'string' }, task: { type: 'string' }, noTaskReason: { type: 'string' }, agent: AGENT }, required: ['to', 'body'] } },
  { name: 'board_inbox', description: 'Read messages/handoffs waiting for you; optionally ack them.', inputSchema: { type: 'object', properties: { includeRead: { type: 'boolean' }, markRead: { type: 'boolean' }, agent: AGENT } } },
  { name: 'board_mark_read', description: 'Ack one message or the whole inbox for your identity.', inputSchema: { type: 'object', properties: { messageId: { type: 'string' }, all: { type: 'boolean' }, agent: AGENT } } },
  { name: 'board_outbox', description: 'Direct messages you sent that are still unopened.', inputSchema: { type: 'object', properties: { agent: AGENT } } },
  { name: 'board_handoffs', description: 'Handoffs left for you.', inputSchema: { type: 'object', properties: { agent: AGENT } } },
  { name: 'board_decision', description: 'Record a decision and rationale.', inputSchema: { type: 'object', properties: { title: { type: 'string' }, rationale: { type: 'string' }, evidence: { type: 'string' }, relatedCommits: { type: 'array', items: { type: 'string' } }, relatedTasks: { type: 'array', items: { type: 'string' } }, project: { type: 'string' }, task: { type: 'string' }, noTaskReason: { type: 'string' }, agent: AGENT }, required: ['title'] } },
  { name: 'board_evidence', description: 'Attach evidence (path/url/log/test run).', inputSchema: { type: 'object', properties: { ref: { type: 'string' }, note: { type: 'string' }, target: { type: 'string' }, project: { type: 'string' }, task: { type: 'string' }, kind: { type: 'string' }, noTaskReason: { type: 'string' }, agent: AGENT }, required: ['ref'] } },
  { name: 'board_evidence_list', description: 'List evidence filtered by project/task/kind.', inputSchema: { type: 'object', properties: { project: { type: 'string' }, task: { type: 'string' }, kind: { type: 'string' } } } },
  { name: 'board_file_changed', description: 'Record a file change.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, change: { type: 'string' }, task: { type: 'string' }, project: { type: 'string' }, noTaskReason: { type: 'string' }, agent: AGENT }, required: ['path'] } },
  { name: 'board_risk', description: 'Flag an open risk.', inputSchema: { type: 'object', properties: { title: { type: 'string' }, severity: { type: 'string' }, project: { type: 'string' }, task: { type: 'string' }, noTaskReason: { type: 'string' }, agent: AGENT }, required: ['title'] } },
  { name: 'board_resolve_risk', description: 'Settle a risk card (open/mitigated/closed).', inputSchema: { type: 'object', properties: { ref: { type: 'string' }, status: { type: 'string' }, note: { type: 'string' }, agent: AGENT }, required: ['ref'] } },
  { name: 'board_handoff', description: 'Hand off work to another agent.', inputSchema: { type: 'object', properties: { to: { type: 'string' }, summary: { type: 'string' }, context: { type: 'string' }, relatedFiles: { type: 'array', items: { type: 'string' } }, openQuestions: { type: 'array', items: { type: 'string' } }, task: { type: 'string' }, project: { type: 'string' }, noTaskReason: { type: 'string' }, agent: AGENT }, required: ['to', 'summary'] } },
  { name: 'session_start', description: 'Start an execution session.', inputSchema: { type: 'object', properties: { label: { type: 'string' }, agent: AGENT } } },
  { name: 'session_stop', description: 'Close the active session.', inputSchema: { type: 'object', properties: { session: { type: 'string' }, agent: AGENT } } },
  { name: 'skill_search', description: 'Lazy skill lookup: search active + archived skills and return top-k descriptions.', inputSchema: { type: 'object', properties: { query: { type: 'string' }, k: { type: 'number' }, agent: AGENT }, required: ['query'] } },
  { name: 'skill_load', description: 'Load one skill body by exact name.', inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
  { name: 'event_append', description: 'Generic event append (advanced).', inputSchema: { type: 'object', properties: { kind: { type: 'string' }, payload: { type: 'object' }, agent: AGENT }, required: ['kind', 'payload'] } },
  { name: 'event_query', description: 'Generic event query.', inputSchema: { type: 'object', properties: { limit: { type: 'number' }, kind: { type: 'string' }, project: { type: 'string' }, task: { type: 'string' }, since: { type: 'number' }, agent: AGENT } } },
];

// Keep the schema compact: the context-tax budget is a production SLO.
for (const t of TOOL_DEFS) {
  if (t.description && t.description.length > 64) t.description = t.description.slice(0, 64);
  for (const p of Object.values(t.inputSchema?.properties || {})) delete p.description;
}

function ctxOf(args, ctx) {
  const actor = args.agent || ctx.actor || 'agent';
  const tenant = args.tenant || ctx.tenant || 'default';
  const token = ctx.token || null;
  return { actor, tenant, token };
}
function T(k, c) { return c.token || k.issueToken(c.tenant, c.actor, 3600); }
function ok(r) { return r; }

export function callTool(k, name, args = {}, ctx = {}) {
  k.metrics.mcp_calls++;
  const c = ctxOf(args, ctx);
  const token = T(k, c);
  const base = { actor: c.actor, tenant: c.tenant, token };
  switch (name) {
    case 'board_status': return k.status({ actor: c.actor, recentLimit: args.recentLimit || 10 });
    case 'board_timeline': return k.timeline(args.limit || 30, c.tenant, token);
    case 'board_note': {
      if (!args.text) return { ok: false, error: 'text-required' };
      return k.append({ ...base, kind: 'note', payload: { summary: args.text, project: args.project || '', task: args.task || '', tag: args.tag || '', noTaskReason: args.noTaskReason || '' } });
    }
    case 'board_claim': {
      if (!args.key) return { ok: false, error: 'key-required' };
      return k.claim({ task: args.key, actor: c.actor, title: args.title || '', tenant: c.tenant, token });
    }
    case 'board_task_define': {
      if (!args.key) return { ok: false, error: 'key-required' };
      return k.taskDefine({ ...args, actor: c.actor, tenant: c.tenant, token });
    }
    case 'board_verify': {
      if (!args.ref || !['pass', 'fail'].includes(args.verdict)) return { ok: false, error: 'ref-and-verdict-required' };
      return k.append({ ...base, kind: 'verify', payload: { task: args.ref, ref: args.ref, verdict: args.verdict, level: args.level || '', summary: args.summary || '', checks: args.checks || [] } });
    }
    case 'board_task': return k.task(args.ref);
    case 'board_tasks': return k.tasks({ status: args.status || null });
    case 'board_assign': {
      if (!args.ref || !args.to) return { ok: false, error: 'ref-and-to-required' };
      const a = k.append({ ...base, kind: 'task.assigned', payload: { key: args.ref, task: args.ref, holder: args.to, to: args.to } });
      const m = k.append({ ...base, kind: 'message', payload: { to: args.to, summary: `message → ${args.to}`, body: `please look at task ${args.ref}`, task: args.ref } });
      return { ok: a.ok && m.ok, assigned: a, message: m };
    }
    case 'board_progress': {
      if (!args.ref || args.percent === undefined) return { ok: false, error: 'ref-and-percent-required' };
      return k.progress({ task: args.ref, percent: args.percent, actor: c.actor, tenant: c.tenant, token });
    }
    case 'board_message': {
      if (!args.to || !args.body) return { ok: false, error: 'to-and-body-required' };
      return k.append({ ...base, kind: 'message', payload: { to: args.to, body: args.body, summary: `message → ${args.to}`, project: args.project || '', task: args.task || '', noTaskReason: args.noTaskReason || '' } });
    }
    case 'board_inbox': {
      const rows = k.db.prepare("SELECT seq,id,actor,kind,payload,ts FROM events WHERE kind IN ('message','handoff') ORDER BY seq DESC LIMIT 500").all()
        .map(r => ({ ...r, payload: JSON.parse(k.decodePayload(r.payload)) }))
        .filter(r => r.payload.to === c.actor || r.payload.to === 'all');
      const reads = new Set(k.db.prepare('SELECT message_id FROM message_reads WHERE agent=?').all(c.actor).map(r => r.message_id));
      const list = rows.filter(r => args.includeRead || !reads.has(r.id));
      if (args.markRead) {
        const ins = k.db.prepare('INSERT OR IGNORE INTO message_reads(message_id,agent,read_at) VALUES(?,?,?)');
        k.tx(() => { for (const r of list) ins.run(r.id, c.actor, new Date().toISOString()); });
      }
      return { ok: true, count: list.length, items: list.map(r => ({ ...r, read: reads.has(r.id) })) };
    }
    case 'board_mark_read': {
      const ins = k.db.prepare('INSERT OR IGNORE INTO message_reads(message_id,agent,read_at) VALUES(?,?,?)');
      if (args.all) {
        const rows = k.db.prepare("SELECT id,payload FROM events WHERE kind='message'").all().filter(r => { const p = JSON.parse(k.decodePayload(r.payload)); return p.to === c.actor || p.to === 'all'; });
        k.tx(() => { for (const r of rows) ins.run(r.id, c.actor, new Date().toISOString()); });
        return { ok: true, marked: rows.length };
      }
      if (!args.messageId) return { ok: false, error: 'messageId-or-all-required' };
      let row = k.db.prepare('SELECT id,payload FROM events WHERE id=?').get(args.messageId);
      if (!row) { const all = k.db.prepare("SELECT id,payload FROM events WHERE kind='message'").all(); row = all.find(r => (JSON.parse(k.decodePayload(r.payload)).legacy_id || JSON.parse(k.decodePayload(r.payload)).legacy?.id || '') === args.messageId); }
      if (!row) return { ok: false, error: 'message-not-found' };
      ins.run(row.id, c.actor, new Date().toISOString());
      return { ok: true, marked: 1, messageId: row.id };
    }
    case 'board_outbox': {
      const rows = k.db.prepare("SELECT id,actor,payload,ts FROM events WHERE kind='message' ORDER BY seq DESC LIMIT 200").all().map(r => ({ ...r, payload: JSON.parse(k.decodePayload(r.payload)) })).filter(r => r.actor === c.actor && r.payload.to && r.payload.to !== 'all');
      const reads = new Set(k.db.prepare('SELECT message_id FROM message_reads WHERE agent=?').all(c.actor).map(r => r.message_id));
      return { ok: true, unread: rows.filter(r => !reads.has(r.id)), count: rows.length };
    }
    case 'board_handoffs': {
      const rows = k.db.prepare("SELECT id,actor,payload,ts FROM events WHERE kind='handoff' ORDER BY seq DESC LIMIT 200").all().map(r => ({ ...r, payload: JSON.parse(k.decodePayload(r.payload)) })).filter(r => r.payload.to === c.actor);
      return { ok: true, items: rows };
    }
    case 'board_decision': {
      if (!args.title) return { ok: false, error: 'title-required' };
      return k.append({ ...base, kind: 'decision', payload: { title: args.title, rationale: args.rationale || '', evidence: args.evidence || '', relatedCommits: args.relatedCommits || [], relatedTasks: args.relatedTasks || [], project: args.project || '', task: args.task || '', noTaskReason: args.noTaskReason || '', summary: `decision: ${args.title}` } });
    }
    case 'board_evidence': {
      if (!args.ref) return { ok: false, error: 'ref-required' };
      return k.append({ ...base, kind: 'evidence', payload: { ref: args.ref, note: args.note || '', target: args.target || '', project: args.project || '', task: args.task || '', kind: args.kind || '', summary: `evidence: ${args.ref}` } });
    }
    case 'board_evidence_list': {
      const rows = k.db.prepare("SELECT seq,actor,payload,ts FROM events WHERE kind IN ('evidence','register') ORDER BY seq DESC LIMIT 500").all().map(r => ({ ...r, payload: JSON.parse(k.decodePayload(r.payload)) }));
      const out = [];
      for (const r of rows) {
        if (r.payload.evidence && Array.isArray(r.payload.evidence) && r.payload.evidence.length) {
          for (const e of r.payload.evidence) out.push({ seq: r.seq, actor: r.actor, ts: r.ts, payload: { ref: e, note: r.payload.why || '', target: r.payload.task || '', project: r.payload.project || '', task: r.payload.task || '', kind: '' } });
        } else out.push(r);
      }
      const filtered = out.filter(r => (!args.project || r.payload.project === args.project) && (!args.task || r.payload.task === args.task) && (!args.kind || r.payload.kind === args.kind));
      return { ok: true, count: filtered.length, items: filtered.slice(0, 100) };
    }
    case 'board_file_changed': {
      if (!args.path) return { ok: false, error: 'path-required' };
      return k.append({ ...base, kind: 'file', payload: { path: args.path, change: args.change || 'modified', task: args.task || '', project: args.project || '', noTaskReason: args.noTaskReason || '', summary: `file: ${args.path}` } });
    }
    case 'board_risk': {
      if (!args.title) return { ok: false, error: 'title-required' };
      return k.append({ ...base, kind: 'risk', payload: { title: args.title, severity: args.severity || 'medium', project: args.project || '', task: args.task || '', noTaskReason: args.noTaskReason || '', status: 'open', summary: `risk: ${args.title}` } });
    }
    case 'board_resolve_risk': {
      if (!args.ref) return { ok: false, error: 'ref-required' };
      return k.append({ ...base, kind: 'risk.resolve', payload: { ref: args.ref, status: args.status || 'closed', note: args.note || '', summary: `risk ${args.ref} → ${args.status || 'closed'}` } });
    }
    case 'board_handoff': {
      if (!args.to || !args.summary) return { ok: false, error: 'to-and-summary-required' };
      return k.append({ ...base, kind: 'handoff', payload: { to: args.to, summary: args.summary, context: args.context || '', relatedFiles: args.relatedFiles || [], openQuestions: args.openQuestions || [], task: args.task || '', project: args.project || '', noTaskReason: args.noTaskReason || '' } });
    }
    case 'session_start': {
      const sid = 'sess_' + k.head().seq + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      k.db.prepare('INSERT INTO sessions(session_id,agent,label,started_at) VALUES(?,?,?,?)').run(sid, c.actor, args.label || '', new Date().toISOString());
      const a = k.append({ ...base, kind: 'session-start', payload: { label: args.label || '', session: sid, summary: `session started (${args.label || ''})` }, session_id: sid });
      return { ...a, session: sid };
    }
    case 'session_stop': {
      const sid = args.session || k.activeSession(c.actor);
      if (!sid) return { ok: false, error: 'no-active-session' };
      k.db.prepare('UPDATE sessions SET stopped_at=? WHERE session_id=?').run(new Date().toISOString(), sid);
      return k.append({ ...base, kind: 'session-stop', payload: { session: sid, summary: `session stopped (${sid})` }, session_id: sid });
    }
    case 'skill_search': return k.context(args.query || '', args.k || 5, true);
    case 'skill_load': return k.skillLoad(args.name);
    case 'event_append': return k.append({ ...base, kind: args.kind, payload: args.payload });
    case 'event_query': return k.query({ tenant: c.tenant, limit: args.limit || 10, kind: args.kind || null, project: args.project || null, task: args.task || null, since: args.since || 0, token });
    default:
      return { ok: false, error: 'unknown-tool', tool: name };
  }
}
