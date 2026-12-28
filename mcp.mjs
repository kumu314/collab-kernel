#!/usr/bin/env node
// stdio MCP server for collab-kernel (newline-delimited JSON-RPC 2.0).
import { Kernel, loadPolicy } from './core.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function startMcp(opts = {}) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const home = path.resolve(opts.home || process.env.COLLAB_HOME || here);
  const dbPath = opts.dbPath || path.join(home, 'data', 'ledger.db');
  const policyPath = opts.policyPath || path.join(home, 'policy.json');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const k = new Kernel(dbPath, loadPolicy(policyPath), { home });
  const actor = process.env.COLLAB_ACTOR || process.env.OCTOBOARD_AGENT || 'zcode';
  const tenant = process.env.COLLAB_TENANT || 'default';
  let buf = '';
  const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
  const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
  const error = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

  const handle = (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id === undefined || msg.id === null) return; // notification
    const { id, method, params = {} } = msg;
    try {
      if (method === 'initialize') {
        reply(id, { protocolVersion: params.protocolVersion || '2024-11-05', serverInfo: { name: 'collab-kernel', version: k.policy.version }, capabilities: { tools: {} } });
      } else if (method === 'tools/list') {
        reply(id, { tools: k.toolDefs });
      } else if (method === 'tools/call') {
        const name = params.name;
        const args = params.arguments || {};
        const token = k.issueToken(args.tenant || tenant, args.agent || actor, 3600);
        const r = k.toolCall(name, args, { actor: args.agent || actor, tenant: args.tenant || tenant, token });
        reply(id, { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r && r.ok === false ? true : false });
      } else if (method === 'ping') {
        reply(id, {});
      } else if (method === 'resources/list') {
        reply(id, { resources: [] });
      } else if (method === 'prompts/list') {
        reply(id, { prompts: [] });
      } else {
        error(id, -32601, 'method not found: ' + method);
      }
    } catch (e) {
      error(id, -32603, e.message);
    }
  };

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line) handle(line);
    }
  });
  process.stdin.on('end', () => { try { k.db.close(); } catch {} process.exit(0); });
  process.on('SIGTERM', () => { try { k.db.close(); } catch {} process.exit(0); });
  return k;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startMcp();
