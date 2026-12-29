// Minimal zero-dependency PostgreSQL wire-protocol client (v3.0, text format).
// Supports: startup, trust/cleartext/md5/SCRAM-SHA-256 auth, simple query (exec) and
// extended query with parameter binding (query). Async; used by pgworker.mjs.
import net from 'node:net';
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

const OID = { bool: 16, bytea: 17, int8: 20, int2: 21, int4: 23, float4: 700, float8: 701, numeric: 1700, json: 114, jsonb: 3802 };

function parseUrl(url) {
  const u = new URL(url);
  return { host: u.hostname, port: Number(u.port || 5432), user: decodeURIComponent(u.username || 'postgres'), password: decodeURIComponent(u.password || ''), database: decodeURIComponent(u.pathname.replace(/^\//, '') || 'postgres') };
}

function encodeValue(v) {
  if (v === null || v === undefined) return null;
  if (Buffer.isBuffer(v)) return '\\x' + v.toString('hex');
  if (typeof v === 'boolean') return v ? 't' : 'f';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function decodeValue(oid, text) {
  if (text === null) return null;
  switch (oid) {
    case OID.bool: return text === 't';
    case OID.int2: case OID.int4: case OID.int8: return Number(text);
    case OID.float4: case OID.float8: case OID.numeric: return Number(text);
    case OID.bytea: { const h = text.startsWith('\\x') ? text.slice(2) : text; return Buffer.from(h, 'hex'); }
    case OID.json: case OID.jsonb: { try { return JSON.parse(text); } catch { return text; } }
    default: return text;
  }
}

export class PgClient {
  constructor(url) {
    this.cfg = parseUrl(url);
    this.socket = null;
    this.buf = Buffer.alloc(0);
    this.pending = [];
    this.connected = false;
    this.scram = null;
  }

  _connect() {
    return new Promise((resolve, reject) => {
      const s = net.connect({ host: this.cfg.host, port: this.cfg.port });
      this.socket = s;
      s.on('connect', () => { this._sendStartup(); });
      s.on('error', (e) => { this._fail(e); });
      s.on('data', (chunk) => { this.buf = Buffer.concat([this.buf, chunk]); this._drain(); });
      this._onReady = resolve;
      this._onError = reject;
    });
  }

  _fail(err) {
    this.connected = false;
    if (this._onError) { const f = this._onError; this._onError = null; this._onReady = null; f(err); }
    for (const p of this.pending.splice(0)) p.reject(err);
  }

  _sendStartup() {
    const { user, database } = this.cfg;
    const parts = [Buffer.from('user\0' + user + '\0'), Buffer.from('database\0' + database + '\0'), Buffer.from('client_encoding\0UTF8\0'), Buffer.from('\0')];
    const body = Buffer.concat(parts);
    const head = Buffer.alloc(8);
    head.writeInt32BE(8 + body.length, 0);
    head.writeInt32BE(196608, 4); // protocol 3.0
    this.socket.write(Buffer.concat([head, body]));
  }

  _write(type, payload) {
    const b = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
    const head = Buffer.alloc(5);
    head.writeUInt8(type.charCodeAt(0), 0);
    head.writeInt32BE(4 + b.length, 1);
    this.socket.write(Buffer.concat([head, b]));
  }

  _cstr(s) { return Buffer.from(s + '\0', 'utf8'); }

  _drain() {
    while (this.buf.length >= 5) {
      const type = String.fromCharCode(this.buf[0]);
      const len = this.buf.readInt32BE(1);
      if (this.buf.length < 1 + len) return;
      const payload = this.buf.subarray(5, 1 + len);
      this.buf = this.buf.subarray(1 + len);
      this._handleMessage(type, payload);
    }
  }

  _handleMessage(type, payload) {
    if (type === 'R') return this._handleAuth(payload);
    if (type === 'Z') { // ReadyForQuery
      const p = this.pending.shift();
      if (p) p.resolve();
      if (!this.connected) { this.connected = true; if (this._onReady) { const r = this._onReady; this._onReady = null; this._onError = null; r(); } }
      return;
    }
    if (type === 'E') { const err = this._parseError(payload); const p = this.pending[0]; if (p) p.error = err; return; }
    if (type === 'T') { const f = this._parseRowDescription(payload); const p = this.pending[0]; if (p) { p.fields = f; p.rows = []; } return; }
    if (type === 'D') { const row = this._parseDataRow(payload, this.pending[0]); const p = this.pending[0]; if (p) p.rows.push(row); return; }
    if (type === 'C') { const tag = payload.toString('utf8').replace(/\0$/, ''); const p = this.pending[0]; if (p) p.tag = tag; return; }
    if (type === 'S' || type === 'N' || type === 'K' || type === '1' || type === '2' || type === 'n' || type === 't') return;
    // ignore others (ParameterStatus etc.)
  }

  _parseError(payload) {
    const fields = {};
    let i = 0;
    while (i < payload.length) {
      const t = String.fromCharCode(payload[i++]);
      if (t === '\0') break;
      const end = payload.indexOf(0, i);
      fields[t] = payload.subarray(i, end).toString('utf8');
      i = end + 1;
    }
    const e = new Error(fields.M || 'postgres error');
    e.code = fields.C; e.detail = fields.D; e.hint = fields.H;
    return e;
  }

  _parseRowDescription(payload) {
    const n = payload.readInt16BE(0);
    let i = 2; const fields = [];
    for (let k = 0; k < n; k++) {
      const end = payload.indexOf(0, i);
      const name = payload.subarray(i, end).toString('utf8'); i = end + 1;
      i += 4; // table oid
      i += 2; // attr num
      const typeOID = payload.readInt32BE(i); i += 4;
      i += 2; // type size
      i += 4; // type mod
      i += 2; // format
      fields.push({ name, typeOID });
    }
    return fields;
  }

  _parseDataRow(payload, p) {
    const n = payload.readInt16BE(0);
    let i = 2; const row = {};
    const fields = p?.fields || [];
    for (let k = 0; k < n; k++) {
      const len = payload.readInt32BE(i); i += 4;
      const name = fields[k]?.name ?? ('col' + k);
      if (len === -1) { row[name] = null; continue; }
      const text = payload.subarray(i, i + len).toString('utf8'); i += len;
      row[name] = decodeValue(fields[k]?.typeOID, text);
    }
    return row;
  }

  _handleAuth(payload) {
    const code = payload.readInt32BE(0);
    if (code === 0) return; // ok
    if (code === 3) { this._write('p', this._cstr(this.cfg.password)); return; }
    if (code === 5) {
      const salt = payload.subarray(4, 8);
      const inner = createHash('md5').update(this.cfg.password + this.cfg.user).digest('hex');
      const outer = createHash('md5').update(Buffer.concat([Buffer.from(inner), salt])).digest('hex');
      this._write('p', this._cstr('md5' + outer));
      return;
    }
    if (code === 10) { // SASL
      const mech = payload.subarray(4).toString('utf8');
      if (!mech.includes('SCRAM-SHA-256')) throw new Error('unsupported SASL mechanism: ' + mech);
      const nonce = randomBytes(18).toString('base64');
      this.scram = { nonce, clientFirstBare: 'n=,r=' + nonce };
      const first = 'n,,' + this.scram.clientFirstBare;
      const b = Buffer.from(first, 'utf8');
      const head = Buffer.alloc(4 + 13 + 4);
      // SASLInitialResponse: mechanism cstring + int32 length + initial response
      const mechBuf = Buffer.from('SCRAM-SHA-256\0', 'utf8');
      const msg = Buffer.alloc(mechBuf.length + 4 + b.length);
      mechBuf.copy(msg, 0); msg.writeInt32BE(b.length, mechBuf.length); b.copy(msg, mechBuf.length + 4);
      this._write('p', msg);
      return;
    }
    if (code === 11) { // SASL continue
      const serverFirst = payload.subarray(4).toString('utf8');
      const kv = Object.fromEntries(serverFirst.split(',').map((x) => { const idx = x.indexOf('='); return [x.slice(0, idx), x.slice(idx + 1)]; }));
      const salt = Buffer.from(kv.s, 'base64');
      const iter = Number(kv.i);
      const salted = pbkdf2Sync(this.cfg.password, salt, iter, 32, 'sha256');
      const clientKey = createHmac('sha256', salted).update('Client Key').digest();
      const storedKey = createHash('sha256').update(clientKey).digest();
      const withoutProof = 'c=biws,r=' + kv.r;
      const authMessage = this.scram.clientFirstBare + ',' + serverFirst + ',' + withoutProof;
      const clientSig = createHmac('sha256', storedKey).update(authMessage).digest();
      const proof = Buffer.alloc(clientKey.length);
      for (let i = 0; i < clientKey.length; i++) proof[i] = clientKey[i] ^ clientSig[i];
      const final = withoutProof + ',p=' + proof.toString('base64');
      this._write('p', Buffer.from(final, 'utf8'));
      this.scram.expectedServerSig = createHmac('sha256', createHmac('sha256', salted).update('Server Key').digest()).update(authMessage).digest('base64');
      return;
    }
    if (code === 12) { return; } // SASL final (verification optional)
    throw new Error('unsupported auth code ' + code);
  }

  async connect() {
    if (this.connected) return;
    await this._connect();
  }

  // simple query: supports multiple statements (no parameters)
  async exec(sql) {
    await this.connect();
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve: () => resolve(true), reject, fields: [], rows: [] });
      this._write('Q', this._cstr(sql));
      // attach error check on resolve
      const p = this.pending[this.pending.length - 1];
      const origResolve = p.resolve;
      p.resolve = () => { if (p.error) reject(p.error); else origResolve(); };
    });
  }

  // extended query with parameters
  async query(sql, params = []) {
    await this.connect();
    return new Promise((resolve, reject) => {
      const entry = { resolve: () => { if (entry.error) reject(entry.error); else resolve({ rows: entry.rows || [], rowCount: entry.rows?.length || 0, fields: entry.fields || [], tag: entry.tag }); }, reject, fields: [], rows: [] };
      this.pending.push(entry);
      const parse = Buffer.concat([this._cstr(''), this._cstr(sql), Buffer.from([0, 0])]); // 0 param types (infer)
      this._write('P', parse);
      const enc = params.map(encodeValue);
      const parts = [this._cstr(''), this._cstr(''), Buffer.from([0, 0])]; // portal, stmt, 0 param format codes (text)
      const n = Buffer.alloc(2); n.writeInt16BE(enc.length, 0); parts.push(n);
      for (const v of enc) {
        if (v === null) { const l = Buffer.alloc(4); l.writeInt32BE(-1, 0); parts.push(l); }
        else { const b = Buffer.from(v, 'utf8'); const l = Buffer.alloc(4); l.writeInt32BE(b.length, 0); parts.push(l, b); }
      }
      parts.push(Buffer.from([0, 0])); // 0 result format codes (text)
      this._write('B', Buffer.concat(parts));
      this._write('D', Buffer.concat([Buffer.from('P'), this._cstr('')]));
      this._write('E', Buffer.concat([this._cstr(''), Buffer.from([0, 0, 0, 0])]));
      this._write('S', Buffer.alloc(0));
    });
  }

  async end() {
    try { this._write('X', Buffer.alloc(0)); } catch {}
    try { this.socket?.end(); } catch {}
    this.connected = false;
  }
}
