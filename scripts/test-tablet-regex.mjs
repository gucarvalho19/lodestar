// Usage: npm run test:tablet-regex
// Builds the text the game shows for every tablet mod on every tablet type it rolls on, runs the searches like the game does
// (each quoted term is a regex tested line by line, all terms must hit, "!" hides the item) and checks what shows up.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (/^\.\.?\//.test(spec) && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const { statLines } = await import('../renderer/src/web/stash-search/mod-regex.ts');
const { buildTabletRegex, tabletAtLeast } = await import('../renderer/src/web/stash-search/tablet-regex.ts');
const { SEARCH_LIMIT } = await import('../renderer/src/web/stash-search/regex.ts');

const root = path.resolve(import.meta.dirname, '..');
const data = JSON.parse(fs.readFileSync(path.join(root, 'renderer', 'public', 'data', 'regex', 'tablet.json'), 'utf8'));
const lines = statLines(data);
let errors = 0;
let checked = 0;
const test = (name, fn) => {
  checked++;
  try {
    fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').slice(0, 12).join('\n  ')}`);
  }
};

const IMPLICIT = {
  en: {
    abyss: 'Adds Abysses to a Map',
    breach: 'Adds an Otherworldy Breach to a Map',
    delirium: 'Adds a Mirror of Delirium to a Map',
    expedition: 'Adds a Kalguuran Expedition to a Map',
    irradiated: 'Adds Irradiated to a Map',
    overseer: 'Empowers the Map Boss of a Map',
    ritual: 'Adds Ritual Altars to a Map',
    temple: 'Adds Vaal Beacons to a Map',
  },
  pt: {
    abyss: 'Adiciona Abismos a um mapa',
    breach: 'Adiciona uma Fenda de Outro Mundo a um mapa',
    delirium: 'Adiciona um Espelho do Delírio a um mapa',
    expedition: 'Adiciona uma Expedição Kalguurana a um mapa',
    irradiated: 'Adiciona Irradiação a um mapa',
    overseer: 'Fortalece o chefe de mapa de um mapa',
    ritual: 'Adiciona Altares Ritualísticos a um mapa',
    temple: 'Adiciona Sinalizadores Vaal a um mapa',
  },
};
const UI = {
  en: { cls: 'Item Class: Tablet', rarity: { normal: 'Normal', magic: 'Magic', rare: 'Rare', unique: 'Unique' }, r: 'Rarity', ilvl: 'Item Level: 80', uses: (n) => (n === 1 ? '1 use remaining' : `${n} uses remaining`), flavour: 'Can be used in a personal Map Device to add modifiers to a Map.', corrupted: 'Corrupted' },
  pt: { cls: 'Classe do Item: Tábua', rarity: { normal: 'Normal', magic: 'Mágico', rare: 'Raro', unique: 'Único' }, r: 'Raridade', ilvl: 'Nível do Item: 80', uses: (n) => (n === 1 ? 'Resta 1 utilização' : `Restam ${n} utilizações`), flavour: 'Pode ser usada em um Dispositivo de Mapas pessoal para adicionar modificadores em um mapa.', corrupted: 'Corrompido' },
};

