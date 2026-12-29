import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kernel, loadPolicy } from '../core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const policyPath = path.resolve(here, '..', 'policy.json');

test('E2-04 blob store: content-addressed put/get + dedupe', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-blob-'));
  const k = new Kernel(path.join(dir, 'ledger.db'), loadPolicy(policyPath), { home: dir });
  const a = k.blobPut(Buffer.from('hello blob'), { name: 'a.txt' });
  assert.equal(a.ok, true);
  assert.equal(a.bytes, 10);
  assert.equal(a.deduped, false);
  const b = k.blobPut(Buffer.from('hello blob'), { name: 'b.txt' });
  assert.equal(b.deduped, true);
  assert.equal(b.sha256, a.sha256);
  const g = k.blobGet(a.sha256);
  assert.equal(g.ok, true);
  assert.equal(g.buffer.toString(), 'hello blob');
  assert.equal(k.blobGet('not-a-sha').ok, false);
  assert.equal(k.blobGet('0'.repeat(64)).ok, false);
  assert.equal(k.blobStats().files, 1);
  k.db.close(); fs.rmSync(dir, { recursive: true, force: true });
});
