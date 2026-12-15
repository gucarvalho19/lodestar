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
  resultSummary,
  when,
} from '../renderer/src/web/copilot/adapter.ts';
import { registerCopilot, rememberItem } from '../main/src/copilot/copilot-ipc.cjs';
import { safeExternalUrl } from '../main/src/app/external-url.cjs';

import { inverse, noteLength } from '../renderer/src/web/copilot/notes.ts';
assert.equal(noteLength('  🏹  \t mapa   '), 6);
assert.equal(noteLength('🏹'.repeat(280)), 280);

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
// A source written as a bare address, in <>, or as a wiki link with parentheses is a link too; the sentence's
// punctuation stays outside it.
assert.deepEqual(inline('Fonte: https://example.org/wiki/Fireball_(skill).'), [
  { kind: 'text', text: 'Fonte: ' },
  { kind: 'link', text: 'https://example.org/wiki/Fireball_(skill)', url: 'https://example.org/wiki/Fireball_(skill)' },
  { kind: 'text', text: '.' },
]);
assert.deepEqual(inline('(ver https://example.org/a), e <https://example.org/b>'), [
  { kind: 'text', text: '(ver ' },
  { kind: 'link', text: 'https://example.org/a', url: 'https://example.org/a' },
  { kind: 'text', text: '), e ' },
  { kind: 'link', text: 'https://example.org/b', url: 'https://example.org/b' },
]);
assert.deepEqual(inline('[Fireball](https://example.org/wiki/Fireball_(skill))'), [
  { kind: 'link', text: 'Fireball', url: 'https://example.org/wiki/Fireball_(skill)' },
]);
assert.deepEqual(inline('http://example.org/a e https://user@example.org/b'), [
  { kind: 'text', text: 'http://example.org/a e ' },
  { kind: 'text', text: 'https://user@example.org/b' },
], 'a bare address that is not a clean https one stays as text');
assert.equal(inline('\x60https://example.org/a\x60')[0].kind, 'code');
console.log('OK markdown: blocks, emphasis, https-only external links (renderer and main), bare addresses, inert HTML');
const language = (dict, locale) => ({
  locale: () => locale,
  t: (key, params = {}) => (dict[key] || key).replace(/\{(\w+)\}/g, (_, k) => params[k]),
});
const pt = language(PT_BR, 'pt-BR'),
  en = language(EN, 'en-US');
// The chat names every tool the model may call, in both languages, and the fixed parts of a tool's short result.
for (const name of ['search_wiki', 'get_wiki_page', 'search_poe2db', 'get_poe2db_page', 'get_craft_pool', 'list_craft_materials', 'estimate_craft_step'])
  for (const dict of [PT_BR, EN]) assert.ok(dict['cp.' + name] && !dict['cp.' + name].includes('_'), name);
