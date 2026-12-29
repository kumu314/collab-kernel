// E2-04: content-addressed local blob store (artifacts / attachments).
// Files are stored under <dir>/<sha[0:2]>/<sha256>; identical content is deduplicated.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const SHA_RE = /^[0-9a-f]{64}$/;

export class BlobStore {
  constructor(dir) {
    this.dir = path.resolve(dir);
    fs.mkdirSync(this.dir, { recursive: true });
  }

  _path(sha) { return path.join(this.dir, sha.slice(0, 2), sha); }

  put(input, meta = {}) {
    const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
    const sha256 = createHash('sha256').update(buf).digest('hex');
    const p = this._path(sha256);
    let deduped = false;
    if (fs.existsSync(p)) deduped = true;
    else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, buf); }
    if (meta && meta.name) {
      const sidecar = p + '.json';
      try { fs.writeFileSync(sidecar, JSON.stringify({ sha256, bytes: buf.length, name: meta.name, tenant: meta.tenant || 'default', ts: new Date().toISOString() })); } catch {}
    }
    return { ok: true, sha256, bytes: buf.length, deduped };
  }

  get(sha256) {
    if (typeof sha256 !== 'string' || !SHA_RE.test(sha256)) return { ok: false, error: 'bad-sha' };
    const p = this._path(sha256);
    if (!fs.existsSync(p)) return { ok: false, error: 'not-found' };
    const buf = fs.readFileSync(p);
    return { ok: true, sha256, bytes: buf.length, buffer: buf };
  }

  has(sha256) { return typeof sha256 === 'string' && SHA_RE.test(sha256) && fs.existsSync(this._path(sha256)); }

  stats() {
    let files = 0, bytes = 0;
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.isFile() && !e.name.endsWith('.json')) { files++; bytes += fs.statSync(p).size; }
      }
    };
    walk(this.dir);
    return { ok: true, dir: this.dir, files, bytes };
  }
}
