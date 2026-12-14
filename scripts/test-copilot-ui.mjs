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
  passiveSteps,
} from '../renderer/src/web/copilot/adapter.ts';
import { registerCopilot, rememberItem } from '../main/src/copilot/copilot-ipc.cjs';
import { safeExternalUrl } from '../main/src/app/external-url.cjs';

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
const unsafeLinks = [
  'javascript:alert',
  'data:text/html,evil',
  'file:///test',
  'https://user@host',
  '//example.org',
  'http://example.org',
  'HTTP://example.org/x',
];
for (const unsafe of unsafeLinks) {
  assert.equal(externalUrl(unsafe), '', unsafe);
  assert.equal(safeExternalUrl(unsafe), '', 'main process refuses ' + unsafe);
}
assert.deepEqual(inline('[site](http://example.org)'), [{ kind: 'text', text: '[site](http://example.org)' }], 'http: link stays as text');
assert.equal(safeExternalUrl('https://example.org/a?b=1'), 'https://example.org/a?b=1');
console.log('OK markdown: blocks, emphasis, https-only external links (renderer and main), inert HTML');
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
const profiles = [{ id: 'profile-1', name: 'Titan' }];
const upgraderApi = {
  async call(name, args) {
    if (name === 'list_builds') {
      assert.deepEqual(args, {});
      return { ok: true, data: { builds: profiles, active: null } };
    }
    assert.deepEqual(args, { build: 'profile-1' });
    if (name === 'load_build') return { ok: true, data: {} };
    assert.equal(name, 'list_revisions');
    return {
      ok: true,
      data: {
        revisions: [
          { id: 'r2', reason: 'upgrader', label: 'updated in upgrader' },
          { id: 'r1', reason: 'import', label: 'Original' },
        ],
      },
    };
  },
};
const saved = await tool(upgraderApi, 'list_builds', { buildId: 'removed' });
assert.equal(saved.active, '');
assert.deepEqual(saved.rows, profiles);
await tool(upgraderApi, 'load_build', { buildId: saved.rows[0].id });
for (const [locale, label] of [[pt, 'atualizada no Upgrader'], [en, 'updated in Upgrader']]) {
  const revisions = await tool(upgraderApi, 'list_revisions', { buildId: 'profile-1' }, false, locale);
  assert.deepEqual(revisions.rows.map((r) => r.name), ['r2 · ' + label, 'r1 · Original']);
}
console.log('OK Upgrader: no active profile, explicit selection, localized revisions');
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
const passives = {
  objective: 'balanced',
  tradeoff_limit_pct: 5,
  damage_metric: { field: 'CombinedDPS' },
  total: { defense: { field: 'TotalEHP' } },
  steps: [
    {
      target: { name: 'Evasion and Energy Shield' },
      damage: { field: 'CombinedDPS', pct: 0 },
      defense: { field: 'TotalEHP', pct: 3.59 },
      max_hit: { type: 'chaos', pct: 1.73 },
    },
  ],
  strong_tradeoffs: [
    { target: { name: 'Chaos Inoculation' }, damage_pct: 8.31, defense_pct: -32.89, max_hit_pct: -46.62, max_hit_type: 'fire' },
  ],
  warnings: ['STRONG_TRADEOFFS: 1 candidate(s) with a measured gain were set aside because they drop damage, EHP or max hit by more than 5%; see strong_tradeoffs.'],
};
const ptLines = passiveSteps(passives, pt).lines;
assert.deepEqual(ptLines, [
  'Objetivo: Equilibrado',
  'Evasion and Energy Shield · DPS combinado 0,0% · EHP +3,6% · Golpe máximo (caos) +1,7%',
  'Com contrapartida forte, fora da sugestão (queda acima de 5%):',
  'Chaos Inoculation · DPS combinado +8,3% · EHP -32,9% · Golpe máximo (fogo) -46,6%',
]);
assert.match(passiveSteps(passives, en).lines[3], /Chaos Inoculation · .* · EHP -32\.9% · Max hit \(fire\) -46\.6%/);
assert.match(warningText(pt, passives.warnings[0]), /^1 candidato\(s\) com ganho .* mais de 5%\.$/);
assert.equal(adapt(passiveSteps(passives, pt)).warnings[0], 'limited');
console.log('OK passives: objective, effects next to the gain, strong trade-offs apart');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-ui-'));
const handlers = new Map();
const ipcMain = { handle: (name, fn) => handlers.set(name, fn) };
const sender = Object.assign(new EventEmitter(), {
  mainFrame: {},
  isDestroyed: () => false,
  send: (_, p) => sender.emit('event', p.event),
});
const overlay = Object.assign(new EventEmitter(), { mainFrame: {}, isDestroyed: () => false, send: () => {} });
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
  // Executable paths: the renderer cannot set the claude CLI path (copilot:save passes only the model on), and a
  // PoB2 folder it sends is validated (Launch.lua, Modules, lua51.dll, manifest) before the engine loads anything.
  const evilDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-not-pob-'));
  fs.writeFileSync(path.join(evilDir, 'lua51.dll'), 'MZ');
  await invoke('save', {
    ...saved.config,
    provider: 'claude-code',
    model: 'haiku',
    pobPath: evilDir,
    claudeCode: { path: path.join(evilDir, 'claude.exe') },
    path: path.join(evilDir, 'claude.exe'),
  });
  assert.equal(host.config.get().claudeCode.path, '', 'the claude CLI path is not taken from the renderer');
  const engineState = (await host.status()).engine;
  assert.notEqual(engineState?.pob?.path, evilDir, 'a folder without PoB2 is never used by the engine');
  const { validatePobPath } = await import('../main/src/pob/pob-discovery.cjs');
  assert.equal(validatePobPath(evilDir).valid, false);
  fs.rmSync(evilDir, { recursive: true, force: true });
  console.log('OK real host: settings, providers, tools, secret storage, overlay restrictions, executable paths');
} finally {
  await shutdown();
  fs.rmSync(userDataDir, { recursive: true, force: true });
}

