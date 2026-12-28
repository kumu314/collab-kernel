// Child process used by resilience tests: append until killed.
import path from 'node:path';
import fs from 'node:fs';
import { Kernel, loadPolicy } from '../core.mjs';
const home = process.env.COLLAB_HOME;
const policy = loadPolicy(path.join(home, 'policy.json'));
const k = new Kernel(path.join(home, 'data', 'ledger.db'), policy, { home });
const token = k.issueToken('default', 'crashwriter');
let i = 0;
while (true) {
  k.append({ tenant: 'default', actor: 'crashwriter', kind: 'note', payload: { summary: 'crash-loop', i: i++, pad: 'x'.repeat(500) }, token });
}