assert.notEqual(PT_BR['cp.get_poe2db_page'], EN['cp.get_poe2db_page']);
assert.equal(resultSummary(en, { ok: false, summary: 'recusado pelo jogador' }), EN['cp.denied'], 'read back from disk, without the code');
assert.equal(resultSummary(en, { ok: false, summary: 'x', code: 'DENIED_BY_USER' }), EN['cp.denied']);
assert.equal(resultSummary(pt, { ok: false, summary: 'recusado pelo jogador', code: 'DENIED_BY_USER' }), PT_BR['cp.denied']);
assert.equal(resultSummary(en, { ok: false, summary: 'ferramenta desconhecida: foo' }), 'Unknown tool: foo');
assert.equal(resultSummary(en, { ok: false, summary: 'argumentos inválidos: /name: required' }), 'Invalid arguments: /name: required');
assert.equal(resultSummary(en, { ok: false, summary: 'TIMEOUT: The tool did not answer within 30 s.' }), 'TIMEOUT: The tool did not answer within 30 s.');
assert.equal(resultSummary(en, { ok: true, summary: '3 itens' }), '3 items');
assert.match(resultSummary(en, { ok: true, summary: 'results, next · fonte: PoE2 Wiki · de 2026-12-10T12:00:00.000Z' }), /^results, next · source: PoE2 Wiki · as of 12\/10\/26, /);
assert.equal(resultSummary(pt, { ok: true, summary: 'title, text · fonte: PoE2DB · de 2026-12-10' }), 'title, text · fonte: PoE2DB · de 10/12/2026');
assert.equal(resultSummary(en, { ok: true, summary: 'DPS 1 · EHP 2 · MOCK' }), 'DPS 1 · EHP 2 · MOCK');
assert.equal(when('', 'en-US'), '');
assert.equal(when('soon', 'en-US'), 'soon');
const sent = { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' };
assert.match(when('2026-12-10T12:00:00.000Z', 'pt-BR', sent), /^\d\d\/12,? \d\d:00$/);
assert.match(when('2026-12-10T12:00:00.000Z', 'en-US', sent), /^12\/\d\d, \d\d:00 [AP]M$/);
console.log('OK chat texts: tool names in both languages, refusal and result summary, dates by language');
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
  send: (channel, p) => (channel === 'copilot:event' ? sender.emit('event', p.event) : sender.emit(channel, p)),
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
// The simulated PoB2 takes its version from the folder path: start from the default, whatever the environment says.
const envPob = process.env.LODESTAR_POB_PATH;
delete process.env.LODESTAR_POB_PATH;
let stop = registerCopilot({ ...deps, mock: true });
if (envPob !== undefined) process.env.LODESTAR_POB_PATH = envPob;
try {
  await assert.rejects(from({ mainFrame: {} })('status'));
  await assert.rejects(handlers.get('copilot:status')({ sender, senderFrame: {} }));
  await assert.rejects(from(overlay)('save', {}));
  const { config } = await invoke('status');
  assert.equal(config.enabled, false);
  assert.equal(config.wiki, true);
  await assert.rejects(invoke('save', { ...config, wiki: 'false' }));
  assert.equal((await invoke('save', { ...config, wiki: false })).config.wiki, false);
  await stop();
  stop = registerCopilot({ ...deps, mock: true });
  assert.equal((await invoke('status')).config.wiki, false);
  assert.equal((await invoke('save', config)).config.wiki, true);
  console.log('OK IPC wiki (mock): default, validation, save, reopen and re-enable');
  {
    let st = await invoke('status');
    assert.equal(st.config.poe2db, false);
    assert.deepEqual([st.poe2db.enabled, st.poe2db.key, st.poe2db.reason], [false, false, 'OFF']);
    await assert.rejects(invoke('save', { ...config, poe2db: 'true' }));
    await assert.rejects(from(overlay)('poe2db-key', 'fc-mock'), 'the key is set from the main window only');
    await assert.rejects(from(overlay)('poe2db-test'));
    for (const bad of ['', '   ', 'fc mock', 7, undefined, 'x'.repeat(513)]) await assert.rejects(invoke('poe2db-key', bad), String(bad).slice(0, 20));
    assert.deepEqual(await invoke('poe2db-test'), { ok: false, code: 'NO_KEY' });
    st = await invoke('save', { ...config, poe2db: true });
    assert.deepEqual([st.config.poe2db, st.poe2db.enabled, st.poe2db.reason], [true, false, 'NO_KEY']);
    st = await invoke('poe2db-key', 'fc-mock-key-000000');
    assert.deepEqual([st.poe2db.enabled, st.poe2db.key, st.poe2db.reason], [true, true, null]);
    assert.ok(!JSON.stringify(st).includes('fc-mock-key'));
    assert.ok(!fs.readFileSync(path.join(dataDir, 'mock-settings.json'), 'utf8').includes('fc-mock-key'), 'encrypted in the file');
    assert.equal((await invoke('poe2db-test')).ok, true);
    const { poe2db: _omit, ...noField } = config; // eslint-disable-line no-unused-vars
    assert.equal((await invoke('save', noField)).config.poe2db, true, 'a screen that does not know the field keeps the saved value');
    await stop();
    stop = registerCopilot({ ...deps, mock: true });
    st = await invoke('status');
    assert.deepEqual([st.config.poe2db, st.poe2db.enabled, st.poe2db.key], [true, true, true], 'kept after reopening');
    st = await invoke('poe2db-key', null);
    assert.deepEqual([st.poe2db.enabled, st.poe2db.key, st.poe2db.reason], [false, false, 'NO_KEY']);
    assert.equal((await invoke('save', config)).config.poe2db, false);
    console.log('OK IPC poe2db (mock): default off, validation, key saved encrypted, test, reopen, removal');
  }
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
  assert.deepEqual((await invoke('list')).map((c) => [c.id, c.mode]), [['one', 'chat']]);
  assert.equal((await invoke('get', 'one')).length, 2);
  await invoke('delete', 'one');
  assert.equal((await invoke('list')).length, 0);
  sender.once('event', () => void invoke('cancel', 'two'));
  await invoke('send', 'two', 'save', {});
  assert.equal((await call('list_revisions')).data.rows.length, 3);
  console.log('OK IPC: tools, overlay, stream, approve, reject, cancel, history');

  // Player notes over IPC (mock backend: the real notes service over <dataDir>/mock-notes).
  const noteChanges = [];
  sender.on('copilot:notes-changed', (c) => noteChanges.push(c));
  await assert.rejects(from(overlay)('notes'), 'the item window has no notes');
  await assert.rejects(from(overlay)('note-add', { scope: 'player', text: 'x' }));
  await assert.rejects(invoke('note-add', { scope: 'other', text: 'x' }));
  await assert.rejects(invoke('note-add', { scope: 'player', text: 5 }));
  await assert.rejects(invoke('note-add', { scope: 'player', build: 'x', text: 'x' }), 'a build only with scope build');
  await assert.rejects(invoke('note-add', { scope: 'build', build: '../x', text: 'x' }));
  await assert.rejects(invoke('note-update', { scope: 'player', id: '../x', text: 'x' }));
  await assert.rejects(invoke('notes', 'player'));
  const view = await invoke('notes');
  assert.equal(view.ok, true);
  assert.deepEqual(view.limits, { note_chars: 280, scope_notes: 20, scope_chars: 2000 });
  assert.deepEqual(view.player, { notes: [], chars: 0, unreadable: false });
  assert.ok(view.build && view.active_build_id === view.build.id, 'the mock has an active build after import_build');
  const added = await invoke('note-add', { scope: 'player', text: 'Jogo SSF' });
  assert.deepEqual([added.ok, added.note.origin, added.note.scope, added.duplicate], [true, 'player', 'player', false]);
  const onBuild = await invoke('note-add', { scope: 'build', text: 'Objetivo: Spark para mapas' });
  assert.equal(onBuild.note.build_id, view.build.id);
  const tooLong = await invoke('note-add', { scope: 'player', text: 'x'.repeat(281) });
  assert.deepEqual([tooLong.ok, tooLong.code, tooLong.details], [false, 'NOTE_TOO_LONG', { limit: 280, length: 281 }]);
  const edited = await invoke('note-update', { scope: 'player', id: added.note.id, text: 'Jogo trade' });
  assert.deepEqual([edited.note.text, edited.previous.text, edited.unchanged], ['Jogo trade', 'Jogo SSF', false]);
  assert.equal((await invoke('note-update', { scope: 'player', id: 'n_missing0000', text: 'x' })).code, 'NOT_FOUND');
  const removed = await invoke('note-remove', { scope: 'player', id: added.note.id });
  assert.equal(removed.removed.text, 'Jogo trade');
  assert.deepEqual((await invoke('note-restore', { scope: 'player', note: removed.removed })).note, removed.removed);
  assert.equal((await invoke('notes-clear-orphan', { build: view.build.id })).code, 'CONFLICT');
  assert.deepEqual(noteChanges.map((c) => c.action + ':' + c.by), ['add:player', 'add:player', 'update:player', 'remove:player', 'restore:player']);
  // The model writes a note during a conversation: the tool events go to the chat and the change to the screen.
  const turn = [];
  const seen = (e) => turn.push(e);
  sender.on('event', seen);
  await invoke('send', 'three', 'lembre que prefiro builds de arco', {});
  sender.off('event', seen);
  assert.deepEqual(turn.map((e) => e.type), ['tool_call', 'tool_result', 'text_delta', 'done']);
  assert.equal(turn[0].name, 'add_note');
  assert.equal(turn[1].data.note.origin, 'copilot');
  const byModel = noteChanges.at(-1);
  assert.deepEqual([byModel.action, byModel.by, byModel.conversation_id, byModel.note.text], ['add', 'copilot', 'three', 'prefiro builds de arco']);
  const final = await invoke('notes');
  assert.deepEqual(final.player.notes.map((n) => [n.text, n.origin]), [['Jogo trade', 'player'], ['prefiro builds de arco', 'copilot']]);
  const uiNotes = {
    remove: (req) => invoke('note-remove', req),
    restore: (req) => invoke('note-restore', req),
  };
  assert.deepEqual((await inverse(uiNotes, byModel)).removed, byModel.note);
  const editEvent = noteChanges.find(c => c.action === 'update');
  assert.deepEqual((await inverse(uiNotes, editEvent)).note, added.note);
  await invoke('note-remove', { scope: 'build', id: onBuild.note.id });
  const deletion = noteChanges.at(-1);
  await invoke('call', 'import_build', { input: 'other' });
  assert.deepEqual((await inverse(uiNotes, deletion)).note, onBuild.note);
  assert.deepEqual((await invoke('notes')).build.notes, [], 'undo targets original build');
  assert.deepEqual((await invoke('notes', { build: view.build.id })).build.notes, [onBuild.note]);
  assert.ok(fs.existsSync(path.join(dataDir, 'mock-notes', 'player.json')));
  console.log('OK IPC notes (mock): sender, arguments, list, add, edit, remove, restore, limits, change event from the model');
  // PoB2 version (mock): the default is a checked version; a folder path with another number is another version.
  let st = await invoke('status');
  assert.deepEqual(
    [st.pob.version, st.pob.tested, st.pob.tested_latest, st.pob.build_planner_export, st.pobChange],
    ['0.26.0', 'yes', '0.26.0', true, null],
    JSON.stringify(st.pob),
  );
  assert.ok(Array.isArray(st.tools) && ['get_engine_status', 'list_skills', 'validate_build', 'export_build_planner'].every((t) => st.tools.includes(t)));
  assert.ok((await call('list_skills')).data.groups[0].gems.every((g) => !('unrecognized' in g)), 'the field exists only on a gem PoB2 does not know');
  assert.deepEqual((await call('export_build_planner')).data.unrecognized_gems, []);
  st = await invoke('save', { ...st.config, pobPath: 'C:\\Jogos\\PoB2-0.27.0' });
  assert.deepEqual([st.pob.version, st.pob.tested, st.pob.tested_latest], ['0.27.0', 'newer', '0.26.0']);
  assert.deepEqual([st.pobChange.from, st.pobChange.to], ['0.26.0', '0.27.0']);
  assert.ok(!Number.isNaN(Date.parse(st.pobChange.at)));
  await call('import_build', { input: 'demo' }); // the mock restarts when the folder changes
  const skills = (await call('list_skills')).data;
  assert.deepEqual(skills.groups[0].gems.filter((g) => g.unrecognized).map((g) => [g.gem_index, g.name]), [[2, 'Lightning Penetration']]);
  assert.match(skills.warnings[0], /^UNRECOGNIZED_GEMS: PoB2 0\.27\.0 /);
  assert.equal((await call('validate_build')).data.issues[0].code, 'UNRECOGNIZED_GEM');
  const exported = (await call('export_build_planner')).data;
  assert.deepEqual(exported.unrecognized_gems.map((g) => [g.group, g.gem_index, g.name]), [[1, 2, 'Lightning Penetration']]);
  assert.ok(exported.warnings.some((w) => w.startsWith('UNRECOGNIZED_GEMS_NOT_EXPORTED:')));
  const validation = (await call('validate_build')).data;
  const gem = validation.issues[0];
  const diagnosis = { problems: [{ code: gem.code, evidence: gem.data, severity: 'high' }], warnings: skills.warnings };
  for (const [lang, ignored, omitted] of [
    [pt, /não conta nos números/, /fora do arquivo/],
    [en, /does not count/, /left out of the file/],
  ]) {
    const summary = overview(skills, skills, skills, validation, lang, st.pob.version);
    assert.equal(summary.warnings.length, 1);
    assert.match(summary.warnings[0], ignored);
    assert.match(summary.warnings[0], /0\.27\.0.*Lightning Penetration/);
    const mockBuild = await tool({ call }, 'get_build_summary', {}, true, lang, st.pob.version);
    assert.deepEqual(mockBuild.gemGroups[0].map((g) => g.unknown), [false, true, false]);
    assert.ok(mockBuild.warnings.includes(summary.warnings[0]));
    const diag = await tool({ call: async () => ({ ok: true, data: diagnosis }) }, 'diagnose_build', {}, false, lang, st.pob.version);
    assert.deepEqual(diag.warnings, []);
    assert.match(diag.lines[0], ignored);
    const planner = await tool({ call }, 'export_build_planner', {}, true, lang, st.pob.version);
    assert.equal(planner.warnings.length, 1);
    assert.match(planner.warnings[0], omitted);
  }
  const engineTool = (await call('get_engine_status')).data;
  assert.deepEqual([engineTool.pob.tested, engineTool.pob_change.from], ['newer', '0.26.0']);
  await assert.rejects(from(overlay)('dismiss-pob-change'), 'the notice is closed from the main window only');
  assert.equal((await invoke('status')).pobChange.from, '0.26.0', 'it stays until dismissed');
  st = await invoke('dismiss-pob-change');
  assert.deepEqual([st.pobChange, st.pob.tested], [null, 'newer'], 'closing the notice keeps the version warning');
  assert.equal((await invoke('status')).pobChange, null);
  st = await invoke('save', { ...st.config, pobPath: 'C:\\Jogos\\PoB2-0.23.0' });
  assert.deepEqual([st.pob.tested, st.pob.build_planner_export, st.pob.build_planner_export_since, st.pobChange.from], ['older', false, '0.24.0', '0.27.0']);
  await call('import_build', { input: 'demo' });
  assert.equal((await call('export_build_planner')).code, 'EXPORTER_UNAVAILABLE');
  console.log('OK IPC PoB2 version (mock): status, newer, older, version change and dismiss, unrecognized gem');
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
  assert.equal(config.wiki, true);
  assert.equal((await invoke('save', { ...config, wiki: false })).config.wiki, false);
  assert.equal(host.config.get().wiki, false);
  assert.equal((await invoke('status')).config.wiki, false);
  const next = await invoke('save', {
    ...config,
    provider: 'claude-code',
    model: 'haiku',
    enabled: true,
  });
  assert.equal(host.config.get().wiki, true);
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
  // PoB2 version on the real host: the folder's version against the checked ones, the change notice and its dismissal.
  const pobFolder = (name, version) => {
    const dir = path.join(userDataDir, name);
    for (const rel of ['Launch.lua', 'Modules/Main.lua', 'Modules/Build.lua', 'Data/ModItem.lua', 'lua51.dll', 'lua/xml.lua']) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), '');
    }
    fs.writeFileSync(
      path.join(dir, 'manifest.xml'),
      `<PoBVersion>\n<Version number="${version}"/>\n<Source part="default" url="https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/{branch}/"/>\n</PoBVersion>\n`,
    );
    return dir;
  };
  const before = await invoke('status');
  assert.ok('pob' in before && 'pobChange' in before);
  let pobState = await invoke('save', { ...before.config, pobPath: pobFolder('pob-new', '0.99.0') });
  assert.deepEqual(
    [pobState.pob.path, pobState.pob.version, pobState.pob.tested, pobState.pob.tested_latest, pobState.pob.build_planner_export],
    [path.join(userDataDir, 'pob-new'), '0.99.0', 'newer', '0.26.0', true],
    JSON.stringify(pobState.pob),
  );
  assert.deepEqual(Object.keys(pobState.pob).sort(), ['build_planner_export', 'build_planner_export_since', 'path', 'tested', 'tested_latest', 'version']);
  await invoke('dismiss-pob-change'); // whatever version this machine had before
  pobState = await invoke('save', { ...pobState.config, pobPath: pobFolder('pob-checked', '0.26.0') });
  assert.deepEqual([pobState.pob.tested, pobState.pobChange.from, pobState.pobChange.to], ['yes', '0.99.0', '0.26.0']);
  await assert.rejects(from(overlay)('dismiss-pob-change'));
  assert.equal((await from(overlay)('status')).pobChange.from, '0.99.0', 'the item window reads the status too');
  pobState = await invoke('dismiss-pob-change');
  assert.deepEqual([pobState.pobChange, pobState.pob.version], [null, '0.26.0']);
  assert.equal((await invoke('call', 'get_engine_status', {})).data.pob.tested, 'yes');
  await invoke('save', { ...pobState.config, pobPath: evilDir }); // back to the state the checks below start from
  console.log('OK IPC PoB2 version (host): status, newer, version change, dismiss');
  // Player notes on the real host: same channels, files in <userData>/copilot/notes, no provider involved.
  const realChanges = [];
  sender.on('copilot:notes-changed', (c) => realChanges.push(c));
  assert.ok(['list_notes', 'add_note', 'update_note', 'remove_note'].every((t) => tools.includes(t)));
  const empty = await invoke('notes');
  assert.deepEqual([empty.ok, empty.player.notes, empty.build, empty.orphans], [true, [], null, []]);
  const n1 = await invoke('note-add', { scope: 'player', text: 'Liga: a da temporada, trade' });
  assert.equal(n1.note.origin, 'player');
  assert.equal((await invoke('note-add', { scope: 'build', text: 'sem build' })).code, 'NO_BUILD_LOADED');
  assert.ok(fs.readFileSync(path.join(userDataDir, 'copilot', 'notes', 'player.json'), 'utf8').includes('Liga: a da temporada, trade'));
  // A tool call from the screen is the model's hand (origin copilot); the screen should use the note channels.
  const viaTool = await invoke('call', 'add_note', { scope: 'player', text: 'Não gosta de totem' });
  assert.equal(viaTool.data.note.origin, 'copilot');
  assert.deepEqual(realChanges.map((c) => c.by), ['player', 'copilot']);
  assert.equal((await invoke('notes')).player.notes.length, 2);
  console.log('OK real host: settings, providers, tools, secret storage, overlay restrictions, executable paths, notes');
} finally {
  await shutdown();
  fs.rmSync(userDataDir, { recursive: true, force: true });
}