// The value goes in the only "#" (or the only "#%"); the other "#" is "up to 100%" or the Portuguese "1" for "a".
// The game writes the singular ("an additional Abyss") when the value is 1.
function shown(line, lang, value) {
  const text = (value === 1 ? line.alt[0]?.[lang] : undefined) ?? line[lang];
  const slot = text.split('#').length === 2 ? text.indexOf('#') : text.indexOf('#%');
  return text.replace(/#/g, (_, at) => String(at === slot ? value : text[at + 1] === '%' ? 100 : 1));
}

let nameAt = 0;
const rareName = (lang) => {
  const n = data.names[lang];
  const i = nameAt++;
  const first = n.first[i % n.first.length];
  const second = n.second[(i * 7) % n.second.length];
  return lang === 'pt' ? second + first : `${first} ${second}`;
};

// mods: [{ line, value }]
function makeItem(lang, base, rarity, mods, extra = {}) {
  const ui = UI[lang];
  const uses = extra.uses ?? 10;
  const text = [
    ui.cls,
    `${ui.r}: ${ui.rarity[rarity]}`,
    ...(rarity === 'rare' ? [rareName(lang)] : []),
    base[lang],
    ui.ilvl,
    IMPLICIT[lang][base.sub],
    ui.uses(uses),
    ...mods.map((m) => shown(m.line, lang, m.value)),
    ...(extra.corrupted ? [ui.corrupted] : []),
    ui.flavour,
  ];
  return { id: `${base.sub}:${rarity}:${mods.map((m) => m.line.key + '=' + m.value).join(',')}`, sub: base.sub, rarity, mods: new Map(mods.map((m) => [m.line.key, m.value])), lines: text };
}

const onSub = (sub) => lines.filter((l) => !l.subs.length || l.subs.includes(sub));
const valueOf = (l, high) => (high ? Math.max(1, l.max) : l.max >= 2 ? Math.max(1, Math.floor(l.max / 2)) : 1);

function stash(lang) {
  const items = [];
  for (const base of data.bases) {
    const own = onSub(base.sub);
    items.push(makeItem(lang, base, 'normal', []));
    own.forEach((l, i) => {
      const a = own[(i + 1) % own.length];
      const b = own[(i + 5) % own.length];
      items.push(makeItem(lang, base, 'rare', [{ line: l, value: valueOf(l, true) }, { line: a, value: valueOf(a, false) }, { line: b, value: valueOf(b, true) }], { uses: 1 + (i % 10), corrupted: i % 4 === 0 }));
      items.push(makeItem(lang, base, 'magic', [{ line: l, value: valueOf(l, false) }]));
    });
  }
  return items;
}

const key = (en) => {
  const l = lines.find((x) => x.en === en);
  assert.ok(l, `sem a linha "${en}" no tablet.json`);
  return l.key;
};
// Real copies (docs/EXEMPLOS_ITENS.md and the item log), as the game shows them: no headers, no ranges.
const REAL = {
  pt: [
    {
      id: 'real: Tábua Irradiada rara',
      sub: 'irradiated',
      rarity: 'rare',
      mods: new Map([
        [key('#% increased Experience gain in Map'), 15],
        [key('Monsters have #% increased Effectiveness'), 14],
        [key('#% increased Quantity of Waystones found in Map'), 40],
        [key('Map has #% increased chance to contain Strongboxes'), 83],
      ]),
      lines: ['Classe do Item: Tábua', 'Raridade: Raro', 'EmblemaCósmico', 'Tábua Irradiada', 'Nível do Item: 80', 'Adiciona Irradiação a um mapa', 'Restam 8 utilizações', 'Ganho de experiência no mapa aumentado em 15%', 'Monstros têm a efetividade aumentada em 14%', 'Quantidade de Pedras-guia encontradas no mapa aumentada em 40%', 'Mapa tem uma chance de conter caixas-forte aumentada em 83%', 'Pode ser usada em um Dispositivo de Mapas pessoal para adicionar modificadores em um mapa.'],
    },
  ],
  en: [
    { id: 'real: Delirium Tablet normal', sub: 'delirium', rarity: 'normal', mods: new Map(), lines: ['Item Class: Tablet', 'Rarity: Normal', 'Delirium Tablet', 'Item Level: 76', 'Adds a Mirror of Delirium to a Map', '10 uses remaining', 'Can be used in a personal Map Device to add modifiers to a Map.'] },
    {
      id: 'real: Unforeseen Consequences',
      sub: 'abyss',
      rarity: 'unique',
      // Same stat as the Abyss suffix, with a bigger value.
      mods: new Map([[key('Map contains # additional Abysses'), 15]]),
      lines: ['Item Class: Tablet', 'Rarity: Unique', 'Unforeseen Consequences', 'Abyss Tablet', 'Item Level: 80', 'Adds Abysses to a Map', '1 use remaining', 'Map contains 15 additional Abysses', 'Map is overrun by the Abyssal', 'The Well was naught.', 'The Precursors dug too deep.', 'The Well always had been.', 'Can be used in a personal Map Device to add modifiers to a Map.'],
    },
    {
      id: 'real: Freedom of Faith',
      sub: 'ritual',
      rarity: 'unique',
      mods: new Map(),
      lines: ['Item Class: Tablet', 'Rarity: Unique', 'Freedom of Faith', 'Ritual Tablet', 'Item Level: 81', 'Adds Ritual Altars to a Map', '5 uses remaining', 'Favours at Ritual Altars in Area costs 13% increased Tribute', 'Can Reroll Favours at Ritual Altars in your Maps twice as many times', 'When darkness comes, we pray for light.', 'When darkness is all that there is,', 'we pray for death.', 'Can be used in a personal Map Device to add modifiers to a Map.'],
    },
  ],
};

// The game: each quoted term is a case-insensitive regex tested on each line; "!" hides items where it hits.
function gameMatches(search, item) {
  return [...search.matchAll(/"([^"]*)"/g)].every(([, t]) => {
    const neg = t.startsWith('!');
    const re = new RegExp(neg ? t.slice(1) : t, 'i');
    const hit = item.lines.some((l) => re.test(l));
    return neg ? !hit : hit;
  });
}
const shownBy = (search, items) => items.filter((it) => gameMatches(search, it)).map((it) => it.id);
const expect = (items, pred) => items.filter(pred).map((it) => it.id);
const diff = (got, want) => {
  const g = new Set(got);
  const w = new Set(want);
  const extra = got.filter((x) => !w.has(x));
  const missing = want.filter((x) => !g.has(x));
  return extra.length || missing.length ? `sobrando: ${extra.slice(0, 3).join(' ; ')} (${extra.length}) | faltando: ${missing.slice(0, 3).join(' ; ')} (${missing.length})` : '';
};
const sameItems = (search, items, pred, what) => {
  const d = diff(shownBy(search, items), expect(items, pred));
  assert.equal(d, '', `${what}: ${search}\n${d}`);
};
const baseOf = (sub) => data.bases.find((b) => b.sub === sub).en;
const search = (lang, input) => buildTabletRegex({ type: '', rarity: 'any', mode: 'all', want: {}, avoid: [], ...input }, data, lang);
const hasMin = (l) => l.en.split('#').length === 2 && l.max >= 2;

