import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import os from 'node:os';
import { createCopilotHost } from '../main/src/copilot/app-host.cjs';
import { registerCopilot, history } from '../main/src/copilot/copilot-ipc.cjs';
import { safeExternalUrl } from '../main/src/app/external-url.cjs';

// The UI's TypeScript imports its neighbours without an extension: resolve those to .ts. Only modules without
// `@/` value imports and without JSX load here (type-only imports are erased by Node).
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (e) {
      if (/^\.{1,2}\//.test(specifier) && context.parentURL?.includes('/ui/src/')) return next(specifier + '.ts', context);
      throw e;
    }
  },
});
const { PT_BR } = await import('../ui/src/i18n/legacy/pt-BR.ts');
const { EN } = await import('../ui/src/i18n/legacy/en.ts');
const agentText = await import('../ui/src/features/agent/text.ts');
const buildText = await import('../ui/src/features/build/text.ts');
const { markdown, inline } = await import('../ui/src/features/agent/markdown-parse.ts');
const { externalUrl, resultSummary, sourceName, errorText, counted, when } = await import('../ui/src/features/agent/summary.ts');
const { turnView } = await import('../ui/src/features/agent/segments.ts');
const { turnEndWaiter, isTurnEnd } = await import('../ui/src/features/agent/turn-end.ts');
const { warningText, issueText, toolErrorText, isPercentField } = await import('../ui/src/features/build/engine-text.ts');
const { shownValue } = await import('../ui/src/lib/engine-text.ts');
const { formatNumber } = await import('../ui/src/lib/format.ts');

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
console.log('OK markdown: blocks, emphasis, https-only external links (UI and main), bare addresses, inert HTML');
// The UI's dictionary: the legacy keys, then each feature's texts under its prefix (as ui/src/i18n/i18n.tsx merges them).
const prefixed = (dict, prefix) => Object.fromEntries(Object.entries(dict).map(([k, v]) => [prefix + k, v]));
const language = (dict, locale) => ({
  locale,
  t: (key, params = {}) => (dict[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => params[k]),
});
const pt = language({ ...PT_BR, ...prefixed(agentText.PT, 'agent.'), ...prefixed(buildText.PT, 'build.') }, 'pt-BR'),
  en = language({ ...EN, ...prefixed(agentText.EN, 'agent.'), ...prefixed(buildText.EN, 'build.') }, 'en-US');
const summary = (lang, e) => resultSummary(lang.t, lang.locale, e);
// A turn as the chat panel draws it: its text and the sentence of its error.
const shown = (lang, turn) =>
  turnView(turn).segments.map((s) => (s.kind === 'text' ? s.text : s.kind === 'error' ? errorText(lang.t, s.error) : s.kind));
// The chat names every tool the model may call, in both languages, and the fixed parts of a tool's short result.
for (const name of ['search_wiki', 'get_wiki_page', 'search_poe2db', 'get_poe2db_page'])
  for (const dict of [PT_BR, EN]) assert.ok(dict['cp.' + name] && !dict['cp.' + name].includes('_'), name);
assert.notEqual(PT_BR['cp.get_poe2db_page'], EN['cp.get_poe2db_page']);
// The short result is written here from the fields the backend sends (`code`, `info`); its pt-BR `summary` is not read.
// The source and the dates are drawn next to it, from the same fields.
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
for (const lang of [pt, en])
  assert.equal(summary(lang, { ok: true, name: 'get_poe2db_page', summary: 'em português, ignorado', info: page }), 'title, url, lang, found_at, text, total_chars');
assert.equal(sourceName(pt.t, page), 'PoE2DB (poe2db.tw), lido pelo Firecrawl', 'the source in the interface language, not cut');
assert.equal(sourceName(en.t, page), 'PoE2DB (poe2db.tw), read through Firecrawl');
const pageDates = (lang) => [lang.t('cp.sumPageCopy', { date: when(page.page_copy_at, lang.locale) }), lang.t('cp.sumAppRead', { date: when(page.read_by_app_at, lang.locale) })].join(' · ');
assert.match(pageDates(pt), /^cópia da página de 10\/12\/2026,? \d\d:00 · lida pelo app em 10\/12\/2026,? \d\d:05$/);
assert.match(pageDates(en), /^page copy from 12\/10\/26, \d\d?:00 [AP]M · read by the app on 12\/10\/26, \d\d?:05 [AP]M$/);
// A source without a fixed id is a proper name: shown whole, as the backend gave it.
assert.equal(sourceName(pt.t, { kind: 'fields', keys: ['stats'], source: 'PoB2 headless 0.25.0 (Path of Building Community)', as_of: '2026-12-10' }), 'PoB2 headless 0.25.0 (Path of Building Community)');
assert.equal(pt.t('cp.sumAsOf', { date: when('2026-12-10', pt.locale) }), 'de 10/12/2026');
assert.equal(sourceName(en.t, { kind: 'fields', keys: ['a'], source_id: 'unknown-id', source: 'Some Source' }), 'Some Source');
assert.deepEqual([1, 3, 0].map((count) => summary(pt, { ok: true, info: { kind: 'list', count } })), ['1 item', '3 itens', '0 itens']);
assert.deepEqual([1, 3].map((count) => summary(en, { ok: true, info: { kind: 'list', count } })), ['1 item', '3 items']);
assert.equal(summary(en, { ok: true, info: { kind: 'text', text: 'DPS 1 · EHP 2 · MOCK' } }), 'DPS 1 · EHP 2 · MOCK');
assert.equal(summary(en, { ok: true, info: { kind: 'empty' } }), agentText.EN['result.empty']);
// A summary that came as an id and values (the notes tools): written in the interface language, not the pt-BR text.
const noteInfo = { kind: 'text', text: 'nota salva (jogador): "Prefere respostas curtas."', text_id: 'note_saved', values: { scope: 'player', text: 'Prefere respostas curtas.' } };
assert.equal(summary(en, { ok: true, name: 'add_note', info: noteInfo }), 'Note saved (about you): "Prefere respostas curtas."');
assert.equal(summary(pt, { ok: true, name: 'add_note', info: noteInfo }), 'Nota salva (sobre você): "Prefere respostas curtas."');
assert.equal(summary(en, { ok: true, info: { kind: 'text', text: 'x', text_id: 'note_unchanged', values: { scope: 'build', build: 'Stormweaver' } } }), 'Note unchanged (build Stormweaver)');
for (const id of ['note_saved', 'note_duplicate', 'note_updated', 'note_unchanged', 'note_removed']) {
  const [a, b] = [pt, en].map((lang) => summary(lang, { ok: true, info: { kind: 'text', text: 'reserva', text_id: id, values: { scope: 'player', text: 't' } } }));
  assert.ok(a !== 'reserva' && b !== 'reserva' && a !== b && !/[{}]/.test(a + b), id);
}
assert.equal(summary(en, { ok: true, info: { kind: 'text', text: 'reserva em pt-BR', text_id: 'not_known_here', values: {} } }), 'reserva em pt-BR', 'an id this screen does not know: the backend text');

// Refusals and failures: the code decides the sentence, in both languages; the backend's pt-BR text is not parsed.
for (const [lang, dict] of [[pt, PT_BR], [en, EN]]) {
  assert.equal(summary(lang, { ok: false, code: 'DENIED_BY_USER', summary: 'qualquer texto', info: { detail: '' } }), dict['cp.denied']);
  assert.equal(summary(lang, { ok: false, code: 'UNKNOWN_TOOL', summary: 'qualquer texto', info: { detail: 'foo' } }), dict['cp.unknownTool'].replace('{name}', 'foo'));
  assert.equal(summary(lang, { ok: false, code: 'INVALID_ARGS', summary: 'qualquer texto', info: { detail: '/name: required' } }), dict['cp.invalidArgs'].replace('{detail}', '/name: required'));
  assert.equal(summary(lang, { ok: false, code: 'TIMEOUT', summary: 'TIMEOUT: The tool did not answer within 30 s.', info: { detail: 'The tool did not answer within 30 s.' } }), dict['cp.toolErr.TIMEOUT']);
}
assert.notEqual(PT_BR['cp.toolErr.TIMEOUT'], EN['cp.toolErr.TIMEOUT']);
assert.equal(summary(en, { ok: false, code: 'NOT_FOUND', summary: 'x', info: { detail: 'PoE2DB has no page named "X".' } }), 'PoE2DB has no page named "X".', 'a tool\'s own failure: its message');
assert.equal(summary(en, { ok: false, code: 'NOT_FOUND', summary: 'x', info: {} }), 'NOT_FOUND', 'without a message: its code');
// One thing or several, in both languages (the credit of a page read, the pages of the month).
assert.deepEqual([1, 2, 0].map((n) => counted(pt.t, pt.locale, 'cp.creditUsed', n)), ['1 crédito do Firecrawl', '2 créditos do Firecrawl', '0 créditos do Firecrawl']);
assert.deepEqual([1, 2].map((n) => counted(en.t, en.locale, 'cp.creditUsed', n)), ['1 Firecrawl credit', '2 Firecrawl credits']);
assert.deepEqual([1, 2, 0, 1500].map((n) => counted(pt.t, pt.locale, 'cp.fc.pages', n)), ['1 página nova', '2 páginas novas', '0 páginas novas', '1.500 páginas novas']);
assert.deepEqual([1, 2, 0, 1500].map((n) => counted(en.t, en.locale, 'cp.fc.pages', n)), ['1 new page', '2 new pages', '0 new pages', '1,500 new pages']);
const usage = (lang, pages) => lang.t('cp.fc.usage', { month: 'M', credits: pages, pages: counted(lang.t, lang.locale, 'cp.fc.pages', pages), session: pages });
assert.equal(usage(pt, 1), 'Créditos gastos por este app em M: 1 (1 página nova). Desde que o app abriu: 1.');
assert.equal(usage(en, 1), 'Credits spent by this app in M: 1 (1 new page). Since the app opened: 1.');
assert.equal(usage(pt, 3), 'Créditos gastos por este app em M: 3 (3 páginas novas). Desde que o app abriu: 3.');
for (const dict of [PT_BR, EN]) for (const [k, v] of Object.entries(dict)) if (k.startsWith('cp.fc.') || k.startsWith('cp.creditUsed') || k.startsWith('cp.sum')) assert.ok(!/\(s\)/.test(v), 'no "(s)" plural: ' + k);
// Agent errors: the screen's sentence for the code (a finer reason first), then the provider's own words.
assert.equal(errorText(en.t, { code: 'PROVIDER_NOT_READY', message: 'Provedor não está pronto.', details: {} }), EN['cp.err.PROVIDER_NOT_READY']);
// A model the provider refused: what to do in the app, then the provider's words once.
assert.equal(
  errorText(en.t, { code: 'PROVIDER_ERROR', message: 'pt-BR', details: { reason: 'MODEL_UNAVAILABLE', detail: "There's an issue with the selected model (x)." } }),
  "The AI provider did not accept the selected model. Change the model in the Copilot settings. Details: There's an issue with the selected model (x).",
);
assert.match(errorText(pt.t, { code: 'PROVIDER_ERROR', message: 'x', details: { reason: 'MODEL_UNAVAILABLE' } }), /^O provedor de IA não aceitou o modelo escolhido\. Troque o modelo nas configurações do Copiloto\.$/);
assert.equal(errorText(en.t, { code: 'PROVIDER_NOT_READY', message: 'Falta a chave da API.', details: { reason: 'NO_API_KEY' } }), EN['cp.err.NO_API_KEY']);
assert.equal(errorText(pt.t, { code: 'BAD_INPUT', message: 'x', details: { reason: 'TOO_LONG', limit: 20000 } }), 'A mensagem passa de 20000 caracteres.');
assert.equal(errorText(en.t, { code: 'BAD_INPUT', message: 'x', details: { reason: 'TOO_LONG', limit: 20000 } }), 'The message is longer than 20000 characters.');
assert.equal(errorText(en.t, { code: 'INTERNAL', message: 'Erro interno: boom', details: { detail: 'boom' } }), 'Copilot internal error. Details: boom');
assert.equal(errorText(pt.t, { code: 'AUTH_FAILED', message: 'A Anthropic recusou a chave: 401', details: { detail: '401' } }), 'O provedor de IA recusou a chave ou o login. Detalhe: 401');
assert.equal(errorText(en.t, { code: 'COPILOT_DISABLED', message: 'x', details: { reason: 'NO_PROVIDER' } }), EN['cp.err.COPILOT_DISABLED.NO_PROVIDER']);
assert.equal(errorText(en.t, { code: 'SOMETHING_NEW', message: 'Texto do backend.', details: {} }), 'Texto do backend.', 'a code without a sentence here: the backend\'s text');
assert.equal(errorText(en.t, { code: 'INTERNAL', message: 'Erro interno: boom' }), 'Erro interno: boom', 'saved before the fields existed: the saved text, with its detail');
for (const code of ['BAD_ID', 'BAD_INPUT', 'BUSY', 'INTERNAL', 'COPILOT_DISABLED', 'PROVIDER_NOT_READY', 'NO_PROVIDER_READY', 'UNKNOWN_PROVIDER', 'AUTH_FAILED', 'RATE_LIMITED', 'BAD_REQUEST', 'NETWORK', 'PROVIDER_ERROR', 'MAX_TOKENS', 'TIMEOUT', 'CANCELLED', 'CLI_NOT_FOUND', 'CLI_UNSUPPORTED', 'CLI_FAILED', 'ISOLATION_FAILED', 'NO_API_KEY', 'NO_BASE_URL', 'NO_MODEL', 'BAD_MODEL'])
  for (const dict of [PT_BR, EN]) assert.ok(dict['cp.err.' + code], 'a sentence for ' + code);
assert.deepEqual(shown(en, { text: 'q', at: '', events: [{ type: 'done', message: 'parcial' }, { type: 'error', code: 'RATE_LIMITED', message: 'devagar', details: {} }] }), ['parcial', EN['cp.err.RATE_LIMITED']]);
assert.deepEqual(
  shown(en, { text: 'q', at: '', events: [{ type: 'text_delta', text: 'A' }, { type: 'done', message: 'AB' }] }),
  ['A'],
  'a live turn already showed its text: `done` does not repeat it',
);
console.log('OK chat texts from fields: result summary, source and the two dates by language, plurals, refusals, agent errors');
// Conversations saved before `info` existed only have the pt-BR line: its fixed parts still follow the language.
assert.equal(summary(en, { ok: false, summary: 'recusado pelo jogador' }), EN['cp.denied'], 'read back from disk, without the code');
assert.equal(summary(en, { ok: false, summary: 'x', code: 'DENIED_BY_USER' }), EN['cp.denied']);
assert.equal(summary(pt, { ok: false, summary: 'recusado pelo jogador', code: 'DENIED_BY_USER' }), PT_BR['cp.denied']);
assert.equal(summary(en, { ok: false, summary: 'ferramenta desconhecida: foo' }), 'Unknown tool: foo');
assert.equal(summary(en, { ok: false, summary: 'argumentos inválidos: /name: required' }), 'Invalid arguments: /name: required');
assert.equal(summary(en, { ok: false, summary: 'TIMEOUT: The tool did not answer within 30 s.' }), 'TIMEOUT: The tool did not answer within 30 s.');
assert.equal(summary(en, { ok: true, summary: '3 itens' }), '3 items');
assert.match(summary(en, { ok: true, summary: 'results, next · fonte: PoE2 Wiki · de 2026-12-10T12:00:00.000Z' }), /^results, next · source: PoE2 Wiki · as of 12\/10\/26, /);
assert.equal(summary(pt, { ok: true, summary: 'title, text · fonte: PoE2DB · de 2026-12-10' }), 'title, text · fonte: PoE2DB · de 10/12/2026');
assert.equal(summary(pt, { ok: true, summary: '1 itens' }), '1 item');
assert.equal(
  summary(pt, { ok: true, name: 'get_poe2db_page', summary: 'title, url · fonte: PoE2DB (poe2db.tw), read through Firecr… · de 2026-12-10' }),
  'title, url · fonte: PoE2DB (poe2db.tw), lido pelo Firecrawl · cópia da página de 10/12/2026',
  'an old PoE2DB line: the source whole and in the language, the date named as the copy of the page',
);
assert.equal(summary(en, { ok: true, summary: 'DPS 1 · EHP 2 · MOCK' }), 'DPS 1 · EHP 2 · MOCK');
assert.equal(when('', 'en-US'), '');
assert.equal(when('soon', 'en-US'), 'soon');
const sent = { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' };
assert.match(when('2026-12-10T12:00:00.000Z', 'pt-BR', sent), /^\d\d\/12,? \d\d:00$/);
assert.match(when('2026-12-10T12:00:00.000Z', 'en-US', sent), /^12\/\d\d, \d\d:00 [AP]M$/);
console.log('OK chat texts: tool names in both languages, refusal and result summary, dates by language');
const warning = 'RES_CAP_LOST: cold_res drops below cap (75 -> 66, cap 75)';
assert.match(warningText(pt.t, pt.locale, warning), /frio cai de 75% para 66%/);
assert.match(warningText(en.t, en.locale, warning), /drops from 75% to 66%/);
assert.equal(warningText(pt.t, pt.locale, 'OTHER: unknown'), 'OTHER: unknown');
assert.equal(
  warningText(pt.t, pt.locale, "DIFFERENT_MAIN_SKILL: 'Frost Bomb' vs 'Arc' (DPS not directly comparable)"),
  'As habilidades principais são diferentes (Frost Bomb na primeira, Arc na segunda): os números de dano não se comparam um a um.',
);
assert.match(warningText(en.t, en.locale, "DIFFERENT_MAIN_SKILL: 'Frost Bomb' vs 'Arc' (DPS not directly comparable)"), /^The main skills are different \(Frost Bomb on the first, Arc on the second\)/);
assert.equal(issueText(pt.t, pt.locale, { code: 'OTHER', message: 'original' }), 'original');
// The critical multiplier comes from PoB2 as a factor and is written as a percentage, as PoB2's own sidebar does.
// Every screen formats it with these two, so the number of the card is the number of the before and after tables.
{
  assert.ok(Math.abs(shownValue('CritMultiplier', 8.99) - 899) < 1e-9);
  assert.equal(shownValue('CritMultiplier', 0), 0);
  assert.equal(shownValue('CritMultiplier', null), null);
  assert.equal(isPercentField('CritMultiplier'), true);
  // Already in its unit: PoB2 gives 71.06 for a 71.06% crit chance, and 75 for a 75% resistance.
  for (const field of ['CritChance', 'FireResist', 'TotalDPS', 'MovementSpeedMod']) assert.equal(shownValue(field, 71.06), 71.06);
  assert.equal(isPercentField('TotalDPS'), false);
}
// Import refusals (D39, D21): the backend sends a reason and fields, and the screen writes the sentence in the player's
// language. It says what the app accepts, and no sentence names a screen or a product name the app no longer has.
{
  const BACKEND = 'Unsupported build input (unsupported).';
  const said = (lang, details, code = 'IMPORT_FAILED') => toolErrorText(lang.t, code, BACKEND, details);
  assert.match(said(pt, { reason: 'unsupported-input' }), /^Isso não é uma build que o app lê\. Ele aceita o código ou o XML do Path of Building 2, o arquivo do planejador do jogo \(\.build, ou um \.zip com vários\) e links de /);
  assert.match(said(en, { reason: 'unsupported-input' }), /^This is not a build the app reads\. It takes a Path of Building 2 code or XML, the game planner file \(\.build, or a \.zip of several\)/);
  // A Mobalytics page without a PoB: the player can download the game planner file there and import it here.
  for (const kind of ['mobalytics-profile', 'mobalytics-build']) {
    assert.match(said(pt, { reason: 'no-pob', kind, planner_file: true }), /baixe o arquivo do planejador do jogo \(\.build, ou o \.zip com as etapas\) e importe esse arquivo aqui/, kind);
    assert.match(said(en, { reason: 'no-pob', kind, planner_file: true }), /download the game planner file .* and import that file here/, kind);
  }
  assert.match(said(pt, { reason: 'no-pob', kind: 'poevault-guide' }), /^Essa página não traz um Path of Building/);
  assert.equal(said(pt, { reason: 'ninja-link', kind: 'ninja-character' }), buildText.PT['err.NINJA_LINK']);
  assert.equal(
    said(pt, { reason: 'planner-mostly-unresolved', file: 'guia.build', pob_version: '0.26.0', passives: { listed: 12, in: 4, left_out: 8 } }),
    'Só 4 dos 12 passivos do arquivo guia.build existem na árvore do PoB2 0.26.0: o arquivo é de outra versão da árvore do jogo. Nada foi importado. Atualize o PoB2 ou use um arquivo da versão atual.',
  );
  assert.equal(said(pt, { reason: 'zip-not-a-zip', archive: 'guia.zip' }), 'O arquivo guia.zip não é um .zip.');
  assert.equal(said(pt, { reason: 'planner-not-a-build' }), 'O arquivo não é do planejador do jogo: não lista passivos, habilidades nem itens.', 'a pasted text has no file name');
  const reasons = ['unsupported-input', 'unsupported', 'no-pob', 'busy', 'wait', 'planner-too-big', 'planner-invalid-json', 'planner-not-a-build', 'planner-no-files', 'planner-no-passive-ids', 'planner-no-class', 'planner-mostly-unresolved', 'planner-load-failed', 'zip-not-a-zip', 'zip-corrupt', 'zip-unsupported', 'zip-too-many-entries', 'zip-too-big'];
  for (const reason of reasons) {
    for (const lang of [pt, en]) {
      const text = said(lang, { reason, file: 'x.build', pob_version: '0.27.0', passives: { listed: 2, in: 1 } });
      assert.ok(text && text !== BACKEND && !/[{}]/.test(text), reason + ': ' + text);
      assert.ok(!/Minha build|My build|Copiloto|Copilot|Upgrader/.test(text), reason + ': ' + text);
    }
    assert.notEqual(said(pt, { reason }), said(en, { reason }), reason);
  }
  // A reason with no sentence here: the sentence of the code, never the backend's English.
  assert.equal(said(pt, { reason: 'something-new' }), buildText.PT['err.IMPORT_FAILED']);
  assert.equal(toolErrorText(pt.t, 'SOMETHING_NEW', BACKEND, {}), BACKEND);
  // An import with `update` that was refused (D40): the sentence names the build and the two classes the backend sent.
  const other = { reason: 'update-other-class', build: { id: 'b1', name: 'Minha Feiticeira' }, have: 'Sorceress', got: 'Warrior' };
  assert.equal(said(pt, other, 'INVALID_ARGS'), 'Minha Feiticeira é de outra classe (Sorceress) e o código colado é de Warrior: nada foi salvo. Para guardar as duas, importe como outra build.');
  assert.match(said(en, other, 'INVALID_ARGS'), /^Minha Feiticeira is of another class \(Sorceress\) and the pasted code is a Warrior: nothing was saved\./);
  for (const reason of ['update-other-class', 'update-staged-build', 'update-planner-file', 'unknown-role']) {
    for (const lang of [pt, en]) {
      const text = said(lang, { reason, build: { id: 'b1', name: 'Guia' }, have: 'Sorceress', got: 'Warrior' }, 'INVALID_ARGS');
      assert.ok(text && text !== BACKEND && !/[{}]/.test(text), reason + ': ' + text);
    }
    assert.notEqual(said(pt, { reason }, 'INVALID_ARGS'), said(en, { reason }, 'INVALID_ARGS'), reason);
  }
}
// The first-steps guide (D40): the app opens it by itself only on a first use; someone who already has builds is never
// taken there and sees, on the Overview, only the step that is missing.
{
  const { STEPS, EMPTY, stepState, nextStep, openingStep, shouldAutoOpen, overviewStep, countDone, parseSaved } = await import('../ui/src/features/onboarding/state.ts');
  assert.deepEqual([...STEPS], ['pob', 'ai', 'reference', 'character', 'compare']);
  const none = { pob: false, ai: false, reference: false, character: false, builds: 0 };
  assert.equal(shouldAutoOpen(none, EMPTY), true, 'first use');
  assert.equal(shouldAutoOpen(none, { ...EMPTY, seen: true }), false, 'the guide was already opened once');
  assert.equal(openingStep(none, EMPTY), 'pob');
  // The owner's case: PoB2, the AI and one build with no role. Not taken to the guide; the Overview asks for the reference.
  const has = { pob: true, ai: true, reference: false, character: false, builds: 1 };
  assert.equal(shouldAutoOpen(has, EMPTY), false);
  assert.equal(overviewStep(has, EMPTY), 'reference');
  assert.equal(openingStep(has, EMPTY), 'reference');
  assert.equal(countDone(has), 2);
  assert.equal(overviewStep({ ...has, reference: true }, EMPTY), 'character');
  // Both builds in place: the comparison is on the Overview itself, so nothing is suggested, and the guide opens on it.
  const both = { ...has, reference: true, character: true, builds: 2 };
  assert.equal(overviewStep(both, EMPTY), null);
  assert.equal(openingStep(both, EMPTY), 'compare');
  assert.deepEqual(STEPS.map((s) => stepState(s, both, EMPTY)), ['done', 'done', 'done', 'done', 'done']);
  // A step left for later is not suggested again, and a skipped step that gets done counts as done.
  const noAi = { ...none, pob: true };
  assert.equal(nextStep(noAi, EMPTY), 'ai');
  assert.equal(nextStep(noAi, { ...EMPTY, skipped: ['ai'] }), 'reference');
  assert.equal(stepState('ai', noAi, { ...EMPTY, skipped: ['ai'] }), 'skipped');
  assert.equal(stepState('ai', { ...noAi, ai: true }, { ...EMPTY, skipped: ['ai'] }), 'done');
  assert.equal(stepState('compare', { ...both, character: false }, EMPTY), 'todo');
  assert.equal(overviewStep(has, { ...EMPTY, dismissed: true }), null, '"not now" on the Overview');
  // What is kept on the computer is read defensively: a broken or foreign value is the same as nothing.
  assert.deepEqual(parseSaved(null), EMPTY);
  assert.deepEqual(parseSaved('{'), EMPTY);
  assert.deepEqual(parseSaved('"x"'), EMPTY);
  assert.deepEqual(parseSaved(JSON.stringify({ seen: 1, skipped: ['ai', 'nope', 3], dismissed: true })), { seen: false, skipped: ['ai'], dismissed: true });
}
// The import report on the Overview (D39, D40): open right after a Build Planner import, one line once read, and an
// import with no report of its own (the character's code) keeps the guide's report, folded.
{
  const { setImportReport, setImportReportOpen, visitImportReport, importReport } = await import('../ui/src/features/build/import-report.ts');
  const guide = { build: { id: 'guia' }, planner: { stages: [{}, {}] } };
  assert.equal(importReport(), null);
  setImportReport(guide);
  assert.deepEqual([importReport().result, importReport().open], [guide, true]);
  visitImportReport('visit-1');
  assert.equal(importReport().open, true, 'the first visit of the Overview shows it open');
  visitImportReport('visit-1');
  assert.equal(importReport().open, true, 'the same visit does not fold it');
  visitImportReport('visit-2');
  assert.equal(importReport().open, false, 'the next visit finds it read');
  setImportReportOpen(true);
  assert.equal(importReport().open, true);
  setImportReport({ build: { id: 'personagem' } });
  assert.deepEqual([importReport().result, importReport().open], [guide, false], 'a PoB2 code keeps the guide report, folded');
  setImportReport(null);
  assert.equal(importReport(), null);
}
assert.match(
  issueText(pt.t, pt.locale, { code: 'OVER_RESERVED', data: { field: 'SpiritUnreserved', value: -91 } }),
  /Espírito.*91/,
);
assert.match(
  warningText(pt.t, pt.locale, 'STRONG_TRADEOFFS: 1 candidate(s) with a measured gain were set aside because they drop damage, EHP or max hit by more than 5%; see strong_tradeoffs.'),
  /^1 candidato\(s\) com ganho .* mais de 5%\.$/,
);
assert.equal(formatNumber('pt-BR', 2529885.431), '2.529.885');
console.log('OK localization: engine codes, fallback, whole numbers');

// The end of a live turn: the invoke can settle before the `done` event arrives (turn-end.ts). The session waits for
// it, so a complete answer is not marked "stopped midway"; a turn whose end never comes keeps the mark.
{
  const late = turnEndWaiter();
  const t0 = Date.now();
  setTimeout(() => late.mark(), 40);
  assert.equal(await late.wait(2000), true, 'a done after the invoke is waited for');
  assert.ok(Date.now() - t0 < 1000, 'and the wait ends when it comes');
  const early = turnEndWaiter();
  early.mark();
  assert.equal(await early.wait(10), true, 'a done before the invoke ends the wait at once');
  const lost = turnEndWaiter();
  assert.equal(await lost.wait(30), false, 'a turn whose end never comes stops after the wait');
  assert.deepEqual(['done', 'error', 'tool_result', 'text_delta', 'start'].map((type) => isTurnEnd({ type })), [true, true, false, false, false]);
  const events = [{ type: 'start' }, { type: 'tool_call', id: 't1', name: 'calc_stats', args: {} }, { type: 'tool_result', id: 't1', name: 'calc_stats', ok: true }, { type: 'text_delta', text: 'Vida 1.677.' }];
  assert.equal(turnView({ text: 'q', at: '', events }).ended, false, 'without done the turn keeps the "stopped midway" mark');
  assert.equal(turnView({ text: 'q', at: '', events: [...events, { type: 'done', message: 'Vida 1.677.' }] }).ended, true);
}
console.log('OK turn end: a done after the invoke is kept, a lost one keeps the mark');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-ui-'));
const handlers = new Map();
const ipcMain = { handle: (name, fn) => handlers.set(name, fn) };
const sender = Object.assign(new EventEmitter(), {
  mainFrame: {},
  isDestroyed: () => false,
  send: (channel, p) => (channel === 'copilot:event' ? sender.emit('event', p.event) : sender.emit(channel, p)),
});
const overlay = Object.assign(new EventEmitter(), { mainFrame: {}, isDestroyed: () => false, send: () => {} });
// `overlay` is any other window of the app: only the main window talks to the copilot.
const shared = { mainWin: { webContents: sender } };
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
    // Knowledge base (D34, mock): the real freshness service over invented pages; nothing leaves the computer.
    await assert.rejects(from(overlay)('freshness-check'), 'the check is asked from the main window only');
    await assert.rejects(from(overlay)('freshness-dismiss'));
    let signals = 0;
    sender.on('copilot:freshness-changed', () => signals++);
    let st = await invoke('freshness-check');
    assert.equal(st.config.freshness, true, 'on by default');
    let f = st.freshness;
    assert.deepEqual(
      [f.enabled, f.checking, f.game.status, f.game.latest.version, f.pob.status, f.pob.local.version, f.pob.latest.version, f.repoe.status],
      [true, false, 'current', '9.1.0c', 'behind', '0.26.0', '9.9.0', 'current'],
      JSON.stringify(f).slice(0, 600),
    );
    assert.match(f.game.latest.url, /^https:\/\/www\.poe2wiki\.net\/wiki\/Version_/);
    assert.ok(f.checked_at && f.game.checked_at && f.pob.checked_at);
    assert.deepEqual(f.patches_after_pob.patches.map((p) => [p.version, p.relation]), [['9.1.0c', 'after']]);
    assert.deepEqual(f.recent_patches.map((p) => p.version), ['9.1.0c', '9.1.0b', '9.1.0']);
    assert.equal(f.pob.changes[0].version, '9.9.0');
    assert.deepEqual([f.notice.patches.map((p) => p.version), f.notice.pob.latest], [['9.1.0c'], '9.9.0']);
    assert.ok(signals >= 1, 'the window is told when a check ends');
    st = await invoke('freshness-dismiss');
    assert.equal(st.freshness.notice, null);
    assert.equal(st.freshness.pob.status, 'behind', 'closing the notice does not change the state');
    for (const n of ['list_game_patches', 'get_patch_notes', 'search_patch_notes']) assert.ok(st.tools.includes(n), n);
    const hit = await invoke('call', 'search_patch_notes', { query: 'Mock Nova' });
    assert.deepEqual(hit.data.patches.map((p) => p.version), ['9.1.0c', '9.1.0']);
    await assert.rejects(invoke('save', { ...st.config, freshness: 'no' }));
    st = await invoke('save', { ...st.config, freshness: false });
    assert.deepEqual([st.config.freshness, st.freshness.enabled, st.freshness.next_check_at], [false, false, null]);
    await stop();
    stop = registerCopilot({ ...deps, mock: true });
    st = await invoke('status');
    assert.equal(st.config.freshness, false, 'the switch is saved');
    assert.equal(st.freshness.game.latest.version, '9.1.0c', 'what was saved still answers with the switch off');
    assert.equal(st.freshness.notice, null, 'the closed notice stays closed after a restart');
    const { freshness: _f, ...rest } = st.config;
    assert.equal((await invoke('save', rest)).config.freshness, false, 'save() without the field keeps the saved value');
    assert.equal((await invoke('save', { ...st.config, freshness: true })).freshness.enabled, true);
    console.log('OK IPC knowledge base (mock): status, check now, notice and dismiss, switch saved, patch tools, sender');
  }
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
  {
    // The official forum as a source of patch notes (D37): on by default, and nothing is read without a Firecrawl key.
    let st = await invoke('status');
    assert.equal(st.config.forum, true, 'on by default');
    assert.deepEqual([st.forum.enabled, st.forum.switch, st.forum.key, st.forum.reason], [false, true, false, 'NO_KEY']);
    assert.ok(st.freshness.game.forum && st.freshness.game.forum.reason === 'NO_KEY');
    assert.ok(st.freshness.recent_patches.every((p) => p.source === 'wiki'), 'without the key every patch comes from the wiki');
    await assert.rejects(invoke('save', { ...st.config, forum: 'yes' }));
    st = await invoke('poe2db-key', 'fc-mock-key-000000');
    assert.deepEqual([st.forum.enabled, st.forum.key, st.forum.reason, st.config.poe2db], [true, true, null, false], 'the same key, its own switch');
    st = await invoke('freshness-check');
    assert.deepEqual([st.freshness.game.latest.version, st.freshness.game.latest.source, st.freshness.game.latest.kind], ['9.1.0c hotfix', 'forum', 'hotfix']);
    assert.deepEqual([st.forum.usage.day_credits, st.forum.usage.daily_cap, st.forum.notes_saved], [3, 12, 2], 'the list and the two invented posts');
    const notes = await invoke('call', 'get_patch_notes', { version: '9.1.0c hotfix' });
    assert.equal(notes.data.source_id, 'forum');
    assert.match(notes.data.text, /MOCK/);
    st = await invoke('save', { ...st.config, forum: false });
    assert.deepEqual([st.config.forum, st.forum.enabled, st.forum.reason], [false, false, 'OFF']);
    const { forum: _fo, ...without } = st.config; // eslint-disable-line no-unused-vars
    assert.equal((await invoke('save', without)).config.forum, false, 'a screen that does not know the field keeps the saved value');
    await stop();
    stop = registerCopilot({ ...deps, mock: true });
    st = await invoke('status');
    assert.equal(st.config.forum, false, 'a saved "off" stays off after reopening');
    st = await invoke('save', { ...st.config, forum: true });
    st = await invoke('poe2db-key', null);
    assert.deepEqual([st.config.forum, st.forum.enabled, st.forum.reason], [true, false, 'NO_KEY']);
    console.log('OK IPC forum (mock): on by default, nothing without the key, same key as PoE2DB, source and credits in the status, switch saved');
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
  await assert.rejects(from(overlay)('call', 'restore_revision', {}));
  await assert.rejects(from(overlay)('call', 'simulate_item', { item: 'other' }));
  await assert.rejects(from(overlay)('call', 'simulate_item', { item: 'ring' }));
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
    assert.equal(sourceName(pt.t, live.info), 'PoE2DB (poe2db.tw), lido pelo Firecrawl');
    assert.equal(summary(pt, live), live.info.keys.join(', '), 'the short line is the field names');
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
  // Undo, as the notes screen does it from a change event: an add is removed, an edit or a removal is restored.
  assert.deepEqual((await invoke('note-remove', { scope: 'player', id: byModel.note.id })).removed, byModel.note);
  const editEvent = noteChanges.find((c) => c.action === 'update');
  assert.deepEqual((await invoke('note-restore', { scope: 'player', note: editEvent.previous })).note, added.note);
  await invoke('note-remove', { scope: 'build', id: onBuild.note.id });
  const deletion = noteChanges.at(-1);
  assert.deepEqual([deletion.action, deletion.build_id], ['remove', view.build.id]);
  await invoke('call', 'import_build', { input: 'other' });
  assert.deepEqual((await invoke('note-restore', { scope: 'build', build: deletion.build_id, note: deletion.previous })).note, onBuild.note);
  assert.deepEqual((await invoke('notes')).build.notes, [], 'undo targets original build');
  assert.deepEqual((await invoke('notes', { build: view.build.id })).build.notes, [onBuild.note]);
  assert.ok(fs.existsSync(path.join(dataDir, 'mock-notes', 'player.json')));
  console.log('OK IPC notes (mock): sender, arguments, list, add, edit, remove, restore, limits, change event from the model');
  // PoB2 version (mock): the default is a checked version; a folder path with another number is another version.
  let st = await invoke('status');
  assert.deepEqual(
    [st.pob.version, st.pob.tested, st.pob.tested_latest, st.pob.build_planner_export, st.pobChange],
    ['0.26.0', 'yes', '0.27.0', true, null],
    JSON.stringify(st.pob),
  );
  assert.ok(Array.isArray(st.tools) && ['get_engine_status', 'list_skills', 'validate_build', 'export_build_planner'].every((t) => st.tools.includes(t)));
  assert.ok((await call('list_skills')).data.groups[0].gems.every((g) => !('unrecognized' in g)), 'the field exists only on a gem PoB2 does not know');
  assert.deepEqual((await call('export_build_planner')).data.unrecognized_gems, []);
  st = await invoke('save', { ...st.config, pobPath: 'C:\\Jogos\\PoB2-0.28.0' });
  assert.deepEqual([st.pob.version, st.pob.tested, st.pob.tested_latest], ['0.28.0', 'newer', '0.27.0']);
  assert.deepEqual([st.pobChange.from, st.pobChange.to], ['0.26.0', '0.28.0']);
  assert.ok(!Number.isNaN(Date.parse(st.pobChange.at)));
  await call('import_build', { input: 'demo' }); // the mock restarts when the folder changes
  const skills = (await call('list_skills')).data;
  assert.deepEqual(skills.groups[0].gems.filter((g) => g.unrecognized).map((g) => [g.gem_index, g.name]), [[2, 'Lightning Penetration']]);
  assert.match(skills.warnings[0], /^UNRECOGNIZED_GEMS: PoB2 0\.28\.0 /);
  assert.equal((await call('validate_build')).data.issues[0].code, 'UNRECOGNIZED_GEM');
  const exported = (await call('export_build_planner')).data;
  assert.deepEqual(exported.unrecognized_gems.map((g) => [g.group, g.gem_index, g.name]), [[1, 2, 'Lightning Penetration']]);
  assert.ok(exported.warnings.some((w) => w.startsWith('UNRECOGNIZED_GEMS_NOT_EXPORTED:')));
  const validation = (await call('validate_build')).data;
  const gem = validation.issues[0];
  assert.deepEqual([gem.data.name, gem.data.group, gem.data.gem_index], ['Lightning Penetration', 1, 2]);
  const summaryData = (await call('get_build_summary')).data;
  assert.ok(summaryData, 'the build summary still answers with a gem PoB2 does not know');
  // Campaign quest rewards (D36, mock): the build "from before 0.27.0" is flagged with code and fields, the version
  // notice counts it, measuring changes nothing and saving the fix clears both.
  assert.deepEqual([summaryData.quest_rewards.code, summaryData.quest_rewards.mode, summaryData.quest_rewards.pob_version], ['QUEST_REWARDS_NOT_ALLOCATED', 'custom_mods', '0.28.0']);
  const questLine = summaryData.warnings.find((w) => w.startsWith('QUEST_REWARDS_NOT_ALLOCATED:'));
  assert.match(warningText(pt.t, pt.locale, questLine), /recompensas de quest da campanha não estão contadas/);
  assert.match(warningText(en.t, en.locale, questLine), /campaign quest rewards are not counted/);
  assert.match(issueText(pt.t, pt.locale, validation.issues.find((i) => i.code === 'QUEST_REWARDS_NOT_ALLOCATED')), /de antes do PoB2 0\.27\.0/);
  const questNotice = (await invoke('status')).pobChange.quest_rewards;
  assert.deepEqual([questNotice.code, questNotice.builds, questNotice.names.length], ['QUEST_REWARDS_NOT_ALLOCATED', 1, 1]);
  const questPreview = (await call('apply_quest_rewards')).data;
  assert.deepEqual([questPreview.applicable, questPreview.saved_build_changed, questPreview.revision], [true, false, null]);
  assert.deepEqual(questPreview.deltas.map((d) => d.field), ['Life', 'Spirit', 'FireResist']);
  assert.ok(questPreview.hypotheses.some((h) => h.code === 'DEFAULTS_AS_OLD_POB'));
  assert.ok((await call('get_build_summary')).data.quest_rewards, 'measuring changes nothing');
  const questSaved = (await call('apply_quest_rewards', { save: true })).data;
  assert.equal(questSaved.saved_build_changed, true);
  assert.ok(questSaved.revision && questSaved.revision !== questSaved.previous_revision);
  assert.equal((await call('get_build_summary')).data.quest_rewards, undefined);
  assert.equal((await call('apply_quest_rewards')).data.applicable, false);
  assert.equal((await invoke('status')).pobChange.quest_rewards, undefined, 'the notice stops counting a fixed build');
  // The sentence the build screen writes for that issue, with the PoB2 version in it.
  for (const [lang, ignored] of [
    [pt, /não conta nos números/],
    [en, /does not count/],
  ]) {
    const text = issueText(lang.t, lang.locale, gem, st.pob.version);
    assert.match(text, ignored);
    assert.match(text, /0\.28\.0.*Lightning Penetration/);
  }
  const engineTool = (await call('get_engine_status')).data;
  assert.deepEqual([engineTool.pob.tested, engineTool.pob_change.from], ['newer', '0.26.0']);
  await assert.rejects(from(overlay)('dismiss-pob-change'), 'the notice is closed from the main window only');
  assert.equal((await invoke('status')).pobChange.from, '0.26.0', 'it stays until dismissed');
  st = await invoke('dismiss-pob-change');
  assert.deepEqual([st.pobChange, st.pob.tested], [null, 'newer'], 'closing the notice keeps the version warning');
  assert.equal((await invoke('status')).pobChange, null);
  st = await invoke('save', { ...st.config, pobPath: 'C:\\Jogos\\PoB2-0.23.0' });
  assert.deepEqual([st.pob.tested, st.pob.build_planner_export, st.pob.build_planner_export_since, st.pobChange.from], ['older', false, '0.24.0', '0.28.0']);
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
  {
    // Knowledge base (host): the state comes with the status, read from what is saved; nothing was asked.
    const st = await invoke('status');
    assert.equal(st.config.freshness, true);
    assert.deepEqual([st.freshness.enabled, st.freshness.active, st.freshness.game.status, st.freshness.game.reason, st.freshness.pob.latest, st.freshness.notice], [true, false, 'unknown', 'NEVER_CHECKED', null, null]);
    for (const n of ['list_game_patches', 'get_patch_notes', 'search_patch_notes']) assert.ok(st.tools.includes(n), n);
    assert.equal((await invoke('save', { ...st.config, freshness: false })).config.freshness, false);
    assert.equal(host.config.get().freshness, false);
    assert.equal((await invoke('save', { ...st.config, freshness: true })).freshness.enabled, true);
  }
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
  // Executable paths: the screen cannot set the claude CLI path (copilot:save passes only the model on), and a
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
  assert.equal(host.config.get().claudeCode.path, '', 'the claude CLI path is not taken from the screen');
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
    [path.join(userDataDir, 'pob-new'), '0.99.0', 'newer', '0.27.0', true],
    JSON.stringify(pobState.pob),
  );
  assert.deepEqual(Object.keys(pobState.pob).sort(), ['build_planner_export', 'build_planner_export_since', 'path', 'tested', 'tested_latest', 'version']);
  await invoke('dismiss-pob-change'); // whatever version this machine had before
  pobState = await invoke('save', { ...pobState.config, pobPath: pobFolder('pob-checked', '0.26.0') });
  assert.deepEqual([pobState.pob.tested, pobState.pobChange.from, pobState.pobChange.to], ['yes', '0.99.0', '0.26.0']);
  await assert.rejects(from(overlay)('dismiss-pob-change'));
  await assert.rejects(from(overlay)('status'), 'another window does not read the status');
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
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-chat-'));
function startChat() {
  const provider = createScriptedProvider({ script: () => [{ text: ['Resposta'] }] });
  const real = createCopilotHost({ userDataDir: profile, agentProviders: [provider] });
  real.config.set({ provider: 'scripted', enabled: true });
  return registerCopilot({ ...deps, host: real, mock: false });
}
let closeChat = startChat();
try {
  await invoke('send', 'chat_first', 'Primeira', { mode: 'chat' });
  await invoke('send', 'chat_second', 'Segunda', { mode: 'chat' });
  // A janela de item já usou ids sem prefixo: o que as separa do chat é o modo. E um chat com o texto da pergunta
  // da janela continua sendo chat.
  await invoke('send', 'legacy0', 'Explique a troca em uma frase curta.', { mode: 'overlay', item: 'ring' });
  await invoke('send', 'legacy1', 'Explain the swap in one short sentence.', { mode: 'overlay', item: 'ring' });
  await invoke('send', 'same_title', 'Explique a troca em uma frase curta.', { mode: 'chat' });
  await invoke('send', 'overlay_new', 'Item', { mode: 'overlay', item: 'ring' });
  await closeChat();
  closeChat = startChat();
  const all = await invoke('list');
  assert.equal(all.length, 6);
  assert.deepEqual(
    Object.fromEntries(all.map((c) => [c.id, c.mode])),
    { chat_first: 'chat', chat_second: 'chat', same_title: 'chat', legacy0: 'overlay', legacy1: 'overlay', overlay_new: 'overlay' },
  );
  // The chat history is the rows with mode chat: the item window's evaluations stay out of it.
  const chats = (rows) => rows.filter((c) => c.mode === 'chat').map((c) => c.id).sort();
  assert.deepEqual(chats(all), ['chat_first', 'chat_second', 'same_title']);
  const turns = await invoke('get', 'chat_first');
  assert.equal(turns[0].text, 'Primeira');
  assert.equal(turns[0].events.at(-1).message, 'Resposta');
  await invoke('delete', 'chat_first');
  await invoke('delete', 'same_title');
  assert.deepEqual(chats(await invoke('list')), ['chat_second']);
  console.log('OK chat: real store restart, history by mode, item exclusion, deletion');
} finally {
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
    for (const lang of [pt, en]) assert.deepEqual(back.map((e) => summary(lang, e)), live.map((e) => summary(lang, e)), 'the same line as live');
    assert.equal(summary(en, back[1]), 'Unknown tool: nope');
    assert.match(summary(en, back[2]), /^Invalid arguments: .*name/);
    assert.equal(turns[0].events.at(-1).message, 'Vou ler.\n\nPronto.');
    assert.deepEqual(turns[1].events.map((e) => e.type), ['done', 'error']);
    assert.deepEqual(turns[1].events[1], liveError, 'the error of the turn comes back with its code and fields');
    assert.deepEqual(shown(en, turns[1]), ['parcial', 'The AI provider refused the key or the login. Details: 401 invalid x-api-key']);
    assert.deepEqual(shown(pt, turns[1]), ['parcial', 'O provedor de IA recusou a chave ou o login. Detalhe: 401 invalid x-api-key']);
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
    assert.match(summary(en, oldResults[0]), /^title, url · source: PoE2DB \(poe2db\.tw\), read through Firecrawl · page copy from 12\/1\/26, /);
    assert.equal(summary(en, oldResults[1]), EN['cp.denied']);
    assert.equal(old[0].events.at(-1).message, 'Li.');
    assert.deepEqual(old[1].events, [{ type: 'error', code: 'INTERNAL', message: 'Erro interno: boom' }]);
    assert.deepEqual(shown(en, old[1]), ['Erro interno: boom'], 'the saved text, as before');
    assert.deepEqual(await history(null), [], 'a conversation that is gone is an empty one');
    console.log('OK history: tool results come back with code and info (source, dates, address, credit), errors with their fields, old files still open');
  } finally {
    await close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}