const { createScriptedProvider } = await import('../main/src/copilot/agent/index.cjs');
const { chatHistory, lastChat, rememberChat } = await import('../renderer/src/web/copilot/chat-history.ts');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-chat-'));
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
  // A janela de item já usou ids sem prefixo: o que as separa do chat é o modo. E um chat com o texto da pergunta
  // da janela continua sendo chat.
  await from(overlay)('send', 'legacy0', PT_BR['cp.overlayPrompt'], { mode: 'overlay', item: 'ring' });
  await from(overlay)('send', 'legacy1', EN['cp.overlayPrompt'], { mode: 'overlay', item: 'ring' });
  await invoke('send', 'same_title', PT_BR['cp.overlayPrompt'], { mode: 'chat' });
  await from(overlay)('send', 'overlay_new', 'Item', { mode: 'overlay', item: 'ring' });
  rememberChat('chat_first');
  rememberChat('');
  await closeChat();
  closeChat = startChat();
  const all = await invoke('list');
  assert.equal(all.length, 6);
  assert.deepEqual(
    Object.fromEntries(all.map((c) => [c.id, c.mode])),
    { chat_first: 'chat', chat_second: 'chat', same_title: 'chat', legacy0: 'overlay', legacy1: 'overlay', overlay_new: 'overlay' },
  );
  const rows = chatHistory(all);
  assert.deepEqual(rows.map((c) => c.id).sort(), ['chat_first', 'chat_second', 'same_title']);
  assert.deepEqual(chatHistory([{ id: 'overlay_x' }, { id: 'antiga' }]).map((c) => c.id), ['antiga']);
  assert.equal(lastChat(rows), 'chat_first');
  const turns = await invoke('get', lastChat(rows));
  assert.equal(turns[0].text, 'Primeira');
  assert.equal(turns[0].events.at(-1).message, 'Resposta');
  await invoke('delete', 'chat_first');
  await invoke('delete', 'same_title');
  assert.equal(lastChat(chatHistory(await invoke('list'))), 'chat_second');
  console.log('OK chat: real store restart, selected history, empty new chat, item exclusion, deletion');
} finally {
  delete globalThis.localStorage;
  await closeChat();
  fs.rmSync(profile, { recursive: true, force: true });
}

