import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { adapt, answer, tool } from '../renderer/src/web/copilot/adapter.ts';
import { registerCopilot, rememberItem } from '../main/src/copilot/copilot-ipc.cjs';

const block = adapt({
  before: { life: 20, es: 0, cold: 60 },
  after: { life: 0, es: 20, cold: null },
  stats: { fire: 90, str: 20, es: NaN },
  caps: { fire: 75 },
  requirements: { str: 21 },
  as_of: 'invalid',
});
assert.deepEqual(
  block.changes.map((x) => x.delta),
  [-20, 20],
);
assert.equal(block.metrics.length, 2);
assert.equal(block.metrics[0].extra, 15);
assert.equal(block.metrics[1].required, 21);
assert.equal(block.at, '');
assert.throws(() => adapt(null));
assert.equal(
  answer({
    events: [
      { type: 'text_delta', text: 'A' },
      { type: 'done', message: 'AB' },
    ],
  }),
  'AB',
);
await assert.rejects(tool({ call: async () => ({ ok: false, error: 'BAD' }) }, 'example'), /BAD/);
console.log('OK adapter: deltas, caps, requirements, malformed data, stream, failure');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-ui-'));
const handlers = new Map();
const ipcMain = { handle: (name, fn) => handlers.set(name, fn) };
const sender = Object.assign(new EventEmitter(), {
  mainFrame: {},
  isDestroyed: () => false,
  send: (_, p) => sender.emit('event', p.event),
});
const overlay = { mainFrame: {} };
const shared = { mainWin: { webContents: sender }, itemWin: { webContents: overlay } };
const safeStorage = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async () => Buffer.from('encrypted-fixture'),
};
const from =
  (who) =>
  (method, ...args) =>
    handlers.get('copilot:' + method)({ sender: who, senderFrame: who.mainFrame }, ...args);
const invoke = from(sender);
const deps = { shared, ipcMain, safeStorage, dataDir };
const stop = registerCopilot({ ...deps, mock: true });
try {
  await assert.rejects(from({ mainFrame: {} })('status'));
  await assert.rejects(handlers.get('copilot:status')({ sender, senderFrame: {} }));
  await assert.rejects(from(overlay)('save', {}));
  const { config } = await invoke('status');
  assert.equal(config.enabled, false);
  await assert.rejects(invoke('send', 'one', 'hello', {}));
  await assert.rejects(invoke('save', { ...config, provider: 'invalid' }));
  await assert.rejects(
    invoke('save', { ...config, provider: 'openai-compatible', url: 'http://example.org' }),
  );
  await assert.rejects(invoke('call', 'simulate_item', []));
  const enabled = { ...config, enabled: true, provider: 'anthropic' };
  const state = await invoke('save', enabled, 'test-secret');
  assert(!JSON.stringify(state).includes('test-secret'));
  assert(
    !fs.readFileSync(path.join(dataDir, 'mock-settings.json'), 'utf8').includes('test-secret'),
  );
  assert.deepEqual(state.keys, ['anthropic']);
  assert((await invoke('test')).ok);
  assert.deepEqual((await invoke('save', { ...enabled, enabled: false }, null)).keys, []);
  await invoke('save', { ...enabled, provider: 'claude-code' });
  console.log('OK IPC: sender, frame, arguments, disabled, provider, encrypted key lifecycle');
  const call = (name, args = {}) => invoke('call', name, args);
  assert(!(await call('unknown')).ok);
  assert((await call('import_build', { input: 'demo' })).ok);
  rememberItem('ring');
  assert.equal(await invoke('lastItem'), 'ring');
  await assert.rejects(from(overlay)('call', 'restore_revision', {}));
  await assert.rejects(from(overlay)('call', 'simulate_item', { item: 'other' }));
  assert((await from(overlay)('call', 'simulate_item', { item: 'ring' })).ok);
  const events = [];
  sender.on('event', (e) => events.push(e.type));
  for (const approve of [false, true]) {
    sender.once('event', (e) => void invoke('confirm', e.id, approve));
    await invoke('send', 'one', 'save', {});
    assert.equal((await call('list_revisions')).data.rows.length, approve ? 3 : 2);
  }
  assert(
    events.includes('tool_call') &&
      events.includes('tool_result') &&
      events.includes('text_delta') &&
      events.includes('done'),
  );
  assert.equal((await invoke('list')).length, 1);
  assert.equal((await invoke('get', 'one')).length, 2);
  await invoke('delete', 'one');
  assert.equal((await invoke('list')).length, 0);
  sender.once('event', () => void invoke('cancel', 'two'));
  await invoke('send', 'two', 'save', {});
  assert.equal((await call('list_revisions')).data.rows.length, 3);
  console.log('OK IPC: tools, overlay, stream, approve, reject, cancel, history');
} finally {
  await stop();
  fs.rmSync(dataDir, { force: true, recursive: true });
}