const lengths = { en: [], pt: [], scoped: { en: [], pt: [] } };

for (const lang of ['en', 'pt']) {
  const items = [...stash(lang), ...REAL[lang]];

  test(`${lang}: os termos seguem as regras da busca do jogo (sem espaço no começo, sem \\+ nem {n})`, () => {
    for (const l of lines) {
      for (const min of [0, l.max]) {
        const s = search(lang, { want: { [l.key]: min } }).text;
        for (const [, t] of s.matchAll(/"([^"]*)"/g)) {
          assert.ok(!/^!? /.test(t), `começa com espaço: ${s}`);
          assert.ok(!/\\\+|\{\d/.test(t), `\\+ ou {n}: ${s}`);
        }
      }
    }
  });

  test(`${lang}: querer cada mod mostra exatamente as tábuas com ele; evitar esconde exatamente essas`, () => {
    for (const l of lines) {
      const want = search(lang, { want: { [l.key]: 0 } }).text;
      lengths[lang].push(want.length - 2);
      sameItems(want, items, (it) => it.mods.has(l.key), `querer "${l.en}"`);
      sameItems(search(lang, { avoid: [l.key] }).text, items, (it) => !it.mods.has(l.key), `evitar "${l.en}"`);
    }
  });

  test(`${lang}: com o tipo escolhido (tokens mais curtos) continua exato em cada tipo`, () => {
    for (const base of data.bases) {
      const ofType = items.filter((it) => it.sub === base.sub);
      sameItems(search(lang, { type: base.en, mode: 'any' }).text, items, (it) => it.sub === base.sub, `só o tipo ${base.en}`);
      for (const l of onSub(base.sub)) {
        const want = search(lang, { type: base.en, want: { [l.key]: 0 } }).text;
        lengths.scoped[lang].push(want.length);
        sameItems(want, items, (it) => it.sub === base.sub && it.mods.has(l.key), `${base.en} + querer "${l.en}"`);
        sameItems(search(lang, { type: base.en, avoid: [l.key] }).text, ofType, (it) => !it.mods.has(l.key), `${base.en} + evitar "${l.en}"`);
      }
    }
  });

  test(`${lang}: valor mínimo de cada mod (no máximo, acima do menor e no menor)`, () => {
    for (const l of lines.filter(hasMin)) {
      const low = valueOf(l, false);
      for (const min of [...new Set([l.max, low + 1, low])]) {
        const s = search(lang, { want: { [l.key]: min } }).text;
        sameItems(s, items, (it) => (it.mods.get(l.key) ?? -1) >= min, `"${l.en}" >= ${min}`);
        const sub = l.subs.length === 1 ? l.subs[0] : 'irradiated';
        const typed = search(lang, { type: baseOf(sub), want: { [l.key]: min } }).text;
        sameItems(typed, items, (it) => it.sub === sub && (it.mods.get(l.key) ?? -1) >= min, `${sub}: "${l.en}" >= ${min}`);
      }
    }
  });

  test(`${lang}: raridade, modo "qualquer um" e mistura de querer e evitar`, () => {
    sameItems(search(lang, { rarity: 'rare', mode: 'any' }).text, items, (it) => it.rarity === 'rare', 'só raras');
    sameItems(search(lang, { rarity: 'magic', mode: 'any' }).text, items, (it) => it.rarity === 'magic', 'só mágicas');
    sameItems(search(lang, { rarity: 'normal', mode: 'any' }).text, items, (it) => it.rarity === 'normal', 'só normais');
    for (let i = 0; i + 2 < lines.length; i += 3) {
      const [a, b, c] = [lines[i], lines[i + 1], lines[i + 2]];
      const any = search(lang, { mode: 'any', want: { [a.key]: 0, [b.key]: 0 }, avoid: [c.key] }).text;
      sameItems(any, items, (it) => (it.mods.has(a.key) || it.mods.has(b.key)) && !it.mods.has(c.key), `"${a.en}" ou "${b.en}", sem "${c.en}"`);
      const all = search(lang, { rarity: 'rare', want: { [a.key]: 0, [b.key]: 0 } }).text;
      sameItems(all, items, (it) => it.rarity === 'rare' && it.mods.has(a.key) && it.mods.has(b.key), `"${a.en}" e "${b.en}"`);
    }
  });

  test(`${lang}: evitar todos os mods cabe em ${SEARCH_LIMIT} caracteres; o que não cabe sai e é avisado`, () => {
    const r = search(lang, { avoid: lines.map((l) => l.key) });
    assert.ok(r.text.length <= SEARCH_LIMIT && !r.over, `${r.text.length}`);
    assert.ok(r.cut.length > 0, 'esperava cortar algum mod');
    const used = lines.filter((l) => !r.cut.includes(l.key));
    sameItems(r.text, items, (it) => used.every((l) => !it.mods.has(l.key)), 'evitar todos (os que couberam)');
    const many = search(lang, { type: 'Expedition Tablet', want: Object.fromEntries(onSub('expedition').map((l) => [l.key, l.max])) });
    assert.ok(many.text.length <= SEARCH_LIMIT && many.cut.length > 0, `${many.text.length} ${many.cut.length}`);
  });
}

