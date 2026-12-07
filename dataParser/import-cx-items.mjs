/**
 * Generates main/src/economy/cx-items.json: base item id ("Metadata/Items/...") -> English name, for the items that can be
 * traded on the in-game Currency Exchange. The official Currency Exchange history (web.poecdn.com/api/currency-exchange/poe2)
 * names each market only by these ids, and nothing else in the app has them.
 *
 * Source: RePoE fork (https://github.com/repoe-fork/RePoE, code MIT), export of the PoE2 game files (base_items).
 * The data is GGG's; we only keep the id -> name pairs of exchange item classes. Credit in NOTICE.md.
 *
 * Usage: node dataParser/import-cx-items.mjs            (downloads base_items.min.json, about 3 MB)
 *        node dataParser/import-cx-items.mjs --file X  (reads a copy already downloaded)
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const SOURCE = 'https://repoe-fork.github.io/poe2/base_items.min.json';
const OUT = path.join(root, 'main', 'src', 'economy', 'cx-items.json');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const UA = { 'User-Agent': `Lodestar-data-import/${version}` };

/** Item classes seen on the Currency Exchange (2026-12-07: 613 items in two hours, all leagues, all of these classes). */
const CLASSES = new Set([
  'StackableCurrency',
  'Omen',
  'SoulCore',
  'Support Skill Gem',
  'UncutSkillGemStackable',
  'UncutSupportGemStackable',
  'UncutReservationGemStackable',
  'MapFragment',
  'Breachstone',
  'PinnacleKeyStackable',
  // Old pinnacle keys: no longer drop, but Standard still trades them (24 h seen on 2026-12-07).
  'PinnacleKey_OLD',
  'VaultKey',
  'AtlasCurrency',
  'IncubatorStackable',
  'Expedition2Logbooks',
]);

const fileArg = process.argv.indexOf('--file');
let text;
let modified = '';
if (fileArg > 0) {
  text = fs.readFileSync(process.argv[fileArg + 1], 'utf8');
} else {
  const res = await fetch(SOURCE, { headers: UA });
  if (!res.ok) throw new Error(`${SOURCE}: HTTP ${res.status}`);
  modified = res.headers.get('last-modified') || '';
  text = await res.text();
}
const items = JSON.parse(text);
const names = {};
for (const [id, it] of Object.entries(items)) {
  if (!id.startsWith('Metadata/Items/') || !CLASSES.has(it?.item_class)) continue;
  const name = typeof it.name === 'string' ? it.name.trim() : '';
  // "[DNT]" = "do not translate", internal items the game never shows.
  if (!name || name.startsWith('[')) continue;
  names[id] = name;
}
const count = Object.keys(names).length;
// A broken export must not erase a good table.
if (count < 500) throw new Error(`only ${count} items; base_items changed? ${path.relative(root, OUT)} was not touched.`);
const sorted = Object.fromEntries(Object.entries(names).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const out = { source: SOURCE, sourceModified: modified, generated: new Date().toISOString().slice(0, 10), names: sorted };
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
console.log(`${count} itens em ${path.relative(root, OUT)}`);
