// Adds to renderer/public/data/map-mods.json the Portuguese text of each waystone modifier ("ptPatterns" field),
// used by the waystone search when the game language is Portuguese. Usage: node dataParser/import-map-mods-pt.mjs
// Source: modifier list of the trade site (br.pathofexile.com and www.pathofexile.com). Ids are the same in both
// languages, so the Exile-UI English text is linked to the trade English text and the Portuguese comes from the same id.
// Run again on a new league/patch. Mods we cannot find stay without ptPatterns (no Portuguese token).
import fs from 'node:fs';
import path from 'node:path';
import { USER_AGENT } from './user-agent.mjs';

const root = path.resolve(import.meta.dirname, '..');
const file = path.join(root, 'renderer/public/data/map-mods.json');
const UA = { 'User-Agent': USER_AGENT };

const get = async (host) => {
  const r = await fetch(`https://${host}/api/trade2/data/stats`, { headers: UA });
  if (!r.ok) throw new Error(`${host}: HTTP ${r.status}`);
  return (await r.json()).result;
};

const flat = (groups) => new Map(groups.flatMap((g) => g.entries.map((e) => [e.id, e.text])));
const norm = (t) =>
  t
    .replace(/ㅤ/g, '')
    .toLowerCase()
    .replace(/[%+]/g, '')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/#\s*/g, '# ')
    .replace(/\s+/g, ' ')
    .trim();

/** Lines the trade site writes differently from Exile-UI (checked by hand against the English and Portuguese trade text). */
const OVERRIDE = {
  // "Monsters have #% increased Elemental Ailment Application" (the trade site writes "Monster have")
  'Monsters have # increased Elemental Ailment Application': 'Monstros têm a aplicação de afecção elemental aumentada em #%',
  // "Players have #% less Cooldown Recovery Rate": the trade only has the "more" version (+#%); "less" is -#% in the same format
  'Players have # less Cooldown Recovery Rate': 'Jogadores têm -#% de velocidade de recarga',
  // "#% less effect of Curses on Monsters"
  'less effect of Curses on Monsters': '-#% de efeito de maldições em monstros',
};

const [ptStats, enStats] = await Promise.all([get('br.pathofexile.com'), get('www.pathofexile.com')]);
const pt = flat(ptStats);
const en = flat(enStats);
const index = new Map();
for (const [id, text] of en) {
  const k = norm(text);
  if (!index.has(k)) index.set(k, []);
  index.get(k).push(id);
}

const data = JSON.parse(fs.readFileSync(file, 'utf8'));
let ok = 0;
let miss = 0;
for (const m of data.mods) {
  const out = m.patterns.map((variation) =>
    variation.map((line) => {
      if (OVERRIDE[line]) return OVERRIDE[line];
      const ids = index.get(norm(line)) ?? [];
      const texts = [...new Set(ids.map((i) => pt.get(i)).filter(Boolean))];
      return texts[0] ? texts[0].replace(/ㅤ/g, '').trim() : null;
    }),
  );
  if (out.length && out.every((v) => v.every(Boolean))) {
    m.ptPatterns = out;
    ok++;
  } else {
    delete m.ptPatterns;
    if (m.patterns.length) {
      miss++;
      console.log(`sem texto em português: ${m.id} ${JSON.stringify(m.patterns[0])}`);
    }
  }
}
data._sourcePt = 'ptPatterns: texto em português dos modificadores, do site de trade br.pathofexile.com (mesmos ids do inglês).';
fs.writeFileSync(file, JSON.stringify(data, null, 1) + '\n', 'utf8');
console.log(`${ok} modificadores com texto em português, ${miss} sem (a maioria são mods antigos que não rolam mais).`);
