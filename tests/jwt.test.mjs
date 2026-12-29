import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, sign as signData } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const policyPath = path.resolve(here, '..', 'policy.json');
const b64 = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');

function makeJwt(privateKey, payload, header = { alg: 'RS256', typ: 'JWT', kid: 'k1' }, alg = 'RS256', hash = 'sha256') {
  const data = b64(header) + '.' + b64(payload);
  const sig = signData(hash, Buffer.from(data), privateKey).toString('base64url');
  return data + '.' + sig;
}

test('E3-01 JWT RS256: valid token authenticates, bad tokens denied', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-jwt-'));
  const p = loadPolicy(policyPath);
  p.auth = { jwt: { enabled: true, issuer: 'https://idp.test', audience: 'collab-kernel', algorithms: ['RS256'], jwks: [jwk], defaultTenant: 'default' } };
  const k = new Kernel(path.join(dir, 'ledger.db'), p, { home: dir });
  const now = Math.floor(Date.now() / 1000);
  const good = makeJwt(privateKey, { sub: 'zcode', tenant: 'default', iss: 'https://idp.test', aud: 'collab-kernel', iat: now, exp: now + 300 });
  const r = k.append({ tenant: 'default', actor: 'whatever', kind: 'note', payload: { x: 1 }, token: good });
  assert.equal(r.ok, true);
  // expired
  const expired = makeJwt(privateKey, { sub: 'zcode', tenant: 'default', iss: 'https://idp.test', aud: 'collab-kernel', exp: now - 10 });
  assert.match(k.append({ tenant: 'default', actor: 'zcode', kind: 'note', payload: { x: 2 }, token: expired }).error, /expired/);
  // wrong audience
  const badAud = makeJwt(privateKey, { sub: 'zcode', tenant: 'default', iss: 'https://idp.test', aud: 'other', exp: now + 300 });
  assert.match(k.append({ tenant: 'default', actor: 'zcode', kind: 'note', payload: { x: 3 }, token: badAud }).error, /bad-audience/);
  // wrong issuer
  const badIss = makeJwt(privateKey, { sub: 'zcode', tenant: 'default', iss: 'https://evil.test', aud: 'collab-kernel', exp: now + 300 });
  assert.match(k.append({ tenant: 'default', actor: 'zcode', kind: 'note', payload: { x: 4 }, token: badIss }).error, /bad-issuer/);
  // alg none
  const noneTok = b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({ sub: 'zcode', tenant: 'default', exp: now + 300 }) + '.';
  assert.match(k.append({ tenant: 'default', actor: 'zcode', kind: 'note', payload: { x: 5 }, token: noneTok }).error, /alg-not-allowed/);
  // tampered payload
  const parts = good.split('.');
  const tampered = parts[0] + '.' + b64({ sub: 'admin', tenant: 'default', exp: now + 300 }) + '.' + parts[2];
  assert.match(k.append({ tenant: 'default', actor: 'zcode', kind: 'note', payload: { x: 6 }, token: tampered }).error, /bad-signature/);
  // unknown tenant claim
  const badTenant = makeJwt(privateKey, { sub: 'zcode', tenant: 'nope', iss: 'https://idp.test', aud: 'collab-kernel', exp: now + 300 });
  assert.match(k.append({ tenant: 'default', actor: 'zcode', kind: 'note', payload: { x: 7 }, token: badTenant }).error, /tenant-mismatch/);
  assert.equal(k.head().seq, 1);
  k.db.close(); fs.rmSync(dir, { recursive: true, force: true });
});

test('E3-01 JWT ES256: valid token authenticates', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'e1', alg: 'ES256', use: 'sig' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-jwt2-'));
  const p = loadPolicy(policyPath);
  p.auth = { jwt: { enabled: true, issuer: '', audience: '', algorithms: ['ES256'], jwks: [jwk], defaultTenant: 'default' } };
  const k = new Kernel(path.join(dir, 'ledger.db'), p, { home: dir });
  const now = Math.floor(Date.now() / 1000);
  const header = b64({ alg: 'ES256', typ: 'JWT', kid: 'e1' });
  const payload = b64({ sub: 'zcode', tenant: 'default', exp: now + 300 });
  const sig = signData('sha256', Buffer.from(header + '.' + payload), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  const r = k.append({ tenant: 'default', actor: 'whatever', kind: 'note', payload: { x: 1 }, token: header + '.' + payload + '.' + sig });
  assert.equal(r.ok, true);
  k.db.close(); fs.rmSync(dir, { recursive: true, force: true });
});