const { createScriptedProvider } = await import('../main/src/copilot/agent/index.cjs');
const { chatHistory, lastChat, rememberChat } = await import('../renderer/src/web/copilot/chat-history.ts');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-chat-'));
const prompts = [PT_BR['cp.overlayPrompt'], EN['cp.overlayPrompt']];
const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
});
function startChat() {
  const provider = createScriptedProvider({ script: () => [{ text: ['Resposta'] }] });
  const real = createCopilotHost({ userDataDir: profile, agentProviders: [provider] });
  real.config.set({ provider: 'scripted', enabled: true });
  return registerCopilot({ ...deps, host: real, mock: false });
}
let closeChat = startChat();
try {
  assert.equal(lastChat([]), '');
  await invoke('send', 'chat_first', 'Primeira', { mode: 'chat' });
  await invoke('send', 'chat_second', 'Segunda', { mode: 'chat' });
  rememberItem('ring');
  for (const [n, prompt] of prompts.entries())
    await from(overlay)('send', 'legacy' + n, prompt, { mode: 'overlay', item: 'ring' });
  await from(overlay)('send', 'overlay_new', 'Item', { mode: 'overlay', item: 'ring' });
  rememberChat('chat_first');
  rememberChat('');
  await closeChat();
  closeChat = startChat();
  const all = await invoke('list');
  assert.equal(all.length, 5);
  const rows = chatHistory(all, prompts);
  assert.equal(rows.length, 2);
  assert.equal(lastChat(rows), 'chat_first');
  const turns = await invoke('get', lastChat(rows));
  assert.equal(turns[0].text, 'Primeira');
  assert.equal(turns[0].events.at(-1).message, 'Resposta');
  await invoke('delete', 'chat_first');
  assert.equal(lastChat(chatHistory(await invoke('list'), prompts)), 'chat_second');
  console.log('OK chat: real store restart, selected history, empty new chat, item exclusion, deletion');
} finally {
  delete globalThis.localStorage;
  await closeChat();
  fs.rmSync(profile, { recursive: true, force: true });
}
