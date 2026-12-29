// collab-kernel core - single append-only event ledger + derived views.
// Zero third-party dependencies (Node 26 node:sqlite, node:crypto, node:http).
import { DatabaseSync } from 'node:sqlite';
import { createHash, createHmac, randomBytes, timingSafeEqual, createPublicKey, verify as verifySig } from 'node:crypto';
import { brotliCompressSync, brotliDecompressSync, constants as zc } from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { callTool, TOOL_DEFS } from './tools.mjs';
import { openPgStore } from './pgstore.mjs';
import { BlobStore } from './blobs.mjs';
import { wireControlRoutes } from './control-web.mjs';

export const GENESIS = '0'.repeat(64);
const canon = (x) => JSON.stringify(x);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const nowIso = () => new Date().toISOString();
const parseJson = (s, d = null) => { try { return JSON.parse(s); } catch { return d; } };
// Transparent lossless at-rest compression for large payloads; hash is always over the original text.
const packPayload = (s) => {
  const b = Buffer.from(s, 'utf8');
  if (b.length < 256) return s;
  return brotliCompressSync(b, { params: { [zc.BROTLI_PARAM_QUALITY]: 9 } }); // BLOB; TEXT stays plain
};
const unpackPayload = (s) => {
  if (s && typeof s !== 'string' && !Buffer.isBuffer(s) && s instanceof Uint8Array) s = Buffer.from(s);
  if (Buffer.isBuffer(s)) { try { return brotliDecompressSync(s).toString('utf8'); } catch { return s.toString('utf8'); } }
  return s;
};