test('pt: a tábua real (EXEMPLOS_ITENS) é achada pela busca do trade', () => {
  const item = REAL.pt[0];
  const r = search('pt', { type: 'Irradiated Tablet', rarity: 'rare', want: { [key('#% increased Experience gain in Map')]: 12, [key('#% increased Quantity of Waystones found in Map')]: 35 }, avoid: [key('Map has # additional random Modifiers')] });
  assert.ok(gameMatches(r.text, item), r.text);
  assert.ok(!gameMatches(search('pt', { want: { [key('#% increased Experience gain in Map')]: 16 } }).text, item));
});

test('número mínimo: só valores >= n, em qualquer posição da linha', () => {
  for (let n = 1; n <= 250; n++) {
    const re = new RegExp(tabletAtLeast(n) + '% x');
    const before = new RegExp(tabletAtLeast(n) + '.*x$');
    for (let v = 0; v <= 1200; v += v < 300 ? 1 : 7) {
      assert.equal(re.test(`a +${v}% x`), v >= n, `${n} ${v} ${re}`);
      assert.equal(before.test(`a ${v}% x`), v >= n, `${n} ${v} ${before}`);
    }
  }
});

const avg = (a) => (a.reduce((s, x) => s + x, 0) / a.length).toFixed(1);
test('buscas comuns ficam curtas', () => {
  const k = (en) => key(en);
  const typical = search('en', { type: 'Irradiated Tablet', rarity: 'rare', want: { [k('#% increased Rarity of Items found in Map')]: 10, [k('#% increased Pack Size in Map')]: 6, [k('#% increased Quantity of Waystones found in Map')]: 35 }, avoid: [k('Monsters have #% increased Effectiveness'), k('Unique Monsters have # additional Rare Modifiers'), k('Map has # additional random Modifiers')] });
  const typicalPt = buildTabletRegex({ type: 'Irradiated Tablet', rarity: 'rare', mode: 'all', want: { [k('#% increased Rarity of Items found in Map')]: 10, [k('#% increased Pack Size in Map')]: 6, [k('#% increased Quantity of Waystones found in Map')]: 35 }, avoid: [k('Monsters have #% increased Effectiveness'), k('Unique Monsters have # additional Rare Modifiers'), k('Map has # additional random Modifiers')] }, data, 'pt');
  console.log(`  termo médio: en ${avg(lengths.en)}, pt ${avg(lengths.pt)}; com o tipo (busca inteira): en ${avg(lengths.scoped.en)}, pt ${avg(lengths.scoped.pt)}`);
  console.log(`  exemplo en (${typical.text.length}): ${typical.text}`);
  console.log(`  exemplo pt (${typicalPt.text.length}): ${typicalPt.text}`);
  assert.ok(typical.text.length <= 100, typical.text);
  assert.ok(typicalPt.text.length <= 110, typicalPt.text);
  assert.ok(Number(avg(lengths.en)) <= 5 && Number(avg(lengths.pt)) <= 7, `${avg(lengths.en)} ${avg(lengths.pt)}`);
});

if (errors) {
  console.log(`\n${errors} de ${checked} testes falharam.`);
  process.exit(1);
}
console.log(`tablet regex: ${checked} testes OK`);