// PoE2DB through Firecrawl with the real host: a fake network, a made-up key and invented page text.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-poe2db-ui-'));
  const KEY = 'fc-uitestkey0123456789abcdef';
  const calls = [];
  const fcHost = createCopilotHost({
    userDataDir: dir,
    env: {},
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (t) => Buffer.from('ENC:' + Buffer.from(t, 'utf8').toString('hex')),
      decryptString: (b) => Buffer.from(Buffer.from(b).toString('utf8').slice(4), 'hex').toString('utf8'),
    },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), auth: init.headers.Authorization });
      const body = String(url).endsWith('/v2/team/credit-usage')
        ? { success: true, data: { remainingCredits: 42, planCredits: 500, billingPeriodEnd: '2027-01-01T00:00:00Z' } }
        : { success: true, data: { markdown: 'Invented text of a test page.', metadata: { statusCode: 200, url: JSON.parse(init.body).url, creditsUsed: 1 } } };
      return new Response(JSON.stringify(body), { status: 200 });
    },
  });
  const close = registerCopilot({ ...deps, host: fcHost, mock: false });
  try {
    let st = await invoke('status');
    assert.equal(st.config.poe2db, false);
    assert.deepEqual([st.poe2db.enabled, st.poe2db.key, st.poe2db.reason], [false, false, 'OFF']);
    assert.ok(!st.tools.includes('get_poe2db_page') && !st.tools.includes('search_poe2db'));
    assert.deepEqual(Object.keys(st.poe2db).sort(), ['blocked_until', 'enabled', 'key', 'last_error', 'reason', 'usage']);
    await assert.rejects(from(overlay)('poe2db-key', KEY));
    await assert.rejects(from(overlay)('poe2db-test', KEY));
    await assert.rejects(invoke('poe2db-key', 'fc with space'));
    assert.deepEqual(await invoke('poe2db-test'), { ok: false, code: 'NO_KEY', error: 'No Firecrawl key is saved.' });
    assert.deepEqual(await invoke('poe2db-test', KEY), { ok: true, remaining_credits: 42, plan_credits: 500, period_end: '2027-01-01T00:00:00Z' });
    assert.equal(calls.at(-1).auth, 'Bearer ' + KEY);
    st = await invoke('poe2db-key', KEY);
    assert.deepEqual([st.poe2db.enabled, st.poe2db.key, st.poe2db.reason], [false, true, 'OFF'], 'a key alone does not turn it on');
    st = await invoke('save', { ...st.config, poe2db: true });
    assert.deepEqual([st.config.poe2db, st.poe2db.enabled, st.poe2db.reason], [true, true, null]);
    assert.ok(st.tools.includes('get_poe2db_page') && st.tools.includes('search_poe2db'));
    assert.equal(fcHost.config.get().poe2db, true);
    const read = await invoke('call', 'get_poe2db_page', { name: 'Test Page' });
    assert.deepEqual([read.ok, read.data.credits_used, read.data.url], [true, 1, 'https://poe2db.tw/us/Test_Page']);
    st = await invoke('status');
    assert.equal(st.poe2db.usage.session_credits, 1);
    const { poe2db: _omit, ...noField } = st.config; // eslint-disable-line no-unused-vars
    assert.equal((await invoke('save', noField)).config.poe2db, true, 'a screen that does not send the field keeps it');
    assert.ok(!JSON.stringify([st, read]).includes(KEY), 'the key never comes back to the screen');
    for (const f of fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())) {
      assert.ok(!fs.readFileSync(path.join(f.parentPath, f.name), 'utf8').includes(KEY), 'key in ' + f.name);
    }
    st = await invoke('poe2db-key', null);
    assert.deepEqual([st.poe2db.enabled, st.poe2db.key, st.poe2db.reason], [false, false, 'NO_KEY']);
    assert.ok(!st.tools.includes('get_poe2db_page'));
    assert.equal((await invoke('call', 'get_poe2db_page', { name: 'Test Page' })).code, 'UNAVAILABLE');
    console.log('OK IPC poe2db (host): off by default, key test and save, switch, tools offered, read with cost, key never returned, removal');
  } finally {
    await close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
