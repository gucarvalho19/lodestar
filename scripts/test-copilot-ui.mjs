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
  errorText,
  counted,
  when,
} from '../renderer/src/web/copilot/adapter.ts';
import { registerCopilot, rememberItem, history } from '../main/src/copilot/copilot-ipc.cjs';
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
// The short result is written here from the fields the backend sends (`code`, `info`); its pt-BR `summary` is not read.
const page = {
  kind: 'fields',
  keys: ['title', 'url', 'lang', 'found_at', 'text', 'total_chars'],
  source: 'PoE2DB (poe2db.tw), read through Firecrawl',
  source_id: 'poe2db',
  page_copy_at: '2026-12-10T12:00:00.000Z',
  read_by_app_at: '2026-12-10T14:05:00.000Z',
  url: 'https://poe2db.tw/us/Test_Page',
  credits_used: 1,
};
const pagePt = resultSummary(pt, { ok: true, name: 'get_poe2db_page', summary: 'em português, ignorado', info: page });
const pageEn = resultSummary(en, { ok: true, name: 'get_poe2db_page', summary: 'em português, ignorado', info: page });
assert.match(pagePt, /^title, url, lang, found_at, text, total_chars · fonte: PoE2DB \(poe2db\.tw\), lido pelo Firecrawl · cópia da página de 10\/12\/2026,? \d\d:00 · lida pelo app em 10\/12\/2026,? \d\d:05$/);
assert.match(pageEn, /^title, url, lang, found_at, text, total_chars · source: PoE2DB \(poe2db\.tw\), read through Firecrawl · page copy from 12\/10\/26, \d\d?:00 [AP]M · read by the app on 12\/10\/26, \d\d?:05 [AP]M$/);
assert.ok(!pagePt.includes('read through') && !pagePt.includes('…'), 'the source in the interface language, not cut');
assert.ok(!/ · de \d|as of/.test(pagePt + pageEn), 'the date of the copy is not shown as a bare "de <date>"');
// A source without a fixed id is a proper name: shown whole, as the backend gave it.
assert.equal(resultSummary(pt, { ok: true, info: { kind: 'fields', keys: ['stats'], source: 'PoB2 headless 0.25.0 (Path of Building Community)', as_of: '2026-12-10' } }), 'stats · fonte: PoB2 headless 0.25.0 (Path of Building Community) · de 10/12/2026');
assert.equal(resultSummary(en, { ok: true, info: { kind: 'fields', keys: ['a'], source_id: 'unknown-id', source: 'Some Source' } }), 'a · source: Some Source');
assert.deepEqual([1, 3, 0].map((count) => resultSummary(pt, { ok: true, info: { kind: 'list', count } })), ['1 item', '3 itens', '0 itens']);
assert.deepEqual([1, 3].map((count) => resultSummary(en, { ok: true, info: { kind: 'list', count } })), ['1 item', '3 items']);
assert.equal(resultSummary(en, { ok: true, info: { kind: 'text', text: 'DPS 1 · EHP 2 · MOCK' } }), 'DPS 1 · EHP 2 · MOCK');
assert.equal(resultSummary(en, { ok: true, info: { kind: 'empty' } }), 'ok');
// A summary that came as an id and values (the notes tools): written in the interface language, not the pt-BR text.
const noteInfo = { kind: 'text', text: 'nota salva (jogador): "Prefere respostas curtas."', text_id: 'note_saved', values: { scope: 'player', text: 'Prefere respostas curtas.' } };
assert.equal(resultSummary(en, { ok: true, name: 'add_note', info: noteInfo }), 'Note saved (about you): "Prefere respostas curtas."');
assert.equal(resultSummary(pt, { ok: true, name: 'add_note', info: noteInfo }), 'Nota salva (sobre você): "Prefere respostas curtas."');
assert.equal(resultSummary(en, { ok: true, info: { kind: 'text', text: 'x', text_id: 'note_unchanged', values: { scope: 'build', build: 'Stormweaver' } } }), 'Note unchanged (build Stormweaver)');
for (const id of ['note_saved', 'note_duplicate', 'note_updated', 'note_unchanged', 'note_removed']) {
  const [a, b] = [pt, en].map((lang) => resultSummary(lang, { ok: true, info: { kind: 'text', text: 'reserva', text_id: id, values: { scope: 'player', text: 't' } } }));
  assert.ok(a !== 'reserva' && b !== 'reserva' && a !== b && !/[{}]/.test(a + b), id);
}
assert.equal(resultSummary(en, { ok: true, info: { kind: 'text', text: 'reserva em pt-BR', text_id: 'not_known_here', values: {} } }), 'reserva em pt-BR', 'an id this screen does not know: the backend text');
// The craft tools name their source by id.
const craftInfo = { kind: 'fields', keys: ['chance_pct'], source: 'Lodestar craft data (poe2db.tw) and Craft simulator rules', source_id: 'lodestar_craft', as_of: '2026-12-10' };
assert.equal(resultSummary(pt, { ok: true, info: craftInfo }), 'chance_pct · fonte: dados de craft do Lodestar (poe2db.tw) e regras do simulador de Craft · de 10/12/2026');
assert.match(resultSummary(en, { ok: true, info: craftInfo }), /^chance_pct · source: Lodestar craft data \(poe2db\.tw\) and Craft simulator rules · /);
for (const id of ['lodestar_craft', 'lodestar_craft_materials', 'lodestar_craft_rules']) assert.ok(PT_BR['cp.src.' + id] && EN['cp.src.' + id] && PT_BR['cp.src.' + id] !== EN['cp.src.' + id], id);
// Refusals and failures: the code decides the sentence, in both languages; the backend's pt-BR text is not parsed.
for (const [lang, dict] of [[pt, PT_BR], [en, EN]]) {
  assert.equal(resultSummary(lang, { ok: false, code: 'DENIED_BY_USER', summary: 'qualquer texto', info: { detail: '' } }), dict['cp.denied']);
  assert.equal(resultSummary(lang, { ok: false, code: 'UNKNOWN_TOOL', summary: 'qualquer texto', info: { detail: 'foo' } }), dict['cp.unknownTool'].replace('{name}', 'foo'));
  assert.equal(resultSummary(lang, { ok: false, code: 'INVALID_ARGS', summary: 'qualquer texto', info: { detail: '/name: required' } }), dict['cp.invalidArgs'].replace('{detail}', '/name: required'));
  assert.equal(resultSummary(lang, { ok: false, code: 'TIMEOUT', summary: 'TIMEOUT: The tool did not answer within 30 s.', info: { detail: 'The tool did not answer within 30 s.' } }), dict['cp.toolErr.TIMEOUT']);
}
assert.notEqual(PT_BR['cp.toolErr.TIMEOUT'], EN['cp.toolErr.TIMEOUT']);
assert.equal(resultSummary(en, { ok: false, code: 'NOT_FOUND', summary: 'x', info: { detail: 'PoE2DB has no page named "X".' } }), 'NOT_FOUND: PoE2DB has no page named "X".', 'a tool\'s own failure: its code and its message');
// One thing or several, in both languages (the credit of a page read, the pages of the month).
assert.deepEqual([1, 2, 0].map((n) => counted(pt, 'cp.creditUsed', n)), ['1 crédito do Firecrawl', '2 créditos do Firecrawl', '0 créditos do Firecrawl']);
assert.deepEqual([1, 2].map((n) => counted(en, 'cp.creditUsed', n)), ['1 Firecrawl credit', '2 Firecrawl credits']);
assert.deepEqual([1, 2, 0, 1500].map((n) => counted(pt, 'cp.fc.pages', n)), ['1 página nova', '2 páginas novas', '0 páginas novas', '1.500 páginas novas']);
assert.deepEqual([1, 2, 0, 1500].map((n) => counted(en, 'cp.fc.pages', n)), ['1 new page', '2 new pages', '0 new pages', '1,500 new pages']);
const usage = (lang, pages) => lang.t('cp.fc.usage', { month: 'M', credits: pages, pages: counted(lang, 'cp.fc.pages', pages), session: pages });
assert.equal(usage(pt, 1), 'Créditos gastos por este app em M: 1 (1 página nova). Desde que o app abriu: 1.');
assert.equal(usage(en, 1), 'Credits spent by this app in M: 1 (1 new page). Since the app opened: 1.');
assert.equal(usage(pt, 3), 'Créditos gastos por este app em M: 3 (3 páginas novas). Desde que o app abriu: 3.');
for (const dict of [PT_BR, EN]) for (const [k, v] of Object.entries(dict)) if (k.startsWith('cp.fc.') || k.startsWith('cp.creditUsed') || k.startsWith('cp.sum')) assert.ok(!/\(s\)/.test(v), 'no "(s)" plural: ' + k);
// Agent errors: the screen's sentence for the code (a finer reason first), then the provider's own words.
assert.equal(errorText(en, { code: 'PROVIDER_NOT_READY', message: 'Provedor não está pronto.', details: {} }), EN['cp.err.PROVIDER_NOT_READY']);
// A model the provider refused: what to do in the app, then the provider's words once.
assert.equal(
  errorText(en, { code: 'PROVIDER_ERROR', message: 'pt-BR', details: { reason: 'MODEL_UNAVAILABLE', detail: "There's an issue with the selected model (x)." } }),
  "The AI provider did not accept the selected model. Change the model in the Copilot settings. Details: There's an issue with the selected model (x).",
);
assert.match(errorText(pt, { code: 'PROVIDER_ERROR', message: 'x', details: { reason: 'MODEL_UNAVAILABLE' } }), /^O provedor de IA não aceitou o modelo escolhido\. Troque o modelo nas configurações do Copiloto\.$/);
assert.equal(errorText(en, { code: 'PROVIDER_NOT_READY', message: 'Falta a chave da API.', details: { reason: 'NO_API_KEY' } }), EN['cp.err.NO_API_KEY']);
assert.equal(errorText(pt, { code: 'BAD_INPUT', message: 'x', details: { reason: 'TOO_LONG', limit: 20000 } }), 'A mensagem passa de 20000 caracteres.');
assert.equal(errorText(en, { code: 'BAD_INPUT', message: 'x', details: { reason: 'TOO_LONG', limit: 20000 } }), 'The message is longer than 20000 characters.');
assert.equal(errorText(en, { code: 'INTERNAL', message: 'Erro interno: boom', details: { detail: 'boom' } }), 'Copilot internal error. Details: boom');
assert.equal(errorText(pt, { code: 'AUTH_FAILED', message: 'A Anthropic recusou a chave: 401', details: { detail: '401' } }), 'O provedor de IA recusou a chave ou o login. Detalhe: 401');
assert.equal(errorText(en, { code: 'COPILOT_DISABLED', message: 'x', details: { reason: 'NO_PROVIDER' } }), EN['cp.err.COPILOT_DISABLED.NO_PROVIDER']);
assert.equal(errorText(en, { code: 'SOMETHING_NEW', message: 'Texto do backend.', details: {} }), 'Texto do backend.', 'a code without a sentence here: the backend\'s text');
assert.equal(errorText(en, { code: 'INTERNAL', message: 'Erro interno: boom' }), 'Erro interno: boom', 'saved before the fields existed: the saved text, with its detail');
for (const code of ['BAD_ID', 'BAD_INPUT', 'BUSY', 'INTERNAL', 'COPILOT_DISABLED', 'PROVIDER_NOT_READY', 'NO_PROVIDER_READY', 'UNKNOWN_PROVIDER', 'AUTH_FAILED', 'RATE_LIMITED', 'BAD_REQUEST', 'NETWORK', 'PROVIDER_ERROR', 'MAX_TOKENS', 'TIMEOUT', 'CANCELLED', 'CLI_NOT_FOUND', 'CLI_UNSUPPORTED', 'CLI_FAILED', 'ISOLATION_FAILED', 'NO_API_KEY', 'NO_BASE_URL', 'NO_MODEL', 'BAD_MODEL'])
  for (const dict of [PT_BR, EN]) assert.ok(dict['cp.err.' + code], 'a sentence for ' + code);
