/**
 * Converts the Exile-UI area data (MIT, (c) 2022 Lailloken)
 * into the app's format. The source data in turn
 * derives from Path of Building and poedb (see NOTICE.md).
 *
 * Usage: node dataParser/import-exileui-data.mjs "<Exile-UI folder>"
 */
import fs from 'node:fs';
import path from 'node:path';

const src = process.argv[2];
if (!src) {
  console.error('Informe a pasta do Exile-UI.');
  process.exit(1);
}
const outDir = path.resolve('renderer/public/data');
fs.mkdirSync(outDir, { recursive: true });

const areasRaw = JSON.parse(fs.readFileSync(path.join(src, 'data/english/[leveltracker] areas 2.json'), 'utf8'));

// Official names (in English, as shown in the client) where the source abbreviates.
const NAME_OVERRIDES = {
  g1_1: 'The Riverbank',
  g1_4: 'The Grelwood',
  g1_5: 'The Red Vale',
  g1_6: 'The Grim Tangle',
  g1_7: 'Cemetery of the Eternals',
  g1_8: 'Mausoleum of the Praetor',
  g1_9: 'Tomb of the Consort',
  g1_10: 'Root Hollow',
  g1_11: 'Hunting Grounds',
  g1_14: 'Manor Ramparts',
  g2_3a: 'Halani Gates',
  g2_7: 'Titan Grotto',
  g2_12: 'The Dreadnought',
  g2_13: 'Trial of the Sekhemas',
  g3_10_airlock: 'Temple of Chaos',
  g4_8b: 'Arastas',
  g4_11_1b: 'Ngakanu',
};

const SMALL = new Set(['of', 'the', 'and', 'to', 'in']);
function titleCase(s) {
  return s
    .split(' ')
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.replace(/^(\p{L})/u, (c) => c.toUpperCase())))
    .join(' ')
    .replace(/'S\b/g, "'s");
}

/**
 * Act of each list in the source, in order: acts 1 to 4, the three old interludes (left the game, so skipped: null)
 * and the endgame (8). Check this order when the source adds acts 5 and 6.
 */
const ACT_IDS = [1, 2, 3, 4, null, null, null, 8];
const areas = [];
areasRaw.forEach((list, i) => {
  if (!ACT_IDS[i]) return;
  for (const a of list) {
    const id = a.id.toLowerCase();
    if (id.startsWith('expeditionsubarea')) continue;
    const rec = a.recommendation ? a.recommendation.split('|').map((x) => parseFloat(x)) : null;
    areas.push({
      id,
      act: ACT_IDS[i],
      name: NAME_OVERRIDES[id] || titleCase(a.name.replace(/ \((blocked|hostile)\)$/, '')),
      town: /_town$/.test(id) || undefined,
      levelMin: rec ? rec[0] : undefined,
      levelMax: rec ? rec[1] : undefined,
    });
  }
});

const header = {
  _source: 'Derivado do Exile-UI (MIT, (c) 2022 Lailloken) — dados originais de Path of Building e poedb.',
};
fs.writeFileSync(path.join(outDir, 'areas.json'), JSON.stringify({ ...header, areas }, null, 1));
console.log(`areas: ${areas.length}`);
