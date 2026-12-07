/**
 * Generates renderer/public/data/runeshape-rewards.json: the rewards a runeshape combination can give (league Runes of
 * Aldur), read from poe2db.tw/us/Runeshape_Combinations (data from the game files). Only rewards that poe.ninja prices
 * on its exchange pages are kept (runes, currencies, uncut gems, fluxes and sagas); skill gems, quest items, keys and
 * "random unique" rewards are left out because there is no single price for them.
 * Each reward keeps its English name, the poe.ninja category and the stack sizes seen in the combinations ("3x ...").
 *
 * Usage: node dataParser/import-poe2db-runeshape.mjs [saved-page.html]
 *   (with a file the page is read from disk instead of the site)
 */
import fs from 'node:fs';
import path from 'node:path';
import { USER_AGENT } from './user-agent.mjs';

const URL_PAGE = 'https://poe2db.tw/us/Runeshape_Combinations';
const UA = { 'User-Agent': USER_AGENT };
const OUT = path.join(import.meta.dirname, '..', 'renderer', 'public', 'data', 'runeshape-rewards.json');

const decode = (s) =>
  s
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

/** poe.ninja exchange category of a reward, from the poe2db item class (null = not priced there). */
function categoryOf(cls, name) {
  if (/\bSoulCore\b/.test(cls)) return 'Runes';
  if (/\bOmen\b/.test(cls)) return /Saga$/.test(name) ? 'Expedition' : null;
  if (/Uncut\w*GemStackable/.test(cls)) return 'UncutGems';
  if (/\bStackableCurrency\b/.test(cls)) return /Flux\b/.test(name) ? 'Expedition' : 'Currency';
  return null;
}

/** "Chaos Orb x3" → { name: 'Chaos Orb', qty: 3 }; levels only stay on gems and Thaumaturgic Flux. */
function splitReward(text, category) {
  const m = /^(.*?)\s+x(\d+)$/.exec(text);
  let name = m ? m[1] : text;
  const qty = m ? Number(m[2]) : 1;
  if (category === 'Currency') name = name.replace(/\s*\(Level \d+\)$/, '');
  return { name, qty };
}

const html = process.argv[2] ? fs.readFileSync(process.argv[2], 'utf8') : await (await fetch(URL_PAGE, { headers: UA })).text();
const CARD = /<div class="flex-grow-1 ms-2"><div class="d-flex justify-content-between"><div><span>([\s\S]*?)<\/span>\s*<span class="default small">/g;

const byName = new Map();
const skipped = new Set();
let cards = 0;
for (let m; (m = CARD.exec(html)); ) {
  cards++;
  const cls = (/<a class="([^"]*)"/.exec(m[1]) || [])[1] || '';
  const text = decode(m[1].replace(/<[^>]+>/g, ''));
  const category = categoryOf(cls, text);
  if (!category) {
    skipped.add(text);
    continue;
  }
  const { name, qty } = splitReward(text, category);
  const entry = byName.get(name) ?? { name, cat: category, qty: [] };
  if (!entry.qty.includes(qty)) entry.qty.push(qty);
  byName.set(name, entry);
}
if (!cards) throw new Error('page layout changed: no combination cards found');

const rewards = [...byName.values()].map((r) => ({ ...r, qty: [...r.qty].sort((a, b) => a - b) })).sort((a, b) => a.cat.localeCompare(b.cat) || a.name.localeCompare(b.name));
const today = new Date().toISOString().slice(0, 10);
const out = {
  _source: `poe2db.tw/us/Runeshape_Combinations (dados do jogo), lido em ${today} por dataParser/import-poe2db-runeshape.mjs. Só o que o poe.ninja cota (Runes, Currency, UncutGems, Expedition); gemas de habilidade, itens de missão, chaves e únicos aleatórios ficam de fora.`,
  league: 'Runes of Aldur',
  generated: today,
  rewards,
};
// One reward per line: small file, readable diffs.
const head = JSON.stringify({ ...out, rewards: [] }, null, 1).replace(/\[\]\n}$/, '');
const body = rewards.map((r) => '  ' + JSON.stringify(r)).join(',\n');
fs.writeFileSync(OUT, head + '[\n' + body + '\n ]\n}\n');
console.log(`${cards} cards, ${rewards.length} rewards written, ${skipped.size} left out (no poe.ninja price):`);
console.log([...skipped].sort().join(' | '));
