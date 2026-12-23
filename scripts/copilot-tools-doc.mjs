// Generates docs/copiloto/ferramentas-referencia.md from the real toolbox: every tool with its arguments, the shape of
// its `data` and one real answer (PoB2 engine, PoB2 data files, poe.ninja, GGG's official exchange and poe2wiki.net).
//
//   LODESTAR_POB_PATH=<PoB2 folder> node scripts/copilot-tools-doc.mjs [--out docs/copiloto/ferramentas-referencia.md]
//
// Uses a throwaway data folder (the write tools run there). The market tools make a few requests to poe.ninja and
// web.poecdn.com (the same ones the Economy tab makes); the wiki tools make about four to www.poe2wiki.net, and the
// wiki's own text is left out of the generated file. The PoE2DB tools are turned on with a made-up key and never reach
// Firecrawl: this script answers that one host itself, with an invented page, so no credit is spent and no site text
// enters the repository. Run again after changing a tool.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'scripts', 'fixtures', 'copilot');
const { createCopilot } = require('../main/src/copilot/index.cjs');

const argv = process.argv.slice(2);
const outFile = path.resolve(ROOT, argv[argv.indexOf('--out') + 1] && argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : 'docs/copiloto/ferramentas-referencia.md');
if (!process.env.LODESTAR_POB_PATH) {
  console.error('Defina LODESTAR_POB_PATH com a pasta do Path of Building 2 (PoE2).');
  process.exit(2);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-tools-doc-'));
// PoE2DB through Firecrawl: answered here, never on the network (it would spend the credits of whoever owns the key).
const POE2DB_PAGE = [
  '- [Página de exemplo Monster](https://poe2db.tw/us/Example_Boss#Monster)',
  '',
  'Example Boss',
  '',
  'Life',
  '',
  '100%',
  '',
  'Resistance',
  '',
  '![IconEnemyResistanceFire](https://cdn.poe2db.tw/image/x.webp)0%![IconEnemyResistanceCold](https://cdn.poe2db.tw/image/x.webp)0%',
  '',
  '##### Example section /1',
  '',
  '<texto do PoE2DB: não reproduzido neste repositório; esta página é inventada>',
].join('\n');
const fetchImpl = (url, init) => {
  if (new URL(String(url)).hostname !== 'api.firecrawl.dev') return fetch(url, init);
  const page = JSON.parse(init.body).url;
  return Promise.resolve(new Response(JSON.stringify({ success: true, data: { markdown: POE2DB_PAGE, metadata: { ogTitle: 'Example Boss', statusCode: 200, url: page, cacheState: 'hit', cachedAt: new Date(Date.now() - 2 * 3600_000).toISOString(), creditsUsed: 1 } } }), { status: 200 }));
};
const copilot = createCopilot({ dataDir: dir, fetchImpl, poe2db: { enabled: true, getKey: () => 'fc-exemplo-sem-valor' }, engineOptions: { discover: false } });
const tb = copilot.toolbox;
const read = (rel) => fs.readFileSync(path.join(FIX, rel), 'utf8');

// Example calls, in an order that leaves the state each next call needs.
const titanXml = read('builds/warrior-titan.xml');
const deadeyeXml = read('builds/ranger-deadeye.xml');
const ring = read('items/anel-vida-resist.txt');
const boots = read('items/botas-velocidade.txt');
const examples = {};
const ids = {};

async function run(name, args) {
  const res = await tb.call(name, args);
  examples[name] = { args, res };
  if (!res.ok) console.error(`  ${name}: ${res.code} ${res.error}`);
  else console.log(`  ${name}: ok (${res.duration_ms} ms)`);
  return res;
}

console.log(`dados temporários em ${dir}`);
const t = await run('import_build', { input: titanXml, activate: false });
ids.titan = t.data?.build?.id;
const d = await run('import_build', { input: deadeyeXml, activate: true });
ids.deadeye = d.data?.build?.id;
examples.import_build = { args: { input: '<XML ou código do PoB2, link pobb.in/mobalytics/poe-vault, ou o texto de um arquivo .build do planejador do jogo>', activate: true }, res: d };
await run('list_builds', {});
await run('load_build', { build: ids.deadeye });
await run('get_engine_status', {});
await run('get_build_summary', {});
await run('calc_stats', {});
await run('get_defenses', {});
await run('get_character_state', {});
await run('list_skills', {});
await run('list_items', {});
await run('validate_build', {});
await run('simulate_item', { item_text: ring, slot: 'Ring 1' });
await run('get_simulation_config', {});
await run('set_simulation_config', { context: 'BOSS' });
await run('set_simulation_config', { reset: true });
await run('compare_builds', { a: { build: ids.deadeye }, b: { build: ids.titan } });
await run('simulate_passives', { build: ids.titan, deallocate: ['Last Stand'] });
await run('simulate_gem_swap', { build: ids.titan, group: 1, gem_index: 2, new_gem: 'Elemental Focus' });
await run('save_revision', { build: ids.titan, label: 'antes das botas' });
await run('equip_item', { build: ids.titan, item_text: boots, label: 'botas novas' });
await run('list_revisions', { build: ids.titan });
await run('restore_revision', { build: ids.titan, revision: 'r1' });
await run('export_build', { build: ids.titan, format: 'code' });
await run('get_game_version_info', {});
await run('search_game_knowledge', { query: 'nova glacial', limit: 3 });
await run('get_skill_gem', { name: 'Ice Nova', level: 20, supports_limit: 5 });
await run('list_support_gems', { skill: 'Ice Nova', limit: 3 });
await run('get_passive_node', { node: 'Chaos Inoculation' });
await run('search_passives', { query: 'life', type: 'notable', limit: 3 });
await run('get_item_base', { name: 'Sapphire Ring' });
await run('get_unique_item', { name: "Kaom's Heart" });
await run('search_mods', { query: 'maximum life', item_tag: 'body_armour', limit: 3 });
// Wiki text is CC BY-NC-SA 3.0 and is not reproduced in this repository: the example keeps the shape and the metadata.
const WIKI_TEXT = '<texto da wiki: não reproduzido neste repositório>';
const wikiSearch = await run('search_wiki', { query: 'Infusion', limit: 3 });
for (const r of wikiSearch.data?.results || []) if (r.excerpt) r.excerpt = WIKI_TEXT;
const wikiPage = await run('get_wiki_page', { title: 'Infusion', max_chars: 600 });
for (const k of ['text', 'latest_patch_changes']) if (wikiPage.data?.[k]) wikiPage.data[k] = WIKI_TEXT;
// PoE2DB: an invented page (see fetchImpl above); the shape and the metadata are the real ones.
await run('get_poe2db_page', { name: 'Example Boss', find: 'Resistance', max_chars: 400 });
await run('search_poe2db', { query: 'Example Boss', limit: 3 });
await run('list_leagues', {});
await run('get_market_prices', { items: [{ name: 'Divine Orb' }, { name: "Kaom's Heart", rarity: 'unique' }, { name: 'Sapphire Ring', rarity: 'rare' }] });
await run('convert_currency', { amount: 1, from: 'Divine Orb', to: 'Exalted Orb' });
await run('get_price_history', { name: 'Divine Orb' });
await run('estimate_budget_options', {
  budget: { amount: 2, currency: 'Divine Orb' },
  candidates: [
    { name: "Kaom's Heart", rarity: 'unique', gain: 12, gain_label: 'EHP % (simulate_item)' },
    { name: 'Sapphire Ring', rarity: 'rare' },
  ],
});
// Plan group: Deadeye for diagnosis, passives and upgrades; Titan (full support group, 0_3 tree) for supports, the
// progression plan and the game planner export. The .build is written to a folder inside the throwaway data folder.
await run('diagnose_build', {});
await run('suggest_passives', { points: 3 });
await run('audit_gear', {});
await run('audit_passives', { top: 5 });
await run('optimize_supports', { build: ids.titan, top: 5 });
await run('rank_upgrade_candidates', {
  items: [
    { text: ring, price: { amount: 1, currency: 'Divine Orb' }, label: 'anel' },
    { text: read('items/capacete-es.txt'), price: { amount: 40, currency: 'Exalted Orb' }, label: 'capacete' },
    { text: read('items/luvas-es.txt'), price: { amount: 15, currency: 'Exalted Orb' }, label: 'luvas' },
    { text: read('items/amuleto-feitico.txt'), price: { amount: 2, currency: 'Divine Orb' }, label: 'amuleto' },
  ],
  budget: { amount: 2, currency: 'Divine Orb' },
});
const plan = await run('create_progression_plan', { build: ids.titan });
const planId = plan.data?.plan?.id;
await run('get_progression_plan', { list: true });
await run('update_progression_plan', { plan: planId, current_level: 30, checkpoints: [{ index: 1, done: true }] });
const exp = await run('export_build_planner', { build: ids.titan, plan: planId, convert_tree: '0_5', author: 'Lodestar' });
const plannerDir = path.join(dir, 'BuildPlanner');
fs.mkdirSync(plannerDir, { recursive: true });
await run('save_build_planner_file', { content: exp.data?.content || '{}', file_name: 'Titan.build', directory: plannerDir, confirm: true });
// The way back (docs/decisoes.md D39): the file PoB2's exporter writes for its newest tree, imported as two stages of
// one build (the same file under two names), so list_build_stages has stages to show.
const latest = await tb.call('export_build_planner', { build: ids.titan, convert_tree: 'latest' });
const stageFiles = ['Nível 40', 'Nível 80'].map((stage) => ({ name: `${stage} - Titan de exemplo.build`, text: JSON.stringify({ ...JSON.parse(latest.data?.content || '{}'), name: `${stage} - Titan de exemplo` }) }));
const staged = await tb.call('import_build', { files: stageFiles, activate: false });
if (!staged.ok) console.error(`  import_build (.build): ${staged.code} ${staged.error}`);
await run('list_build_stages', { build: staged.data?.imported?.id, level: 50 });
// What to change first (D43): a second Deadeye as the character, without its gloves and one notable, against the
// first one as the reference (the builds are named in the call; no roles are set).
const mine = await tb.call('import_build', { input: deadeyeXml, name: 'Personagem de exemplo', activate: false });
const behind = await tb.call('apply_build_changes', { build: mine.data?.build?.id, save: true, branch: 'personagem', changes: [{ type: 'unequip_item', slot: 'Gloves' }, { type: 'deallocate_passive', node: 38537 }, { type: 'set_level', level: 85 }] });
if (!behind.ok) console.error(`  apply_build_changes (personagem): ${behind.code} ${behind.error}`);
await run('rank_reference_changes', { character: mine.data?.build?.id, character_revision: behind.data?.revision?.id, reference: ids.deadeye, objective: 'damage' });
// Player notes (in the throwaway folder; the Deadeye is the active build).
await run('add_note', { scope: 'player', text: 'Joga SSF; não gosta de builds de minion' });
const buildNote = await run('add_note', { scope: 'build', text: 'Objetivo: mapas T15 com Lightning Arrow' });
await run('update_note', { id: buildNote.data?.note?.id, text: 'Objetivo: mapas T15 com Lightning Arrow; próximo passo: resistência a caos' });
await run('list_notes', {});
const spare = await tb.call('add_note', { scope: 'player', text: 'Nota de exemplo, apagada em seguida' });
await run('remove_note', { id: spare.data?.note?.id });
await copilot.shutdown();

// ---- markdown ----------------------------------------------------------------------------------------------------
function typeName(s) {
  if (!s || typeof s !== 'object') return 'any';
  if (s.enum) return s.enum.map((e) => JSON.stringify(e)).join(' \\| ');
  if (s.anyOf || s.oneOf) return (s.anyOf || s.oneOf).map(typeName).join(' \\| ');
  if (s.type === 'array') return `${typeName(s.items)}[]`;
  if (Array.isArray(s.type)) return s.type.join(' \\| ');
  return s.type || 'object';
}

/** "key: type" tree of a value, depth-limited, arrays shown by their first element. */
function shape(v, depth = 0, max = 3) {
  const pad = '  '.repeat(depth);
  if (v === null) return 'null';
  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    return depth >= max ? '[…]' : `[\n${pad}  ${shape(v[0], depth + 1, max)}\n${pad}]`;
  }
  if (typeof v === 'object') {
    const keys = Object.keys(v);
    if (!keys.length) return '{}';
    if (depth >= max) return `{ ${keys.slice(0, 8).join(', ')}${keys.length > 8 ? ', …' : ''} }`;
    return `{\n${keys.map((k) => `${pad}  ${k}: ${shape(v[k], depth + 1, max)}`).join('\n')}\n${pad}}`;
  }
  return typeof v;
}