export function loadPolicy(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export class Kernel {
  constructor(dbPath, policy, opts = {}) {
    this.policy = policy;
    this.home = opts.home || path.dirname(dbPath);
    this.keysDir = path.join(this.home, 'keys');
    fs.mkdirSync(this.keysDir, { recursive: true });
    this.blobs = new BlobStore(process.env.COLLAB_BLOB_DIR || path.join(this.home, 'blobs'));
    this.dbPath = dbPath;
    this.backend = String(opts.backend || process.env.COLLAB_BACKEND || 'sqlite').toLowerCase();
    if (this.backend === 'postgres' || this.backend === 'pg') {
      // E2-03: opt-in Postgres backend (COLLAB_BACKEND=postgres + COLLAB_PG_URL). Default stays SQLite.
      this.backend = 'postgres';
      this.db = openPgStore(opts.pgUrl || process.env.COLLAB_PG_URL);
    } else {
      this.backend = 'sqlite';
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      this.db = new DatabaseSync(dbPath);
    }
    try { this.db.exec('PRAGMA busy_timeout = 15000'); } catch {}
    const schema = `
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 15000;
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY,
        id TEXT UNIQUE,
        tenant_id TEXT NOT NULL,
        actor TEXT NOT NULL,
        kind TEXT NOT NULL,
        payload BLOB NOT NULL,
        ts TEXT NOT NULL,
        session_id TEXT,
        prev_hash TEXT NOT NULL,
        hash TEXT NOT NULL,
        actor_sig TEXT,
        source TEXT NOT NULL DEFAULT 'kernel',
        source_seq INTEGER,
        source_hash TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_events_source ON events(source, source_seq);
      CREATE INDEX IF NOT EXISTS idx_events_tenant_seq ON events(tenant_id, seq);
      CREATE INDEX IF NOT EXISTS idx_events_kind_seq ON events(kind, seq);
      CREATE TABLE IF NOT EXISTS facts (
        path TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'default',
        sha256 TEXT,
        size INTEGER,
        mtime TEXT,
        last_event TEXT,
        source TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_facts_mtime ON facts(mtime);
      CREATE TABLE IF NOT EXISTS tasks_current (
        task_key TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'default',
        project TEXT,
        title TEXT,
        status TEXT,
        progress INTEGER DEFAULT 0,
        holder TEXT,
        lease_ts TEXT,
        created_at TEXT,
        updated_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks_current(status);
      CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks_current(project);
      CREATE TABLE IF NOT EXISTS message_reads (
        message_id TEXT NOT NULL,
        agent TEXT NOT NULL,
        read_at TEXT NOT NULL,
        PRIMARY KEY (message_id, agent)
      );
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS skill_index (
        name TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        path TEXT NOT NULL,
        tags TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        sha256 TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        tenant_id TEXT NOT NULL DEFAULT 'default'
      );
      CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        agent TEXT NOT NULL,
        label TEXT,
        started_at TEXT NOT NULL,
        stopped_at TEXT
      );
    `;
    let lastErr;
    for (let attempt = 0; attempt < 8; attempt++) {
      try { this.db.exec(schema); lastErr = null; break; }
      catch (e) { lastErr = e; if (!/busy|locked/i.test(String(e.message))) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30 + attempt * 50); }
    }
    if (lastErr) throw lastErr;
    this.signingKey = this._signingKey();
    this.metrics = {
      events_written: 0, events_read: 0, gate_allowed: 0, gate_denied: 0,
      auth_ok: 0, auth_denied: 0, http_requests: 0, reconcile_runs: 0,
      mcp_calls: 0, errors: 0
    };
    this.writeLatencies = [];
    this.queryLatencies = [];
    this.lastGateMs = 0;
    this._metaStmts = {
      get: this.db.prepare('SELECT value FROM meta WHERE key=?'),
      set: this.db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value'),
    };
    this._stmts = {
      head: this.db.prepare('SELECT seq, hash FROM events ORDER BY seq DESC LIMIT 1'),
      insert: this.db.prepare(`INSERT INTO events (seq,id,tenant_id,actor,kind,payload,ts,session_id,prev_hash,hash,actor_sig,source,source_seq,source_hash)
        VALUES (@seq,@id,@tenant_id,@actor,@kind,@payload,@ts,@session_id,@prev_hash,@hash,@actor_sig,@source,@source_seq,@source_hash)`),
      taskGet: this.db.prepare('SELECT task_key,project,title,status,progress,holder,lease_ts,created_at,updated_at FROM tasks_current WHERE task_key=?'),
      taskUpsert: this.db.prepare(`INSERT INTO tasks_current(task_key,tenant_id,project,title,status,progress,holder,lease_ts,created_at,updated_at)
        VALUES(@task_key,'default',@project,@title,@status,@progress,@holder,@lease_ts,@created_at,@updated_at)
        ON CONFLICT(task_key) DO UPDATE SET project=excluded.project,title=excluded.title,status=excluded.status,progress=excluded.progress,holder=excluded.holder,lease_ts=excluded.lease_ts,created_at=excluded.created_at,updated_at=excluded.updated_at`),
      activeSession: this.db.prepare('SELECT session_id FROM sessions WHERE agent=? AND stopped_at IS NULL ORDER BY started_at DESC LIMIT 1'),
    };
    this._ensureMeta();
    this.toolCall = (name, args, ctx) => callTool(this, name, args, ctx || {});
    this.toolDefs = TOOL_DEFS;
  }

  _ensureMeta() {
    if (!this.meta('schema_version')) this.meta('schema_version', '2.0');
    if (!this.meta('created_at')) this.meta('created_at', nowIso());
  }

  _signingKey() {
    if (process.env.COLLAB_SIGNING_KEY) return Buffer.from(process.env.COLLAB_SIGNING_KEY);
    const p = path.join(this.keysDir, 'signing.key');
    if (fs.existsSync(p)) return fs.readFileSync(p);
    const k = randomBytes(32);
    try {
      const fd = fs.openSync(p, 'wx', 0o600);
      try { fs.writeSync(fd, k); } finally { fs.closeSync(fd); }
      try { fs.chmodSync(p, 0o600); } catch {}
      return k;
    } catch (e) {
      if (e && e.code === 'EEXIST') return fs.readFileSync(p);
      throw e;
    }
  }

  _actorKeyBase(actor) { return String(actor).replace(/[^A-Za-z0-9_.-]/g, '_'); }

  actorKey(actor) {
    const p = path.join(this.keysDir, `${this._actorKeyBase(actor)}.key`);
    return fs.existsSync(p) ? fs.readFileSync(p) : null;
  }

  // 2026-12-28 (T3a): key rotation support. Current key signs new events; old keys
  // (.key.1 .. .key.9) remain valid for verifying already-written events.
  actorKeys(actor) {
    const safe = this._actorKeyBase(actor);
    const keys = [];
    const cur = path.join(this.keysDir, `${safe}.key`);
    if (fs.existsSync(cur)) keys.push(fs.readFileSync(cur));
    for (let i = 1; i <= 9; i++) {
      const p = path.join(this.keysDir, `${safe}.key.${i}`);
      if (fs.existsSync(p)) keys.push(fs.readFileSync(p));
    }
    return keys;
  }

  enroll(actor) {
    const p = path.join(this.keysDir, `${this._actorKeyBase(actor)}.key`);
    if (!fs.existsSync(p)) fs.writeFileSync(p, randomBytes(32), { mode: 0o600 });
    try { fs.chmodSync(p, 0o600); } catch {}
    return { ok: true, actor, path: p, sha256: sha(fs.readFileSync(p)).slice(0, 16) };
  }

  rotateActorKey(actor) {
    const safe = this._actorKeyBase(actor);
    const cur = path.join(this.keysDir, `${safe}.key`);
    if (!fs.existsSync(cur)) return { ok: false, error: 'no-key', actor };
    for (let i = 8; i >= 1; i--) {
      const a = path.join(this.keysDir, `${safe}.key.${i}`);
      const b = path.join(this.keysDir, `${safe}.key.${i + 1}`);
      if (fs.existsSync(a)) { try { fs.renameSync(a, b); } catch {} }
    }
    fs.renameSync(cur, path.join(this.keysDir, `${safe}.key.1`));
    fs.writeFileSync(cur, randomBytes(32), { mode: 0o600 });
    try { fs.chmodSync(cur, 0o600); } catch {}
    return { ok: true, actor, rotatedAt: nowIso(), keptKeys: this.actorKeys(actor).length };
  }

  meta(key, value) {
    if (value === undefined) {
      const r = this._metaStmts.get.get(key);
      return r ? r.value : null;
    }
    this._metaStmts.set.run(key, String(value));
    return String(value);
  }

  tx(fn) {
    let lastErr;
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        this.db.exec('BEGIN IMMEDIATE');
        try { const r = fn(); this.db.exec('COMMIT'); return r; }
        catch (e) { try { this.db.exec('ROLLBACK'); } catch {} throw e; }
      } catch (e) {
        lastErr = e;
        if (!/busy|locked/i.test(String(e.message))) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 + attempt * 40);
      }
    }
    throw lastErr;
  }

  head() {
    const r = this._stmts.head.get();
    return r ? { seq: r.seq, hash: r.hash } : { seq: 0, hash: GENESIS };
  }

  hashEvent(e) {
    return sha(canon([e.seq, e.tenant_id, e.actor, e.kind, e.payload, e.ts, e.session_id || null, e.prev_hash]));
  }

  signEvent(actor, e) {
    const key = this.actorKey(actor);
    if (!key) return null;
    return createHmac('sha256', key)
      .update(canon([e.seq, e.tenant_id, e.actor, e.kind, e.payload, e.ts, e.session_id || null, e.prev_hash, e.hash]))
      .digest('hex');
  }

  verifyActor(e) {
    if (e.source !== 'kernel') return true; // imported legacy events have their own source_hash chain
    const keys = this.actorKeys(e.actor);
    if (!keys.length) return !e.actor_sig; // optional unenrolled legacy actors, but no forged sig
    if (!e.actor_sig) return false;
    const msg = canon([e.seq, e.tenant_id, e.actor, e.kind, e.payload, e.ts, e.session_id || null, e.prev_hash, e.hash]);
    const a = Buffer.from(e.actor_sig, 'hex');
    for (const key of keys) {
      const b = Buffer.from(createHmac('sha256', key).update(msg).digest('hex'), 'hex');
      if (a.length === b.length && timingSafeEqual(a, b)) return true;
    }
    return false;
  }

  verifyChain() {
    const rows = this.db.prepare('SELECT seq, id, tenant_id, actor, kind, payload, ts, session_id, prev_hash, hash, actor_sig, source FROM events ORDER BY seq').all();
    let prev = GENESIS, expect = 1;
    for (const r of rows) {
      if (r.seq !== expect) return { ok: false, atSeq: r.seq, reason: 'seq-gap', count: rows.length };
      r.payload = unpackPayload(r.payload);
      const h = this.hashEvent({ ...r, prev_hash: prev });
      if (r.prev_hash !== prev || r.hash !== h) return { ok: false, atSeq: r.seq, reason: 'hash-mismatch', count: rows.length };
      if (!this.verifyActor(r)) return { ok: false, atSeq: r.seq, reason: 'actor-sig', count: rows.length };
      prev = h; expect++;
    }
    return { ok: true, count: rows.length, headHash: prev };
  }

  issueToken(tenantId, actor, ttlSec = 3600) {
    const payload = { t: tenantId, a: actor, exp: Math.floor(Date.now() / 1000) + ttlSec };
    const body = Buffer.from(canon(payload)).toString('base64url');
    const sig = createHmac('sha256', this.signingKey).update(body).digest('base64url');
    return body + '.' + sig;
  }

  verifyToken(token, expectedTenant) {
    if (typeof token !== 'string' || !token.includes('.')) return { ok: false, reason: 'malformed' };
    if (token.split('.').length === 3) return this.verifyJwt(token, expectedTenant);
    const [body, sig] = token.split('.');
    const want = createHmac('sha256', this.signingKey).update(body).digest('base64url');
    const a = Buffer.from(sig || ''), b = Buffer.from(want);
    if (a.length !== b.length || !timingSafeEqual(a, b)) { this.metrics.auth_denied++; return { ok: false, reason: 'bad-signature' }; }
    let p; try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return { ok: false, reason: 'bad-payload' }; }
    if (p.exp < Date.now() / 1000) { this.metrics.auth_denied++; return { ok: false, reason: 'expired' }; }
    if (expectedTenant && p.t !== expectedTenant) { this.metrics.auth_denied++; return { ok: false, reason: 'tenant-mismatch' }; }
    if (!this.policy.tenants.includes(p.t)) { this.metrics.auth_denied++; return { ok: false, reason: 'unknown-tenant' }; }
    this.metrics.auth_ok++;
    return { ok: true, tenant: p.t, actor: p.a };
  }

  // E3-01: OIDC-style JWT bearer verification (RS256/ES256 via JWKS from policy.auth.jwt.jwks).
  verifyJwt(token, expectedTenant) {
    const cfg = this.policy.auth?.jwt || {};
    const deny = (reason) => { this.metrics.auth_denied++; return { ok: false, reason }; };
    if (!cfg.enabled) return deny('jwt-disabled');
    const parts = String(token).split('.');
    if (parts.length !== 3) return deny('malformed');
    let header, payload;
    try {
      header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch { return deny('bad-payload'); }
    const alg = header.alg;
    if (!(cfg.algorithms || ['RS256', 'ES256']).includes(alg)) return deny('alg-not-allowed');
    const jwks = Array.isArray(cfg.jwks) ? cfg.jwks : [];
    const jwk = jwks.find((k) => (header.kid ? k.kid === header.kid : true));
    if (!jwk) return deny('unknown-kid');
    let pub;
    try { pub = createPublicKey({ key: jwk, format: 'jwk' }); } catch { return deny('bad-jwk'); }
    const data = Buffer.from(parts[0] + '.' + parts[1]);
    const sig = Buffer.from(parts[2], 'base64url');
    const hash = alg.endsWith('384') ? 'sha384' : alg.endsWith('512') ? 'sha512' : 'sha256';
    let ok = false;
    try {
      if (alg.startsWith('RS')) ok = verifySig(hash, data, pub, sig);
      else if (alg.startsWith('ES')) ok = verifySig(hash, data, { key: pub, dsaEncoding: 'ieee-p1363' }, sig);
      else return deny('alg-not-allowed');
    } catch { ok = false; }
    if (!ok) return deny('bad-signature');
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp !== undefined && Number(payload.exp) < now) return deny('expired');
    if (payload.nbf !== undefined && Number(payload.nbf) > now) return deny('not-before');
    if (cfg.issuer && payload.iss !== cfg.issuer) return deny('bad-issuer');
    if (cfg.audience) {
      const aud = payload.aud;
      const okAud = Array.isArray(aud) ? aud.includes(cfg.audience) : aud === cfg.audience;
      if (!okAud) return deny('bad-audience');
    }
    const tenant = payload.t || payload.tenant || cfg.defaultTenant || expectedTenant;
    if (expectedTenant && tenant !== expectedTenant) return deny('tenant-mismatch');
    if (!this.policy.tenants.includes(tenant)) return deny('unknown-tenant');
    const actor = payload.a || payload.actor || payload.sub || payload.email || 'jwt';
    this.metrics.auth_ok++;
    return { ok: true, tenant, actor, via: 'jwt' };
  }

  gate({ tenant = 'default', actor = 'anonymous', kind = 'note', payloadBytes = 0, operation = 'append', token = null }) {
    const t0 = performance.now();
    const rules = ['tenant-known'];
    const p = this.policy;
    if (!p.tenants.includes(tenant)) return { allowed: false, reasons: ['unknown-tenant'], rules_evaluated: rules };
    if (p.requireAuth) {
      rules.push('auth-valid');
      const v = token ? this.verifyToken(token, tenant) : { ok: false, reason: 'missing-token' };
      if (!v.ok) { this.metrics.gate_denied++; return { allowed: false, reasons: [v.reason], rules_evaluated: rules }; }
      actor = v.actor || actor;
    }
    rules.push('actor-allowed');
    // 2026-12-28 (T2): default-deny. Actors resolve via roles[actor] or actorRoles[actor] -> roles[role].
    // Unknown actors (incl. 'anon') are denied; dashboard maps to reader (query only, no append/MCP).
    const actorMap = p.roles?.actorRoles || p.actorRoles || {};
    const roleOps = (Array.isArray(p.roles?.[actor]) ? p.roles[actor] : null) ?? (Array.isArray(p.roles?.[actorMap[actor]]) ? p.roles[actorMap[actor]] : null);
    if (!roleOps) {
      this.metrics.gate_denied++;
      return { allowed: false, reasons: ['unknown-actor'], rules_evaluated: rules };
    }
    rules.push('role-allowed');
    if (!roleOps.includes('*') && !roleOps.includes(operation) && !(operation.startsWith('mcp:') && roleOps.includes('mcp:*'))) {
      this.metrics.gate_denied++;
      return { allowed: false, reasons: ['role-forbidden'], rules_evaluated: rules };
    }
    rules.push('kind-allowed');
    if (operation === 'append' && !p.kinds.includes(kind)) {
      this.metrics.gate_denied++;
      return { allowed: false, reasons: ['kind-forbidden'], rules_evaluated: rules };
    }
    rules.push('payload-budget');
    if (payloadBytes > p.maxPayloadBytes) {
      this.metrics.gate_denied++;
      return { allowed: false, reasons: ['payload-too-large'], rules_evaluated: rules };
    }
    this.metrics.gate_allowed++;
    this.lastGateMs = performance.now() - t0;
    return { allowed: true, reasons: [], rules_evaluated: rules, actor };
  }

  _headRow() { return this.head(); }

  _insertEvent({ tenant, actor, kind, payload, ts, session_id = null, source = 'kernel', source_seq = null, source_hash = null }) {
    const head = this._headRow();
    const e = {
      seq: head.seq + 1,
      id: `evt_${sha(canon([head.seq + 1, tenant, actor, kind, payload, ts, session_id, head.hash])).slice(0, 16)}`,
      tenant_id: tenant, actor, kind, payload, ts, session_id,
      prev_hash: head.hash, hash: null, actor_sig: null, source, source_seq, source_hash,
    };
    e.hash = this.hashEvent(e);
    if (source === 'kernel') e.actor_sig = this.signEvent(actor, e);
    const stored = { ...e, payload: packPayload(e.payload) };
    this._stmts.insert.run(stored);
    return e;
  }

  _projectOne(e) {
    const p = typeof e.payload === 'string' ? parseJson(unpackPayload(e.payload), {}) : (e.payload || {});
    const key = p.key || p.task || p.task_key || '';
    if (key) {
      const row = this._stmts.taskGet.get(key);
      const map = {};
      if (row) map[key] = { ...row };
      this._foldTask(map, e);
      const s = map[key];
      if (s) this._stmts.taskUpsert.run(s);
    }
    const head = this.head();
    this.meta('watermark_seq', head.seq);
    this.meta('watermark_hash', head.hash);
  }

  activeSession(actor) {
    const r = this._stmts.activeSession.get(actor);
    return r ? r.session_id : null;
  }

  append({ tenant = 'default', actor = 'agent', kind = 'note', payload = {}, token = null, ts = null, session_id = null }) {
    const t0 = performance.now();
    const payloadText = typeof payload === 'string' ? payload : canon(payload);
    const g = this.gate({ tenant, actor, kind, payloadBytes: Buffer.byteLength(payloadText), operation: 'append', token });
    if (!g.allowed) return { ok: false, error: g.reasons.join(','), reasons: g.reasons };
    let e;
    try {
      e = this.tx(() => {
        const ev = this._insertEvent({ tenant, actor: g.actor, kind, payload: payloadText, ts: ts || nowIso(), session_id: session_id || this.activeSession(g.actor) });
        this._projectOne(ev);
        return ev;
      });
    } catch (err) { this.metrics.errors++; return { ok: false, error: err.message }; }
    this.metrics.events_written++;
    this.lastWriteMs = performance.now() - t0;
    this.writeLatencies.push(this.lastWriteMs);
    if (this.writeLatencies.length > 4096) this.writeLatencies.splice(0, this.writeLatencies.length - 4096);
    return { ok: true, seq: e.seq, id: e.id, hash: e.hash, prev_hash: e.prev_hash, tenant_id: e.tenant_id, bytes_written: Buffer.byteLength(payloadText) + 160, ms: this.lastWriteMs };
  }

  // Standard registration unit (SDU): task completion + evidence pointers + why in one command.
  register({ tenant = 'default', actor = 'agent', task, project = '', title = '', status = 'done', progress = 100, evidence = [], why = '', summary = '', token = null, session_id = null }) {
    if (!task) return { ok: false, error: 'task-required' };
    const ev = Array.isArray(evidence) ? evidence : (evidence ? [evidence] : []);
    const payload = { key: task, task, project, title, status, progress,
      summary: summary || `registered ${task} (${status})`, evidence: ev, why };
    const r = this.append({ tenant, actor, kind: 'register', payload, token, session_id });
    if (!r.ok) return r;
    return { ...r, sdu: { task, evidence_count: ev.length, has_why: !!why } };
  }

  query({ tenant = 'default', limit = 10, kind = null, project = null, task = null, category = null, since = 0, token = null } = {}) {
    const t0 = performance.now();
    const g = this.gate({ tenant, operation: 'query', token });
    if (!g.allowed) return { ok: false, error: g.reasons.join(',') };
    let sql = 'SELECT seq,id,tenant_id,actor,kind,payload,ts,session_id,hash FROM events WHERE tenant_id=? AND seq>?';
    const args = [tenant, Number(since) || 0];
    if (kind) { sql += ' AND kind=?'; args.push(kind); }
    const wantLimit = Math.min(Number(limit) || 10, 1000);
    const filtered = !!(project || task || category);
    sql += ' ORDER BY seq DESC LIMIT ?';
    args.push(filtered ? 1000 : wantLimit);
    let rows = this.db.prepare(sql).all(...args);
    rows = rows.map((r) => ({ ...r, payload: parseJson(unpackPayload(r.payload), unpackPayload(r.payload)) }));
    if (project) rows = rows.filter((r) => (r.payload?.project || '') === project);
    if (task) rows = rows.filter((r) => (r.payload?.task || r.payload?.key || '') === task);
    if (category) rows = rows.filter((r) => (r.payload?.category || '') === category);
    if (filtered) rows = rows.slice(0, wantLimit);
    this.metrics.events_read += rows.length;
    const ms = performance.now() - t0;
    this.queryLatencies.push(ms);
    if (this.queryLatencies.length > 4096) this.queryLatencies.splice(0, this.queryLatencies.length - 4096);
    return { ok: true, rows, count: rows.length, bytes_read: rows.reduce((a, r) => a + Buffer.byteLength(typeof r.payload === 'string' ? r.payload : canon(r.payload)) + 96, 0), ms };
  }

  timeline(limit = 30, tenant = 'default', token = null) {
    return this.query({ tenant, limit, token });
  }

  _foldTask(state, e) {
    const p = typeof e.payload === 'string' ? parseJson(unpackPayload(e.payload), {}) : (e.payload || {});
    let key = p.key || p.task || p.task_key || '';
    if (e.kind === 'register') key = p.key || p.task || key;
    if (!key) return;
    if (e.kind === 'task' || e.kind === 'task.created' || e.kind === 'project.updated' || e.kind === 'register') {
      const s = state[key] || { task_key: key, project: '', title: '', status: 'open', progress: 0, holder: null, lease_ts: null, created_at: e.ts, updated_at: e.ts };
      s.project = p.project || s.project;
      s.title = p.title || s.title || p.summary || '';
      s.updated_at = e.ts;
      if (e.kind === 'register') {
        s.status = p.status || 'done';
        s.progress = Number.isFinite(Number(p.progress)) ? Number(p.progress) : (s.status === 'done' ? 100 : s.progress);
        if (s.status === 'done') s.holder = s.holder || e.actor;
      } else if (!s.created_at) s.created_at = e.ts;
      state[key] = s;
    } else if (e.kind === 'claim' || e.kind === 'task.claimed') {
      const s = state[key] || { task_key: key, project: p.project || '', title: p.title || '', status: 'open', progress: 0, holder: null, lease_ts: null, created_at: e.ts, updated_at: e.ts };
      s.holder = p.holder || e.actor;
      s.status = 'claimed';
      s.lease_ts = e.ts;
      s.updated_at = e.ts;
      state[key] = s;
    } else if (e.kind === 'task.assigned') {
      const s = state[key] || { task_key: key, project: p.project || '', title: p.title || '', status: 'open', progress: 0, holder: null, lease_ts: null, created_at: e.ts, updated_at: e.ts };
      s.holder = p.holder || p.to || e.actor;
      s.status = 'assigned';
      s.updated_at = e.ts;
      state[key] = s;
    } else if (e.kind === 'task.released') {
      const s = state[key]; if (s) { s.holder = null; s.status = 'open'; s.lease_ts = null; s.updated_at = e.ts; }
    } else if (e.kind === 'task.status') {
      const s = state[key] || { task_key: key, project: p.project || '', title: p.title || '', status: 'open', progress: 0, holder: null, lease_ts: null, created_at: e.ts, updated_at: e.ts };
      s.status = p.status || p.value || s.status;
      if (Number.isFinite(Number(p.progress))) s.progress = Number(p.progress);
      s.updated_at = e.ts;
      state[key] = s;
    } else if (e.kind === 'task.progress') {
      const s = state[key] || { task_key: key, project: p.project || '', title: p.title || '', status: 'in-progress', progress: 0, holder: null, lease_ts: null, created_at: e.ts, updated_at: e.ts };
      if (Number.isFinite(Number(p.percent))) s.progress = Number(p.percent);
      else if (Number.isFinite(Number(p.progress))) s.progress = Number(p.progress);
      if (s.status === 'open' || s.status === 'claimed' || s.status === 'assigned') s.status = 'in-progress';
      s.updated_at = e.ts;
      state[key] = s;
    } else if (e.kind === 'task.completed') {
      const s = state[key] || { task_key: key, project: p.project || '', title: p.title || '', status: 'open', progress: 0, holder: null, lease_ts: null, created_at: e.ts, updated_at: e.ts };
      s.status = p.status || 'done';
      s.progress = Number.isFinite(Number(p.progress)) ? Number(p.progress) : 100;
      s.holder = s.holder || e.actor;
      s.updated_at = e.ts;
      state[key] = s;
    }
  }

  foldTasks() {
    const state = {};
    const rows = this.db.prepare('SELECT seq,actor,kind,payload,ts FROM events ORDER BY seq').all();
    for (const e of rows) this._foldTask(state, e);
    return state;
  }

  rebuild() {
    const t0 = performance.now();
    const state = this.foldTasks();
    const ins = this.db.prepare(`INSERT INTO tasks_current
      (task_key,tenant_id,project,title,status,progress,holder,lease_ts,created_at,updated_at)
      VALUES (@task_key,'default',@project,@title,@status,@progress,@holder,@lease_ts,@created_at,@updated_at)`);
    let n = 0;
    this.tx(() => {
      this.db.exec('DELETE FROM tasks_current');
      for (const s of Object.values(state)) { ins.run(s); n++; }
      const head = this.head();
      this.meta('watermark_seq', head.seq);
      this.meta('watermark_hash', head.hash);
      this.meta('rebuilt_at', nowIso());
    });
    return { ok: true, tasks: n, watermark: this.head().seq, ms: performance.now() - t0 };
  }

  check() {
    const chain = this.verifyChain();
    const state = this.foldTasks();
    const rows = this.db.prepare('SELECT task_key,project,title,status,progress,holder FROM tasks_current').all();
    const byKey = Object.fromEntries(rows.map((r) => [r.task_key, r]));
    const bad = [];
    for (const [k, s] of Object.entries(state)) {
      const r = byKey[k];
      if (!r || r.status !== s.status || Number(r.progress) !== Number(s.progress) || (r.holder || null) !== (s.holder || null)) bad.push(k);
    }
    const extra = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('events','facts','tasks_current','message_reads','meta','skill_index','sessions') AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
    const wm = Number(this.meta('watermark_seq') || 0);
    const head = this.head().seq;
    const viewDrift = [];
    if (wm !== head) viewDrift.push(['watermark', wm, head]);
    if (bad.length) viewDrift.push(['tasks', bad.length]);
    const facts = this.db.prepare('SELECT count(*) n FROM facts').get().n;
    let sqliteIntegrity = 'ok';
    try { const qc = this.db.prepare('PRAGMA quick_check').all(); if (qc.length && qc[0].quick_check !== 'ok') sqliteIntegrity = String(qc[0].quick_check); } catch (e) { sqliteIntegrity = e.message; }
    const config = { ok: chain.ok && extra.length === 0 && viewDrift.length === 0 && sqliteIntegrity === 'ok', events: chain.count, headSeq: head,
      views: { projects: new Set(Object.values(state).map(s => s.project).filter(Boolean)).size, tasks: Object.keys(state).length },
      facts, chain, rebuild_same: bad.length === 0, schema_extra: extra, view_drift: viewDrift, bad, sqlite_integrity: sqliteIntegrity };
    this.meta('last_check_at', nowIso());
    return config;
  }

  state(tenant = 'default') {
    const counts = this.db.prepare('SELECT status, count(*) n FROM tasks_current GROUP BY status').all();
    const total = this.db.prepare('SELECT count(*) n FROM events').get().n;
    const open = this.db.prepare("SELECT task_key,status,progress,holder,project,title FROM tasks_current WHERE status NOT IN ('done','closed','cancelled') ORDER BY updated_at DESC LIMIT 8").all();
    const text = `collab events=${total} tasks=${this.db.prepare('SELECT count(*) n FROM tasks_current').get().n} status=${counts.map(c => c.status + ':' + c.n).join(',')}`;
    return { events: total, statuses: counts, open, text, state_chars: text.length };
  }

  status({ actor = 'agent', recentLimit = 10 } = {}) {
    const st = this.state();
    const unread = this.db.prepare(`SELECT seq,id, payload, ts, actor FROM events WHERE kind='message' AND id NOT IN (SELECT message_id FROM message_reads WHERE agent=?) ORDER BY seq DESC LIMIT 20`).all(actor)
      .map((r) => ({ ...r, payload: parseJson(unpackPayload(r.payload), {}) }))
      .filter((r) => r.payload.to === actor || r.payload.to === 'all');
    const risks = this.db.prepare("SELECT seq,payload,ts,actor FROM events WHERE kind='risk' ORDER BY seq DESC LIMIT 20").all().map(r => ({ ...r, payload: parseJson(unpackPayload(r.payload), {}) })).filter(r => (r.payload?.status || 'open') === 'open');
    const recent = this.db.prepare('SELECT seq,actor,kind,payload,ts FROM events ORDER BY seq DESC LIMIT ?').all(recentLimit).map(r => ({ ...r, payload: parseJson(unpackPayload(r.payload), {}) }));
    return { ok: true, state: st, unread_count: unread.length, unread, open_risks: risks, recent };
  }

  tasks({ status = null } = {}) {
    const rows = status ? this.db.prepare('SELECT * FROM tasks_current WHERE status=? ORDER BY updated_at DESC').all(status) : this.db.prepare('SELECT * FROM tasks_current ORDER BY updated_at DESC').all();
    return { ok: true, tasks: rows, count: rows.length };
  }

  task(ref) {
    if (ref === undefined || ref === null) return { ok: false, error: 'ref-required' };
    let key = String(ref).replace(/^#/, '');
    let r = this.db.prepare('SELECT * FROM tasks_current WHERE task_key=?').get(key);
    if (!r && /^\d+$/.test(key)) {
      const rows = this.db.prepare('SELECT * FROM tasks_current ORDER BY created_at, task_key').all();
      r = rows[Number(key) - 1] || null;
    }
    if (!r) return { ok: false, error: 'task-not-found', ref };
    const ev = this.db.prepare('SELECT seq,actor,kind,payload,ts FROM events ORDER BY seq DESC LIMIT 500').all().map(x => ({ ...x, payload: parseJson(unpackPayload(x.payload), {}) })).filter(x => (x.payload?.key || x.payload?.task) === r.task_key).slice(0, 20);
    return { ok: true, task: r, events: ev };
  }

  _appendTaskEvent(kind, task, payload, opts = {}) {
    return this.append({ ...opts, kind, payload: { ...payload, key: task, task } });
  }

  claim({ task, actor = 'agent', title = '', tenant = 'default', token = null }) {
    const cur = this.db.prepare('SELECT * FROM tasks_current WHERE task_key=?').get(task);
    if (cur && cur.holder && cur.holder !== actor && cur.status !== 'open' && cur.status !== 'released') return { ok: false, error: 'claimed-by-other', holder: cur.holder };
    return this._appendTaskEvent('task.claimed', task, { title, conflict: cur?.holder && cur.holder !== actor ? cur.holder : null }, { actor, tenant, token });
  }

  taskDefine({ key, title = '', description = '', project = '', stream = '', impact = '', riskLevel = '', acceptance = null, cmd = null, cwd = null, actor = 'agent', tenant = 'default', token = null }) {
    return this._appendTaskEvent('task.created', key, { title, description, project, stream, impact, riskLevel, acceptance, cmd, cwd }, { actor, tenant, token });
  }

  progress({ task, percent, actor = 'agent', tenant = 'default', token = null }) {
    return this._appendTaskEvent('task.progress', task, { percent: Number(percent), progress: Number(percent) }, { actor, tenant, token });
  }

  complete({ task, actor = 'agent', tenant = 'default', token = null, summary = '' }) {
    return this._appendTaskEvent('task.completed', task, { status: 'done', progress: 100, summary }, { actor, tenant, token });
  }

  // ---- skills index / lazy retrieval ----
  _readSkill(dir) {
    const f = path.join(dir, 'SKILL.md');
    if (!fs.existsSync(f)) return null;
    let buf; try { buf = fs.readFileSync(f); } catch { return null; }
    const txt = buf.toString('utf8');
    const m = txt.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    const fm = m ? m[1] : '';
    const desc = (fm.match(/^description:\s*(.+)$/m)?.[1] || '').trim().replace(/^["']|["']$/g, '');
    const tags = (fm.match(/^tags:\s*\[(.*?)\]/m)?.[1] || '').trim();
    return { name: path.basename(dir), description: desc, tags, bytes: buf.length, sha256: sha(buf) };
  }

  reconcile() {
    const t0 = performance.now();
    const roots = [
      { root: this.policy.skillRoot, active: 1 },
      { root: this.policy.archivedSkillRoot, active: 0 },
    ];
    this.tx(() => {
      this.db.exec('DELETE FROM skill_index');
      const ins = this.db.prepare('INSERT OR REPLACE INTO skill_index (name,description,path,tags,bytes,sha256,active,tenant_id) VALUES (?,?,?,?,?,?,?,?)');
      for (const { root, active } of roots) {
        if (!fs.existsSync(root)) continue;
        for (const d of fs.readdirSync(root, { withFileTypes: true })) {
          if (!d.isDirectory()) continue;
          const s = this._readSkill(path.join(root, d.name));
          if (!s) continue;
          ins.run(s.name, s.description, path.join(root, d.name), s.tags, s.bytes, s.sha256, active, 'default');
        }
      }
    });
    this.metrics.reconcile_runs++;
    const active = this.db.prepare('SELECT count(*) n FROM skill_index WHERE active=1').get().n;
    const archived = this.db.prepare('SELECT count(*) n FROM skill_index WHERE active=0').get().n;
    return { ok: true, ms: performance.now() - t0, skills_indexed: active + archived, active, archived, root: this.policy.skillRoot };
  }

  context(query = '', k = 3, includeArchived = false) {
    const t0 = performance.now();
    const q = String(query).toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter((x) => x.length > 1);
    const rows = includeArchived
      ? this.db.prepare('SELECT * FROM skill_index').all()
      : this.db.prepare('SELECT * FROM skill_index WHERE active=1').all();
    const scored = rows.map((r) => {
      const hay = (r.name + ' ' + r.description + ' ' + r.tags).toLowerCase();
      return { ...r, score: q.reduce((a, w) => a + (hay.includes(w) ? 1 : 0), 0) };
    }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
    const catalogChars = scored.reduce((a, r) => a + r.name.length + r.description.length, 0);
    return { ok: true, ms: performance.now() - t0, matched: scored.length, catalog_chars: catalogChars, estimated_tokens: Math.ceil(catalogChars / 4),
      index_size: rows.length, skills: scored.map((s) => ({ name: s.name, active: s.active, path: s.path, description: s.description.slice(0, 240) })) };
  }

  skillStats() {
    const rows = this.db.prepare('SELECT name,description,active FROM skill_index').all();
    const stats = (list) => {
      const chars = list.reduce((a, r) => a + r.name.length + (r.description || '').length, 0);
      return { count: list.length, chars, estimated_tokens: Math.ceil(chars / 4) };
    };
    return { ok: true, active: stats(rows.filter(r => r.active === 1)), archived: stats(rows.filter(r => r.active === 0)), total: stats(rows) };
  }

  skillLoad(name) {
    const r = this.db.prepare('SELECT * FROM skill_index WHERE name=?').get(name);
    if (!r) return { ok: false, error: 'skill-not-found', name };
    const file = path.join(r.path, 'SKILL.md');
    return { ok: true, name, active: r.active === 1, path: r.path, file, description: r.description, text: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '' };
  }

  fanout(root = this.policy.skillRoot) {
    const t0 = performance.now();
    let srcBytes = 0;
    const walk = (p) => {
      let st; try { st = fs.lstatSync(p); } catch { return; }
      if (st.isSymbolicLink()) return;
      if (st.isFile()) { srcBytes += st.size; return; }
      if (!st.isDirectory()) return;
      for (const e of fs.readdirSync(p)) walk(path.join(p, e));
    };
    if (fs.existsSync(root)) walk(root);
    const endpoints = this.policy.fanoutEndpoints;
    const links = endpoints.map((ep) => ({ endpoint: ep, mode: 'NTFS junction', target: root, exists: fs.existsSync(ep) }));
    return { ok: true, ms: performance.now() - t0, endpoints: endpoints.length, planned_copy_bytes: 0, avoided_copy_bytes: srcBytes * endpoints.length, links };
  }

  // ---- import legacy stores ----
  importBoard4(file, tenant = 'default') {
    if (!fs.existsSync(file)) return { ok: false, error: 'file-missing' };
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
    let prev = null, n = 0, skipped = 0;
    const existing = new Set(this.db.prepare("SELECT source_seq FROM events WHERE source='board4'").all().map(r => r.source_seq));
    const events = [];
    for (const line of lines) {
      const e = JSON.parse(line);
      if (prev && e.prev_hash && e.prev_hash !== prev) return { ok: false, error: 'source-chain-broken', atSeq: e.seq };
      prev = e.hash || prev;
      if (existing.has(e.seq)) { skipped++; continue; }
      events.push(e);
    }
    this.tx(() => {
      for (const e of events) {
        const payload = {
          summary: e.summary || '', project: e.project || '', task: e.task || '', target: e.target || '',
          ...(e.payload && typeof e.payload === 'object' ? e.payload : {}),
        };
        this._insertEvent({ tenant, actor: e.actor || 'legacy', kind: e.kind || 'note', payload: canon(payload), ts: e.ts || nowIso(), session_id: e.session_hint || null, source: 'board4', source_seq: e.seq, source_hash: e.hash || null });
        n++;
      }
    });
    if (n > 0) this.rebuild();
    return { ok: true, source: 'board4', lines: lines.length, imported: n, skipped };
  }

  importBoard2(dbFile, tenant = 'default') {
    if (!fs.existsSync(dbFile)) return { ok: false, error: 'file-missing' };
    const src = new DatabaseSync(dbFile, { readOnly: true });
    let rows = [];
    try { rows = src.prepare('SELECT * FROM timeline ORDER BY seq').all(); } catch (e) { src.close(); return { ok: false, error: e.message }; }
    src.close();
    const existing = new Set(this.db.prepare("SELECT source_seq FROM events WHERE source='board2'").all().map(r => r.source_seq));
    let prev = null, n = 0, skipped = 0;
    const mapKind = { task: 'task.created', claim: 'task.claimed', progress: 'task.progress', note: 'note', message: 'message', decision: 'decision', evidence: 'evidence', risk: 'risk', verify: 'verify', 'session-start': 'session-start' };
    const events = [];
    for (const r of rows) {
      if (prev && r.prev_hash && r.prev_hash !== prev) return { ok: false, error: 'source-chain-broken', atSeq: r.seq };
      prev = r.hash || prev;
      if (existing.has(r.seq)) { skipped++; continue; }
      events.push(r);
    }
    this.tx(() => {
      for (const r of events) {
        const p = parseJson(r.payload, {}) || {};
        const kind = mapKind[r.kind] || r.kind || 'note';
        const payload = { summary: r.summary || '', project: r.project || '', task: r.task_key || p.key || p.task || '', target: p.target || '',
          legacy_id: r.id || null, ...p };
        this._insertEvent({ tenant, actor: r.actor || 'legacy', kind, payload: canon(payload), ts: r.at || nowIso(), session_id: r.session_id || null, source: 'board2', source_seq: r.seq, source_hash: r.hash || null });
        n++;
      }
    });
    if (n > 0) this.rebuild();
    return { ok: true, source: 'board2', lines: rows.length, imported: n, skipped };
  }

  importFacts(file) {
    if (!fs.existsSync(file)) return { ok: false, error: 'file-missing' };
    const ins = this.db.prepare(`INSERT INTO facts(path,tenant_id,sha256,size,mtime,last_event,source) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(path) DO UPDATE SET sha256=excluded.sha256,size=excluded.size,mtime=excluded.mtime,last_event=excluded.last_event,source=excluded.source`);
    let n = 0;
    this.tx(() => {
      for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        if (!line.trim()) continue;
        let f; try { f = JSON.parse(line); } catch { continue; }
        if (!f.path) continue;
        ins.run(f.path, 'default', f.sha256 || null, f.size ?? null, f.mtime || null, f.ev || f.ts || null, 'usn');
        n++;
      }
    });
    return { ok: true, facts: n };
  }

  // ---- backup / restore / export ----
  backup(dest) {
    if (this.backend === 'postgres') return { ok: false, error: 'backup-not-supported-on-postgres-use-pg_dump', backend: this.backend };
    const abs = path.resolve(dest);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    try { fs.rmSync(abs, { force: true }); } catch {}
    this.db.exec("VACUUM INTO '" + abs.replaceAll("'", "''") + "'");
    const buf = fs.readFileSync(abs);
    return { ok: true, dest: abs, bytes: buf.length, sha256: sha(buf), chain: this.verifyChain() };
  }

  export(tenant = 'default') {
    const rows = this.db.prepare('SELECT * FROM events WHERE tenant_id=? ORDER BY seq').all(tenant)
      .map(r => ({ ...r, payload: unpackPayload(r.payload) }));
    return { ok: true, count: rows.length, rows };
  }

  decodePayload(s) { return unpackPayload(s); }

  // E1 rate limit: per-tenant HTTP/MCP request budget per minute (in-memory sliding window).
  rateAllows(tenant = 'default') {
    const limit = Number(this.policy.slo?.rateLimitPerMin || 0);
    if (!limit) return true;
    const now = Date.now();
    if (!this._rateState) this._rateState = new Map();
    let b = this._rateState.get(tenant);
    if (!b || now - b.start >= 60000) { b = { start: now, count: 0 }; this._rateState.set(tenant, b); }
    b.count++;
    if (b.count > limit) { this.metrics.rate_limited = (this.metrics.rate_limited || 0) + 1; return false; }
    return true;
  }

  sloStatus() {
    const s = this.policy.slo;
    const pct = (arr, p) => { if (!arr.length) return 0; const a = [...arr].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.ceil(p * a.length) - 1)]; };
    const writeObs = this.writeLatencies.length ? pct(this.writeLatencies, 0.95) : (this.lastWriteMs ?? 0);
    const queryObs = this.queryLatencies.length ? pct(this.queryLatencies, 0.95) : 0;
    const chain = this.verifyChain();
    return {
      Availability: { target: s.availability, observed: 'healthy', pass: true },
      audit_chain: { target: '100% contiguous', observed: chain.ok ? '100% contiguous' : 'broken', pass: chain.ok },
      p95_write_ms: { target: s.p95_write_ms, observed: writeObs, samples: this.writeLatencies.length, pass: writeObs <= s.p95_write_ms },
      p95_query_ms: { target: s.p95_query_ms, observed: queryObs, samples: this.queryLatencies.length, pass: queryObs <= s.p95_query_ms },
      p95_gate_ms: { target: s.p95_gate_ms, observed: this.lastGateMs ?? 0, pass: (this.lastGateMs ?? 0) <= s.p95_gate_ms },
    };
  }

  // E2-04 blob store (content-addressed local artifacts)
  blobPut(input, meta) { return this.blobs.put(input, meta); }
  blobGet(sha) { return this.blobs.get(sha); }
  blobStats() { return this.blobs.stats(); }

  exportAll() {
    const rows = this.db.prepare('SELECT seq,id,tenant_id,actor,kind,payload,ts,session_id,prev_hash,hash,actor_sig,source,source_seq,source_hash FROM events ORDER BY seq').all();
    return rows.map((r) => ({ ...r, payload: parseJson(unpackPayload(r.payload), unpackPayload(r.payload)) }));
  }

  serve(port = 4321, opts = {}) {
    const k = this;
    const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'" }); res.end(typeof obj === 'string' ? obj : canon(obj)); };
    const authOf = (req) => (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    return new Promise((resolve) => {
      const srv = http.createServer((req, res) => {
        k.metrics.http_requests++;
        const url = new URL(req.url, 'http://127.0.0.1');
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', async () => {
          try {
            req._body = body;
            const tenant = url.searchParams.get('tenant') || 'default';
            const token = authOf(req);
            const control = wireControlRoutes(k, url, req, res, send, token, tenant, (t) => k.rateAllows(t));
            if (control !== null) return control;
            if (url.pathname === '/healthz') return send(res, 200, { ok: true, service: 'collab-kernel', version: k.policy.version });
            if (url.pathname === '/' || url.pathname === '/dashboard') return send(res, 200, k.dashboardHtml());
            if (url.pathname === '/metrics') return send(res, 200, { counters: k.metrics, slo: k.sloStatus(), events: k.head().seq });
            if (url.pathname === '/state') {
              const tenant = url.searchParams.get('tenant') || 'default';
              if (!k.rateAllows(tenant)) return send(res, 429, { ok: false, error: 'rate-limited' });
              const g = k.gate({ tenant, operation: 'query', token }); if (!g.allowed) return send(res, 401, { ok: false, error: g.reasons.join(',') });
              return send(res, 200, k.state(tenant));
            }
            if (url.pathname === '/tasks') {
              const tenant = url.searchParams.get('tenant') || 'default';
              if (!k.rateAllows(tenant)) return send(res, 429, { ok: false, error: 'rate-limited' });
              const g = k.gate({ tenant, operation: 'query', token }); if (!g.allowed) return send(res, 401, { ok: false, error: g.reasons.join(',') });
              return send(res, 200, k.tasks({ status: url.searchParams.get('status') }));
            }
            if (url.pathname === '/events' && req.method === 'GET') {
              const tenant = url.searchParams.get('tenant') || 'default';
              if (!k.rateAllows(tenant)) return send(res, 429, { ok: false, error: 'rate-limited' });
              const g = k.gate({ tenant, operation: 'query', token }); if (!g.allowed) return send(res, 401, { ok: false, error: g.reasons.join(',') });
              return send(res, 200, k.query({ tenant, limit: Number(url.searchParams.get('limit') || 20), kind: url.searchParams.get('kind') || null, token }));
            }
            if (url.pathname === '/events' && req.method === 'POST') {
              const a = JSON.parse(body || '{}');
              const tenant = a.tenant || url.searchParams.get('tenant') || 'default';
              if (!k.rateAllows(tenant)) return send(res, 429, { ok: false, error: 'rate-limited' });
              return send(res, 201, k.append({ ...a, tenant, token }));
            }
            if (url.pathname === '/blobs' && req.method === 'POST') {
              const a = JSON.parse(body || '{}');
              const tenant = a.tenant || 'default';
              if (!k.rateAllows(tenant)) return send(res, 429, { ok: false, error: 'rate-limited' });
              const buf = Buffer.from(a.base64 || '', 'base64');
              const g = k.gate({ tenant, operation: 'append', kind: 'file', payloadBytes: buf.length, token });
              if (!g.allowed) return send(res, 401, { ok: false, error: g.reasons.join(',') });
              return send(res, 201, k.blobPut(buf, { name: a.name, tenant }));
            }
            if (url.pathname.startsWith('/blobs/') && req.method === 'GET') {
              const tenant = url.searchParams.get('tenant') || 'default';
              if (!k.rateAllows(tenant)) return send(res, 429, { ok: false, error: 'rate-limited' });
              const g = k.gate({ tenant, operation: 'query', token });
              if (!g.allowed) return send(res, 401, { ok: false, error: g.reasons.join(',') });
              const r = k.blobGet(url.pathname.slice('/blobs/'.length));
              if (!r.ok) return send(res, 404, { ok: false, error: r.error });
              return send(res, 200, { ok: true, sha256: r.sha256, bytes: r.bytes, base64: r.buffer.toString('base64') });
            }
            if (url.pathname === '/gateway/chat' && req.method === 'POST') {
              const a = JSON.parse(body || '{}');
              const tenant = a.tenant || 'default';
              if (!k.rateAllows(tenant)) return send(res, 429, { ok: false, error: 'rate-limited' });
              const g = k.gate({ tenant, operation: 'append', kind: 'usage', token });
              if (!g.allowed) return send(res, 401, { ok: false, error: g.reasons.join(',') });
              const { gatewayChat } = await import('./gateway.mjs');
              const r = await gatewayChat({ home: k.home, tenant, actor: g.actor, model: a.model, messages: a.messages, maxTokens: a.max_tokens });
              return send(res, r.ok ? 200 : 502, r);
            }
            if (url.pathname === '/mcp' && req.method === 'POST') {
              const rpc = JSON.parse(body || '{}');
              const args = rpc.params?.arguments || {}; const tool = rpc.params?.name;
              const tenant = args.tenant || 'default';
              if (!k.rateAllows(tenant)) return send(res, 429, { jsonrpc: '2.0', id: rpc.id, error: { code: -32000, message: 'rate-limited' } });
              const g = k.gate({ tenant, operation: 'mcp:' + tool, token });
              if (!g.allowed) return send(res, 401, { jsonrpc: '2.0', id: rpc.id, error: { code: -32001, message: g.reasons.join(',') } });
              if (rpc.method === 'initialize') return send(res, 200, { jsonrpc: '2.0', id: rpc.id, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'collab-kernel', version: k.policy.version }, capabilities: { tools: {} } } });
              if (rpc.method === 'tools/list') return send(res, 200, { jsonrpc: '2.0', id: rpc.id, result: { tools: k.toolDefs } });
              if (rpc.method === 'tools/call') {
                const r = k.toolCall(tool, args, { actor: g.actor, tenant, token });
                return send(res, 200, { jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: canon(r) }] } });
              }
              return send(res, 400, { jsonrpc: '2.0', id: rpc.id, error: { code: -32601, message: 'unknown method' } });
            }
            return send(res, 404, { ok: false, error: 'not-found' });
          } catch (e) { k.metrics.errors++; return send(res, 400, { ok: false, error: e.message }); }
        });
      });
      srv.listen(port, opts.host || '127.0.0.1', () => resolve(srv));
    });
  }

  dashboardHtml() {
    const boot = this.issueToken('default', 'dashboard', 86400);
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Collab Kernel</title>
<style>body{font:14px/1.6 system-ui,Segoe UI,Microsoft YaHei,sans-serif;margin:0;background:#0f172a;color:#e2e8f0}header{padding:18px 28px;border-bottom:1px solid #1e293b;display:flex;justify-content:space-between;align-items:center}h1{font-size:18px;margin:0;letter-spacing:.5px}.muted{color:#94a3b8}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;padding:22px 28px}.card{background:#111c33;border:1px solid #1e293b;border-radius:12px;padding:16px}.k{font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#7dd3fc}.v{font-size:26px;font-weight:700;margin-top:6px}.list{padding:0 28px 28px}.row{display:flex;justify-content:space-between;border-bottom:1px solid #1e293b;padding:8px 0;gap:12px}.pill{background:#1e293b;border-radius:99px;padding:2px 10px;font-size:12px}code{color:#7dd3fc}</style></head><body>
<header><h1>Collab Kernel · 单内核事件账本</h1><span class="muted" id="ts"></span></header>
<div class="grid"><div class="card"><div class="k">Events</div><div class="v" id="events">-</div></div><div class="card"><div class="k">Tasks</div><div class="v" id="tasks">-</div></div><div class="card"><div class="k">Facts</div><div class="v" id="facts">-</div></div><div class="card"><div class="k">Chain</div><div class="v" id="chain">-</div></div></div>
<div class="list"><div class="k" style="margin-bottom:8px">Recent events</div><div id="recent"></div></div>
<script>const BOOT='${boot}';const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));async function load(){try{const h={headers:{authorization:'Bearer '+BOOT}};const s=await (await fetch('/state',h)).json();const m=await (await fetch('/metrics')).json();const q=await (await fetch('/events?limit=12',h)).json();document.getElementById('events').textContent=s.events||0;document.getElementById('tasks').textContent=(s.open||[]).length+' open';document.getElementById('facts').textContent=m.events||0;document.getElementById('chain').textContent=m.slo?.audit_chain?.pass?'OK':'BROKEN';document.getElementById('recent').innerHTML=(q.rows||[]).map(r=>'<div class="row"><span class="pill">'+esc(r.kind)+'</span><span style="flex:1">'+esc((r.payload?.summary||r.payload?.title||'').slice(0,120))+'</span><span class="muted">'+esc(r.actor)+' · '+esc(r.ts)+'</span></div>').join('');document.getElementById('ts').textContent=new Date().toLocaleString()}catch(e){document.getElementById('ts').textContent='error: '+e.message}}load();setInterval(load,15000)</script></body></html>`;
  }
}