assert.equal(answer({ text: 'q', at: '', events: [{ type: 'done', message: 'parcial' }, { type: 'error', code: 'RATE_LIMITED', message: 'devagar', details: {} }] }, en), 'parcial ' + EN['cp.err.RATE_LIMITED']);
assert.equal(answer({ text: 'q', at: '', events: [{ type: 'error', code: 'RATE_LIMITED', message: 'devagar', details: {} }] }), ' devagar', 'without a translator: the backend\'s text');
console.log('OK chat texts from fields: result summary, source and the two dates by language, plurals, refusals, agent errors');
// Conversations saved before `info` existed only have the pt-BR line: its fixed parts still follow the language.
assert.equal(resultSummary(en, { ok: false, summary: 'recusado pelo jogador' }), EN['cp.denied'], 'read back from disk, without the code');
assert.equal(resultSummary(en, { ok: false, summary: 'x', code: 'DENIED_BY_USER' }), EN['cp.denied']);
assert.equal(resultSummary(pt, { ok: false, summary: 'recusado pelo jogador', code: 'DENIED_BY_USER' }), PT_BR['cp.denied']);
assert.equal(resultSummary(en, { ok: false, summary: 'ferramenta desconhecida: foo' }), 'Unknown tool: foo');
assert.equal(resultSummary(en, { ok: false, summary: 'argumentos inválidos: /name: required' }), 'Invalid arguments: /name: required');
assert.equal(resultSummary(en, { ok: false, summary: 'TIMEOUT: The tool did not answer within 30 s.' }), 'TIMEOUT: The tool did not answer within 30 s.');
assert.equal(resultSummary(en, { ok: true, summary: '3 itens' }), '3 items');
assert.match(resultSummary(en, { ok: true, summary: 'results, next · fonte: PoE2 Wiki · de 2026-12-10T12:00:00.000Z' }), /^results, next · source: PoE2 Wiki · as of 12\/10\/26, /);
assert.equal(resultSummary(pt, { ok: true, summary: 'title, text · fonte: PoE2DB · de 2026-12-10' }), 'title, text · fonte: PoE2DB · de 10/12/2026');
assert.equal(resultSummary(pt, { ok: true, summary: '1 itens' }), '1 item');
assert.equal(
  resultSummary(pt, { ok: true, name: 'get_poe2db_page', summary: 'title, url · fonte: PoE2DB (poe2db.tw), read through Firecr… · de 2026-12-10' }),
  'title, url · fonte: PoE2DB (poe2db.tw), lido pelo Firecrawl · cópia da página de 10/12/2026',
  'an old PoE2DB line: the source whole and in the language, the date named as the copy of the page',
);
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
// A poe.ninja link refused by import_build (D24): the Studio asks for the PoB code in the interface language.
const ninjaRefused = { call: async () => ({ ok: false, code: 'IMPORT_FAILED', error: 'poe.ninja links are not imported', details: { kind: 'ninja', reason: 'ninja-link' } }) };
await assert.rejects(tool(ninjaRefused, 'import_build', { input: 'https://poe.ninja/poe2/pob/abc123' }), (e) => e.message === 'NINJA_LINK');
assert.equal(warningText(pt, 'NINJA_LINK'), PT_BR['cp.NINJA_LINK']);
assert.equal(warningText(en, 'NINJA_LINK'), EN['cp.NINJA_LINK']);
await assert.rejects(tool({ call: async () => ({ ok: false, code: 'IMPORT_FAILED', error: 'other', details: { reason: 'no-pob' } }) }, 'import_build', { input: 'x' }), /other/, 'other reasons keep the message');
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
  // Reversible, so the simulated backend can read the Firecrawl key back after a restart; never the plain text.
  encryptStringAsync: async (text) => Buffer.from('enc:' + Buffer.from(text, 'utf8').toString('hex')),
  decryptStringAsync: async (buffer) => ({ result: Buffer.from(Buffer.from(buffer).toString('utf8').slice(4), 'hex').toString('utf8') }),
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
    assert.deepEqual(await invoke('poe2db-test'), { ok: false, code: 'NO_KEY', error: 'No Firecrawl key is saved.' });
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
    // The simulated lookup is the real service over a network that does not exist: last_error behaves as in the app.
    assert.equal((await invoke('poe2db-test', 'fc-invalid-typed-key')).code, 'AUTH', 'a key with "invalid" is refused by the simulated Firecrawl');
    assert.equal((await invoke('status')).poe2db.last_error, null, 'a typed key that is refused is not the state of the saved one');
    st = await invoke('poe2db-key', 'fc-invalid-saved-key');
    assert.equal((await invoke('poe2db-test')).code, 'AUTH');
    st = await invoke('status');
    assert.equal(st.poe2db.last_error.code, 'AUTH', 'the saved key was refused: shown as the last failure');
    st = await invoke('poe2db-key', 'fc-mock-key-000000');
    assert.deepEqual([st.poe2db.key, st.poe2db.last_error], [true, null], 'saving another key ends the failure of the one before');
    await invoke('poe2db-key', 'fc-invalid-saved-key');
    await invoke('poe2db-test');
    st = await invoke('poe2db-key', null);
    assert.deepEqual([st.poe2db.enabled, st.poe2db.key, st.poe2db.reason, st.poe2db.last_error], [false, false, 'NO_KEY', null], 'removing the key ends it too');
    assert.equal((await invoke('save', config)).config.poe2db, false);
    console.log('OK IPC poe2db (mock): default off, validation, key saved encrypted, test, reopen, removal, last failure ends with the key');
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
  {
    // A page read in the simulated chat: the events have the real shape, the usage counts, the history keeps `info`.
    let st = await invoke('save', { ...(await invoke('status')).config, poe2db: true });
    st = await invoke('poe2db-key', 'fc-mock-key-000000');
    assert.ok(st.tools.includes('get_poe2db_page'));
    const seen = [];
    const listen = (e) => seen.push(e);
    sender.on('event', listen);
    await invoke('send', 'fc', 'consulte o poe2db', {});
    sender.off('event', listen);
    const live = seen.find((e) => e.type === 'tool_result');
    assert.deepEqual([live.name, live.ok, live.info.source_id, live.info.url, live.info.credits_used], ['get_poe2db_page', true, 'poe2db', 'https://poe2db.tw/us/The_Mock_Warden', 1]);
    assert.ok(Date.parse(live.info.read_by_app_at) - Date.parse(live.info.page_copy_at) > 3600_000, 'the copy is older than the read');
    assert.match(resultSummary(pt, live), /fonte: PoE2DB \(poe2db\.tw\), lido pelo Firecrawl · cópia da página de .+ · lida pelo app em /);
    st = await invoke('status');
    assert.deepEqual([st.poe2db.usage.session_credits, st.poe2db.usage.month_credits, st.poe2db.usage.month_pages], [1, 1, 1]);
    const saved = (await invoke('get', 'fc'))[0].events.find((e) => e.type === 'tool_result');
    assert.deepEqual(saved.info, live.info);
    await invoke('delete', 'fc');
    await invoke('poe2db-key', null);
    await invoke('save', { ...(await invoke('status')).config, poe2db: false });
    console.log('OK IPC poe2db (mock): a page read in the chat, with source, dates, credit and usage');
  }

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

