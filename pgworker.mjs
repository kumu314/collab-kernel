// Worker thread hosting the async PgClient for the synchronous kernel store bridge.
import { parentPort, workerData } from 'node:worker_threads';
import { PgClient } from './pgwire.mjs';

const { url, sab } = workerData;
const flag = new Int32Array(sab);
const client = new PgClient(url);
let port = null;

function notify(msg) {
  if (!port) return;
  port.postMessage(msg);
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
}

parentPort.on('message', async (m) => {
  if (m && m.port) {
    port = m.port;
    try { await client.connect(); notify({ ok: true }); }
    catch (e) { notify({ ok: false, error: e.message }); }
    return;
  }
  const { id, kind, sql, params } = m || {};
  try {
    if (kind === 'exec') { await client.exec(sql); notify({ id, ok: true }); return; }
    if (kind === 'query') { const r = await client.query(sql, params || []); notify({ id, ok: true, rows: r.rows, tag: r.tag }); return; }
    if (kind === 'close') { await client.end(); notify({ id, ok: true }); return; }
    notify({ id, ok: false, error: 'unknown kind ' + kind });
  } catch (e) {
    notify({ id, ok: false, error: e.message });
  }
});
