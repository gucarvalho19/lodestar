// Usage: npm run test:worker
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import os from 'node:os';

const require = createRequire(import.meta.url);
const { PobWorker } = require('../main/src/pob/pob-worker.cjs');

let checked = 0;
let errors = 0;
const test = async (name, fn) => {
  checked++;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.error(`FALHOU: ${name}\n  ${err.message}`);
  }
};

function fakeWorker(answers, crashAfterMs = 0) {
  let spawned = 0;
  class FakeWorker extends PobWorker {
    _spawnHostProcess() {
      const n = ++spawned;
      const child = new EventEmitter();
      child.send = (msg) => {
        if (answers(n)) setTimeout(() => child.emit('message', { id: msg.id, ok: true, data: {} }), 20);
        if (crashAfterMs) setTimeout(() => child.emit('exit', 1, null), crashAfterMs);
      };
      child.kill = () => setTimeout(() => child.emit('exit', null, 'SIGTERM'), 5);
      return child;
    }
  }
  return new FakeWorker(os.tmpdir());
}

const stopIdle = (w) => w.idleTimer && clearTimeout(w.idleTimer);

await test('the late exit of a killed host does not fail the next request', async () => {
  const w = fakeWorker((n) => n > 1);
  const first = w.request('ping', {}, 50);
  const second = w.request('ping', {}, 1000);
  assert.equal((await first).ok, false);
  assert.equal((await second).ok, true);
  stopIdle(w);
});

await test('a host that really crashes still fails its request', async () => {
  const w = fakeWorker(() => false, 10);
  const res = await w.request('ping', {}, 1000);
  assert.equal(res.ok, false);
  assert.equal(res.code, 'WORKER_UNHEALTHY');
  stopIdle(w);
});

console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `motor do PoB2: ${checked} testes OK`);
process.exit(errors ? 1 : 0);