// A conversation read back from disk shows what the live turn showed: the code of a refusal, the page address, the
// credit and the dates of a PoE2DB read, and the error of a turn that failed. Never the text of the page.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-history-ui-'));
  const KEY = 'fc-uitestkey0123456789abcdef';
  const PAGE_TEXT = 'Invented text of a test page. ' + 'lorem '.repeat(900);
  const provider = createScriptedProvider({
    script: [
      [{ text: 'Vou ler.', tools: [{ name: 'get_poe2db_page', args: { name: 'Test Page' }, id: 't1' }, { name: 'nope', args: {}, id: 't2' }, { name: 'get_poe2db_page', args: {}, id: 't3' }] }, { text: 'Pronto.' }],
      [{ text: 'parcial' }, { error: { code: 'AUTH_FAILED', message: 'A Anthropic recusou a chave: 401 invalid x-api-key', details: { detail: '401 invalid x-api-key' } } }],
    ],
  });
  const make = () =>
    createCopilotHost({
      userDataDir: dir,
      env: {},
      agentProviders: [provider],
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (t) => Buffer.from('ENC:' + Buffer.from(t, 'utf8').toString('hex')),
        decryptString: (b) => Buffer.from(Buffer.from(b).toString('utf8').slice(4), 'hex').toString('utf8'),
      },
      fetchImpl: async (url, init) =>
        new Response(JSON.stringify({ success: true, data: { markdown: PAGE_TEXT, metadata: { statusCode: 200, url: JSON.parse(init.body).url, cachedAt: '2026-12-10T12:00:00.000Z', creditsUsed: 1 } } }), { status: 200 }),
    });
  let h = make();
  h.config.set({ provider: 'scripted', enabled: true, poe2db: true });
  h.poe2db.setKey(KEY);
  let close = registerCopilot({ ...deps, host: h, mock: false });
  try {
    const seen = [];
    const listen = (e) => seen.push(e);
    sender.on('event', listen);
    await invoke('send', 'chat_page', 'Leia a página', { mode: 'chat' });
    await invoke('send', 'chat_page', 'De novo', { mode: 'chat' });
    sender.off('event', listen);
    const live = seen.filter((e) => e.type === 'tool_result');
    assert.deepEqual(live.map((e) => [e.name, e.ok, e.code]), [['get_poe2db_page', true, undefined], ['nope', false, 'UNKNOWN_TOOL'], ['get_poe2db_page', false, 'INVALID_ARGS']]);
    assert.deepEqual([live[0].info.url, live[0].info.credits_used, live[0].info.page_copy_at, live[0].info.source_id], ['https://poe2db.tw/us/Test_Page', 1, '2026-12-10T12:00:00.000Z', 'poe2db']);
    const liveError = seen.find((e) => e.type === 'error');
    assert.deepEqual([liveError.code, liveError.details], ['AUTH_FAILED', { detail: '401 invalid x-api-key' }]);

    // Close the app and open the conversation from the history.
    await close();
    h = make();
    close = registerCopilot({ ...deps, host: h, mock: false });
    const turns = await invoke('get', 'chat_page');
    assert.equal(turns.length, 2);
    const back = turns[0].events.filter((e) => e.type === 'tool_result');
    assert.deepEqual(back.map((e) => [e.name, e.ok, e.code, e.info]), live.map((e) => [e.name, e.ok, e.code, e.info]), 'the same code and fields as the live turn');
    assert.ok(back.every((e) => e.data === undefined), 'the full result is not kept for the screen');
    for (const lang of [pt, en]) assert.deepEqual(back.map((e) => resultSummary(lang, e)), live.map((e) => resultSummary(lang, e)), 'the same line as live');
    assert.equal(resultSummary(en, back[1]), 'Unknown tool: nope');
    assert.match(resultSummary(en, back[2]), /^Invalid arguments: .*name/);
    assert.equal(turns[0].events.at(-1).message, 'Vou ler.\n\nPronto.');
    assert.deepEqual(turns[1].events.map((e) => e.type), ['done', 'error']);
    assert.deepEqual(turns[1].events[1], liveError, 'the error of the turn comes back with its code and fields');
    assert.equal(answer(turns[1], en), 'parcial The AI provider refused the key or the login. Details: 401 invalid x-api-key');
    assert.equal(answer(turns[1], pt), 'parcial O provedor de IA recusou a chave ou o login. Detalhe: 401 invalid x-api-key');
    // The file does not grow with the page: what the screen needs is a few hundred characters per call.
    const file = path.join(dir, 'copilot', 'conversations', 'chat_page.json');
    const conv = JSON.parse(fs.readFileSync(file, 'utf8'));
    const part = conv.messages[1].parts.find((p) => p.type === 'tool_call');
    assert.ok(JSON.stringify(part.info).length < 500 && !JSON.stringify(part.info).includes('lorem'));
    assert.ok(JSON.stringify(turns).length < 4000 && !JSON.stringify(turns).includes('lorem lorem'), 'the history sent to the screen has no page text');
    assert.ok(!fs.readFileSync(file, 'utf8').includes(KEY) && !JSON.stringify(turns).includes(KEY));

    // A conversation saved before these fields existed opens the same, with what it has.
    fs.writeFileSync(
      path.join(dir, 'copilot', 'conversations', 'chat_old.json'),
      JSON.stringify({
        id: 'chat_old',
        title: 'Antiga',
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:05.000Z',
        messages: [
          { id: 'm1', role: 'user', text: 'Antiga', createdAt: '2026-12-01T10:00:00.000Z', context: { mode: 'chat' } },
          {
            id: 'm2',
            role: 'assistant',
            text: 'Li.',
            parts: [
              { type: 'tool_call', id: 'a', name: 'get_poe2db_page', args: { name: 'X' }, ok: true, summary: 'title, url · fonte: PoE2DB (poe2db.tw), read through Firecr… · de 2026-12-01T08:00:00.000Z', result: '{}', durationMs: 5 },
              { type: 'tool_call', id: 'b', name: 'save_revision', args: {}, ok: false, code: 'DENIED_BY_USER', summary: 'recusado pelo jogador', result: '{}', durationMs: 1 },
              { type: 'text', text: 'Li.' },
            ],
            status: 'complete',
          },
          { id: 'm3', role: 'user', text: 'E agora?', createdAt: '2026-12-01T10:00:06.000Z' },
          { id: 'm4', role: 'assistant', text: '', parts: [], status: 'error', error: { code: 'INTERNAL', message: 'Erro interno: boom' } },
        ],
      }),
    );
    const old = await invoke('get', 'chat_old');
    assert.equal(old.length, 2);
    const oldResults = old[0].events.filter((e) => e.type === 'tool_result');
    assert.deepEqual(oldResults.map((e) => [e.code, e.info]), [[undefined, undefined], ['DENIED_BY_USER', undefined]]);
    assert.match(resultSummary(en, oldResults[0]), /^title, url · source: PoE2DB \(poe2db\.tw\), read through Firecrawl · page copy from 12\/1\/26, /);
    assert.equal(resultSummary(en, oldResults[1]), EN['cp.denied']);
    assert.equal(old[0].events.at(-1).message, 'Li.');
    assert.deepEqual(old[1].events, [{ type: 'error', code: 'INTERNAL', message: 'Erro interno: boom' }]);
    assert.equal(answer(old[1], en), ' Erro interno: boom', 'the saved text, as before');
    assert.deepEqual(await history(null), [], 'a conversation that is gone is an empty one');
    console.log('OK history: tool results come back with code and info (source, dates, address, credit), errors with their fields, old files still open');
  } finally {
    await close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// One PoB2 folder for the Copilot and the Upgrader (docs/decisoes.md D23): the folder saved on the Copilot screen is
// also written to the app settings when the app has none and the folder is a valid PoB2; never over another one.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-pob-share-'));
  const pobFolder = (name) => {
    const folder = path.join(dir, name);
    for (const rel of ['Launch.lua', 'Modules/Main.lua', 'Modules/Build.lua', 'Data/ModItem.lua', 'lua51.dll', 'lua/xml.lua']) {
      fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
      fs.writeFileSync(path.join(folder, rel), '');
    }
    fs.writeFileSync(path.join(folder, 'manifest.xml'), '<PoBVersion>\n<Version number="0.26.0"/>\n</PoBVersion>\n');
    return folder;
  };
  const notPob = path.join(dir, 'not-pob');
  fs.mkdirSync(notPob);
  fs.writeFileSync(path.join(notPob, 'lua51.dll'), 'MZ');
  const first = pobFolder('pob-a'),
    second = pobFolder('pob-b');
  const writes = [];
  const setAppConfig = (next) => {
    writes.push(next);
    shared.config = next;
  };
  const h = createCopilotHost({
    userDataDir: path.join(dir, 'user'),
    getAppConfig: () => shared.config,
    safeStorage: { isEncryptionAvailable: () => true, encryptString: () => Buffer.from('fixture'), decryptString: () => '' },
  });
  shared.config = { price: { league: 'Standard' }, pob: { enabled: true, pobPath: '', profiles: [{ id: 'p1' }] } };
  const close = registerCopilot({ ...deps, host: h, mock: false, setAppConfig });
  try {
    const start = (await invoke('status')).config;
    // Not a PoB2 folder: the Copilot keeps what the player typed, the app settings are not written.
    let r = await invoke('save', { ...start, pobPath: notPob });
    assert.deepEqual([writes.length, 'pobShared' in r, shared.config.pob.pobPath], [0, false, '']);
    // No folder at all: nothing to share.
    r = await invoke('save', { ...start, pobPath: '' });
    assert.deepEqual([writes.length, 'pobShared' in r], [0, false]);
    // App without a folder and a valid one saved here: written once, the rest of the settings untouched.
    r = await invoke('save', { ...start, pobPath: first });
    assert.equal(r.pobShared, true);
    assert.equal(writes.length, 1);
    assert.deepEqual(shared.config, { price: { league: 'Standard' }, pob: { enabled: true, pobPath: first, profiles: [{ id: 'p1' }] } });
    assert.equal(h.config.get().pobPath, first, 'the Copilot keeps its own setting too');
    assert.equal(r.pob.path, first);
    // Saved again: the app already has it, so no write and no notice.
    r = await invoke('save', { ...r.config });
    assert.deepEqual([writes.length, 'pobShared' in r], [1, false]);
    // The app has a folder (chosen in the Upgrader): another valid folder saved here never replaces it.
    r = await invoke('save', { ...r.config, pobPath: second });
    assert.deepEqual([writes.length, 'pobShared' in r, shared.config.pob.pobPath, h.config.get().pobPath], [1, false, first, second]);
    // Settings without the pob section yet (a new profile): the section is created with the folder only.
    shared.config = { ui: { lang: 'en' } };
    r = await invoke('save', { ...r.config, pobPath: ' ' + second + ' ' });
    assert.equal(r.pobShared, true);
    assert.deepEqual(shared.config, { ui: { lang: 'en' }, pob: { pobPath: second } });
    // Settings not read yet, or no way to write them (tests, the simulated backend): nothing happens.
    shared.config = undefined;
    r = await invoke('save', { ...r.config, pobPath: first });
    assert.deepEqual([writes.length, 'pobShared' in r], [2, false]);
    for (const dict of [PT_BR, EN]) assert.ok(dict['cp.pobShared']?.includes('Upgrader'));
    assert.notEqual(PT_BR['cp.pobShared'], EN['cp.pobShared']);
    console.log('OK PoB2 folder shared with the Upgrader: app empty writes, app set untouched, invalid folder writes nothing');
  } finally {
    await close();
    delete shared.config;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
