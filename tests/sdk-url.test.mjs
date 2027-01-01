import test from 'node:test';
import assert from 'node:assert/strict';
import { CollabKernel } from '../sdk/ts/client.ts';

test('SDK query values round-trip through URL and retain base path', async (t) => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(new URL(url));
    return { json: async () => ({ ok: true }) };
  });
  const c = new CollabKernel({ base: 'http://localhost:4321/kernel/' });
  const team = '工程 & QA+2';
  await c.state(team);
  await c.tasks(team, 'in progress');
  await c.query(team, 3, 'A&B');
  await c.healthz();
  assert.deepEqual(urls.map(u => [u.pathname, Object.fromEntries(u.searchParams)]), [
    ['/kernel/state', { tenant: team }],
    ['/kernel/tasks', { tenant: team, status: 'in progress' }],
    ['/kernel/events', { tenant: team, limit: '3', kind: 'A&B' }],
    ['/kernel/healthz', {}],
  ]);
});
