// Minimal TypeScript/JS client for the collab-kernel HTTP API (fetch; no dependencies).
export interface CollabKernelOptions { base?: string; token?: string }

export class CollabKernel {
  base: string;
  token?: string;
  constructor(opts: CollabKernelOptions = {}) {
    this.base = (opts.base || 'http://127.0.0.1:4321').replace(/\/$/, '');
    this.token = opts.token;
  }
  private async req(method: string, path: string, body?: unknown, auth = true): Promise<any> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (auth && this.token) headers.authorization = 'Bearer ' + this.token;
    const r = await fetch(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return r.json();
  }
  healthz() { return this.req('GET', '/healthz', undefined, false); }
  state(tenant = 'default') { return this.req('GET', '/state?' + new URLSearchParams({ tenant })); }
  tasks(tenant = 'default', status?: string) {
    const q = new URLSearchParams({ tenant });
    if (status) q.set('status', status);
    return this.req('GET', '/tasks?' + q);
  }
  query(tenant = 'default', limit = 20, kind?: string) {
    const q = new URLSearchParams({ tenant, limit: String(limit) });
    if (kind) q.set('kind', kind);
    return this.req('GET', '/events?' + q);
  }
  append(kind: string, payload: unknown, tenant = 'default') { return this.req('POST', '/events', { kind, payload, tenant }); }
  gatewayChat(model: string, messages: unknown[], maxTokens = 256) { return this.req('POST', '/gateway/chat', { model, messages, max_tokens: maxTokens }); }
}