function clipJson(v, max = 1800) {
  const text = JSON.stringify(v, null, 1);
  return text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} caracteres cortados)` : text;
}

const lines = [];
lines.push('# Ferramentas do copiloto: referência gerada');
lines.push('');
lines.push(`> Gerado por \`scripts/copilot-tools-doc.mjs\` em ${new Date().toISOString()} a partir do toolbox real`);
lines.push(`> (\`createCopilot\`), com o PoB2 ${examples.get_engine_status?.res?.data?.pob?.version || '?'} e dados de mercado ao vivo. Não edite à mão: rode o script de novo.`);
lines.push('');
lines.push('Cada ferramenta responde pelo `toolbox.call(name, args)` com `{ ok: true, data, duration_ms }` ou');
lines.push('`{ ok: false, code, error, details, duration_ms }`. Abaixo: argumentos (do `inputSchema`), a forma de `data`');
lines.push('(as chaves até três níveis; listas mostram o primeiro elemento) e um exemplo real cortado. Os exemplos usam as');
lines.push('builds de `scripts/fixtures/copilot/` (Deadeye ativa, Titan para as ferramentas de escrita).');
lines.push('');
const groups = tb.groups().filter((g) => g.tools);
lines.push('| Grupo | Ferramentas |');
lines.push('|---|---|');
for (const g of groups) lines.push(`| ${g.name} | ${tb.list({ group: g.name }).map((x) => `\`${x.name}\``).join(', ')} |`);
lines.push('');
for (const g of groups) {
  lines.push(`## Grupo \`${g.name}\``);
  lines.push('');
  for (const tool of tb.list({ group: g.name })) {
    const ex = examples[tool.name];
    lines.push(`### \`${tool.name}\``);
    lines.push('');
    lines.push(tool.description.split(/(?<=\.)\s/)[0]);
    lines.push('');
    const props = tool.inputSchema.properties || {};
    const req = new Set(tool.inputSchema.required || []);
    if (Object.keys(props).length) {
      lines.push('| Argumento | Tipo | Obrigatório | Descrição |');
      lines.push('|---|---|---|---|');
      for (const [k, s] of Object.entries(props)) lines.push(`| \`${k}\` | ${typeName(s)} | ${req.has(k) ? 'sim' : 'não'} | ${String(s.description || '').replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`);
    } else lines.push('Sem argumentos.');
    lines.push('');
    if (!ex) {
      lines.push('_Sem exemplo nesta geração._');
    } else if (!ex.res.ok) {
      lines.push(`Exemplo (\`${JSON.stringify(ex.args).slice(0, 200)}\`) falhou nesta geração: \`${ex.res.code}\` ${ex.res.error}`);
    } else {
      lines.push('Forma de `data`:');
      lines.push('');
      lines.push('```text');
      lines.push(shape(ex.res.data));
      lines.push('```');
      lines.push('');
      const shownArgs = JSON.stringify(ex.args, (k, v) => (typeof v === 'string' && v.length > 120 ? `${v.slice(0, 60)}…` : v));
      lines.push(`Exemplo real: \`${tool.name}(${shownArgs})\` em ${ex.res.duration_ms} ms`);
      lines.push('');
      lines.push('```json');
      lines.push(clipJson(ex.res.data));
      lines.push('```');
    }
    lines.push('');
  }
}
// Local paths (temporary data folder, PoB2 folder, home) never go into the public docs.
let text = lines.join('\n');
const pobDir = examples.get_engine_status?.res?.data?.pob?.path || process.env.LODESTAR_POB_PATH;
for (const [p, label] of [[path.join(dir, 'copilot'), '<userData>/copilot'], [dir, '<userData>'], [pobDir, '<pasta do PoB2>'], [os.homedir(), '<home>']]) {
  if (!p) continue;
  for (const variant of [JSON.stringify(p).slice(1, -1), p, p.replace(/\\/g, '/')]) text = text.split(variant).join(label);
}
fs.writeFileSync(outFile, `${text.replace(/\n{3,}/g, '\n\n').trimEnd()}\n`, 'utf8');
fs.rmSync(dir, { recursive: true, force: true });
const failed = Object.entries(examples).filter(([, e]) => !e.res.ok).map(([n]) => n);
console.log(`escrito: ${path.relative(ROOT, outFile)} (${tb.list().length} ferramentas${failed.length ? `; exemplos com erro: ${failed.join(', ')}` : ''})`);
