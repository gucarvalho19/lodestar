import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createCopilotHost } from '../main/src/copilot/app-host.cjs';
import { PT_BR } from '../renderer/src/web/i18n/pt-BR.ts';
import { EN } from '../renderer/src/web/i18n/en.ts';
import {
  adapt,
  answer,
  tool,
  comparison,
  overview,
  warningText,
  issueText,
  displayNumber,
} from '../renderer/src/web/copilot/adapter.ts';
import { registerCopilot, rememberItem } from '../main/src/copilot/copilot-ipc.cjs';

import { markdown, inline, externalUrl } from '../renderer/src/web/copilot/markdown.ts';
assert.deepEqual(
  markdown(
    '**A**\n- b\n- c\n1. d\n|x|y|\n|---|---|\n|1|2|\n\x60\x60\x60js\nalert(1)\n\x60\x60\x60',
  ).map((b) => b.kind),
  ['paragraph', 'ul', 'ol', 'table', 'pre'],
);
assert.equal(inline('**123**')[0].kind, 'bold');
assert.equal(inline('[site](https://example.org)')[0].kind, 'link');
assert.equal(inline('<script>alert(1)</script>')[0].kind, 'text');
for (const unsafe of [
  'javascript:alert',
  'data:text/html,evil',
  'file:///test',
  'https://user@host',
  '//example.org',
])
  assert.equal(externalUrl(unsafe), '');
console.log('OK markdown: blocks, emphasis, safe external links, inert HTML');
const language = (dict, locale) => ({
  locale: () => locale,
  t: (key, params = {}) => (dict[key] || key).replace(/\{(\w+)\}/g, (_, k) => params[k]),
});
const pt = language(PT_BR, 'pt-BR'),
  en = language(EN, 'en-US');
const warning = 'RES_CAP_LOST: cold_res drops below cap (75 -> 66, cap 75)';
assert.match(warningText(pt, warning), /frio cai de 75% para 66%/);
assert.match(warningText(en, warning), /drops from 75% to 66%/);
assert.equal(warningText(pt, 'OTHER: unknown'), 'OTHER: unknown');
assert.equal(issueText(pt, { code: 'OTHER', message: 'original' }), 'original');
assert.match(
  issueText(pt, { code: 'OVER_RESERVED', data: { field: 'SpiritUnreserved', value: -91 } }),
  /Espírito.*91/,
);
assert.equal(displayNumber(2529885.431, 'pt-BR'), '2.529.885');
assert.equal(displayNumber(12.34, 'pt-BR', true, true), '+12,3%');
assert.equal(adapt({ before: { life: 0 }, after: { life: 1 } }).changes[0].pct, null);
const rings = comparison({
  recommended_slot: 'Ring 2',
  results: [
    { slot: 'Ring 1', warnings: ['a'] },
    { slot: 'Ring 2', warnings: ['b'] },
  ],
});
assert.deepEqual(comparison(rings.rawComparison, 'Ring 1').warnings, ['a']);
console.log('OK localization: engine codes, fallback, percentages, slot-specific warnings');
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

const live = overview(
  {
    main_skill: 'Spark',
    skill_groups: [{ enabled: true, skills: ['Spark'], supports: ['Pierce'] }],
    items: { Helmet: { name: 'A' } },
  },
  {
    stats: {
      offense: { primary: { field: 'CombinedDPS', value: 423.1 } },
      requirements: { dex: 12 },
      attributes: { dex: 16 },
    },
  },
  {
    defenses: {
      ehp: 4567,
      pools: { life: 1234 },
      resistances: { fire: { value: 75, cap: 75, total_uncapped: 91 } },
    },
  },
  { issues: [{ message: 'warning' }] },
);
assert.equal(live.metrics.find((m) => m.key === 'dps').n, 423.1);
assert.equal(live.metrics.find((m) => m.key === 'fire').extra, 16);
assert.deepEqual(live.skills, ['Spark · Pierce']);
assert.deepEqual(live.items, ['Helmet · A']);
assert.deepEqual(live.warnings, ['warning']);
const result = {
  recommended_slot: 'Ring 2',
  results: [
    { slot: 'Ring 1', primary: { field: 'CombinedDPS', before: 42, after: 0 } },
    { slot: 'Ring 2', deltas: [{ field: 'TotalEHP', before: 10, after: 13 }] },
  ],
};
assert.equal(comparison(result).changes[0].delta, 3);
assert.equal(comparison(result, 'Ring 1').changes[0].delta, -42);
console.log('OK PoB2: overview, warnings, overcap, primary metric, slot selection');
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

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-host-ui-'));
const host = createCopilotHost({
  userDataDir,
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: () => Buffer.from('fixture'),
    decryptString: () => '',
  },
});
const shutdown = registerCopilot({ ...deps, host, mock: false });
try {
  const { config, tools } = await invoke('status');
  assert(tools.includes('simulate_item'));
  assert.equal(config.enabled, false);
  const next = await invoke('save', {
    ...config,
    provider: 'claude-code',
    model: 'haiku',
    enabled: true,
  });
  assert.equal(next.config.model, 'haiku');
  assert.equal(host.config.get().claudeCode.model, 'haiku');
  assert(next.providers.some((p) => p.id === 'claude-code'));
  assert.equal((await invoke('call', 'list_builds', {})).data.builds.length, 0);
  await assert.rejects(
    from(overlay)('call', 'simulate_item', { item_text: 'ring', build: 'other' }),
  );
  await assert.rejects(invoke('call', 'save_build_planner_file', { confirm: true }));
  const saved = await invoke('save', { ...config, provider: 'anthropic' }, 'fake-key');
  assert(saved.keys.includes('anthropic'));
  assert(!JSON.stringify(saved).includes('fake-key'));
  assert(!(await invoke('save', saved.config, null)).keys.includes('anthropic'));
  console.log('OK real host: settings, providers, tools, secret storage and overlay restrictions');
} finally {
  await shutdown();
  fs.rmSync(userDataDir, { recursive: true, force: true });
}
