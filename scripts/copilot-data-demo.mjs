// Usage: node scripts/copilot-data-demo.mjs [--data-dir <folder>] [--pob <PoB2 folder>]
// Demo of the copilot data layers through their tools: 5 real knowledge searches (player's PoB2) and 3 real market quotes
// (poe.ninja), each with source and time. Uses LODESTAR_POB_PATH / LODESTAR_COPILOT_DATA when the flags are missing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createKnowledge } = require('../main/src/copilot/knowledge/knowledge.cjs');
const { createMarket } = require('../main/src/copilot/market/market.cjs');
const knowledgeTools = require('../main/src/copilot/tools/knowledge-tools.cjs').createTools();
const marketTools = require('../main/src/copilot/tools/market-tools.cjs').createTools();

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const dataDir = arg('--data-dir') || process.env.LODESTAR_COPILOT_DATA || fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-demo-'));
const pobPath = arg('--pob') || process.env.LODESTAR_POB_PATH;
if (!pobPath) {
  console.error('Defina LODESTAR_POB_PATH (ou --pob) com a pasta do PoB2.');
  process.exit(2);
}

const knowledge = createKnowledge({ pobPath, dataDir });
const market = createMarket({ dataDir });
const ctx = { services: { knowledge, market }, log: () => {} };
const tools = [...knowledgeTools, ...marketTools];

/** Same envelope as the toolbox: { ok, data } or { ok: false, code, error }. */
async function call(name, args) {
  const t = tools.find((x) => x.name === name);
  try {
    return { ok: true, data: await t.handler(args, ctx) };
  } catch (err) {
    return { ok: false, code: err.code || 'INTERNAL', error: err.message };
  }
}

const show = (label, r, pick) => {
  console.log(`\n### ${label}`);
  console.log(r.ok ? JSON.stringify(pick ? pick(r.data) : r.data, null, 1) : `ERRO ${r.code}: ${r.error}`);
};

console.log(`dados do copiloto em ${dataDir}`);
show('get_game_version_info', await call('get_game_version_info', {}), (d) => ({ pob_version: d.pob_version, pob_release_date: d.pob_release_date, game_version: d.game_version, index_built_at: d.index_built_at, counts: d.counts }));

const k1 = await call('search_game_knowledge', { query: 'nova glacial', limit: 3 });
show('1. search_game_knowledge "nova glacial"', k1, (d) => ({ total: d.total, results: d.results.map((r) => ({ kind: r.kind, name: r.name, name_pt: r.name_pt, source: r.source })), pob_version: d.pob_version, game_version: d.game_version, as_of: d.as_of }));
show('2. get_skill_gem "Ice Nova" (nível 20)', await call('get_skill_gem', { name: 'Ice Nova', level: 20, supports_limit: 8 }), (d) => ({ name: d.name, name_pt: d.name_pt, tags: d.tags, at_level: d.at_level, compatible_supports: d.compatible_supports, source: d.source, pob_version: d.pob_version }));
show('3. get_passive_node "Chaos Inoculation"', await call('get_passive_node', { node: 'Chaos Inoculation' }));
show('4. get_unique_item "Kaom\'s Heart"', await call('get_unique_item', { name: "Kaom's Heart" }));
show('5. search_mods "maximum life" em body_armour', await call('search_mods', { query: 'maximum life', item_tag: 'body_armour', type: 'Prefix', limit: 3 }), (d) => ({ total: d.total, results: d.results.map((r) => ({ id: r.id, text: r.text, affix: r.affix, level: r.level, source: r.source })), pob_version: d.pob_version }));

const q = (r) => ({ name: r.name, price: r.price, unit: r.unit, price_exalted: r.price_exalted, volume: r.volume, listings: r.listings, source: r.source, as_of: r.as_of, fetched_at: r.fetched_at, confidence: r.confidence, reason: r.reason });
const prices = await call('get_market_prices', { items: [{ name: 'Divine Orb' }, { name: "Kaom's Heart" }, { name: 'Sapphire Ring' }] });
show('6-8. get_market_prices Divine Orb, Kaom\'s Heart, Sapphire Ring (base: raro)', prices, (d) => ({ league: d.league, results: d.results.map(q) }));
show('conversão: 1 div em ex', await call('convert_currency', { amount: 1, from: 'div', to: 'ex' }));
