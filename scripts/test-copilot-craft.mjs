// Usage: npm run test:copilot-craft  (real PoB2 part: set LODESTAR_POB_PATH to a PoB2 folder; skipped with a warning otherwise)
// Craft tools of the Copilot (main/src/copilot/craft): the generated copy of the Craft tab's engine is current, the chance
// of one step matches the engine (analytic and by simulation), the equal-weights reference, classes with no weight
// estimate, repeat-until-hit maths, cost with a fake market, what is not covered. No network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { sourceHash, generatedHash, render, OUTPUT } from './build-craft-core.mjs';

const require = createRequire(import.meta.url);
const { createCraft, ADD_ACTIONS } = require('../main/src/copilot/craft/craft.cjs');
const E = require('../main/src/copilot/craft/craft-engine.generated.cjs');
const craftTools = require('../main/src/copilot/tools/craft-tools.cjs');
const { createToolbox, DEFAULT_GROUPS } = require('../main/src/copilot/tools/registry.cjs');

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = path.join(ROOT, 'renderer', 'public', 'data', 'craft');
const classFile = (slug) => JSON.parse(fs.readFileSync(path.join(DATA, `${slug}.json`), 'utf8'));

let checked = 0;
let errors = 0;
const test = async (name, fn) => {
  checked++;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.error(`FALHOU: ${name}\n  ${err.stack || err.message}`);
  }
};
const near = (a, b, tol, msg) =>
  assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b} (tol ${tol})`);
const codes = (r) => r.warnings.map((w) => w.split(':')[0]);

/** Fake market: fixed prices in Divine, 200 Exalted per Divine. Records what was asked. */
function fakeMarket(prices = {}) {
  const calls = [];
  return {
    calls,
    getPrices: async ({ league, items }) => {
      calls.push({ league, items });
      return {
        league: league || 'Liga Teste',
        unit: 'divine',
        results: items.map((i) => {
          const p = prices[i.name];
          if (p === undefined)
            return { name: i.name, price: null, confidence: 'none', reason: 'not found' };
          return {
            name: i.name,
            price: p,
            unit: 'divine',
            price_exalted: p * 200,
            volume: 1000,
            source: 'poe.ninja',
            as_of: '2026-12-14T10:00:00Z',
            age_minutes: 12,
            confidence: 'high',
          };
        }),
      };
    },
  };
}
const PRICES = {
  'Orb of Transmutation': 0.0005,
  'Orb of Annulment': 0.25,
  'Chaos Orb': 0.02,
  'Exalted Orb': 0.005,
  'Omen of Sinistral Exaltation': 0.5,
  'Regal Orb': 0.004,
};

/** Seeded generator for the simulations (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- one source of the rules ---

await test('núcleo gerado está em dia com o motor da aba Craft', () => {
  assert.equal(generatedHash(), sourceHash(), 'rode `npm run craft:core`');
  assert.equal(
    fs.readFileSync(OUTPUT, 'utf8').replace(/\r\n/g, '\n'),
    render(),
    'o arquivo gerado foi editado à mão ou está velho: rode `npm run craft:core`',
  );
});

await test('núcleo gerado expõe a API do motor e não puxa o Electron', () => {
  for (const k of [
    'poolGroups',
    'apply',
    'whyNot',
    'tierMap',
    'tierOf',
    'sideMax',
    'rareCap',
    'CURRENCIES',
    'OMENS',
    'essenceMaterials',
    'boneMaterials',
    'genericText',
    'sideOf',
  ])
    assert.ok(E[k], k);
  for (const f of [
    'craft/craft.cjs',
    'craft/craft-engine.generated.cjs',
    'tools/craft-tools.cjs',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, 'main', 'src', 'copilot', f), 'utf8');
    const code = src
      .split('\n')
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .join('\n');
    assert.ok(!/require\(['"]electron['"]\)/.test(code), f);
  }
});

await test('grupo craft: três ferramentas, no toolbox padrão', () => {
  const tools = craftTools.createTools({});
  assert.deepEqual(
    tools.map((t) => t.name),
    ['get_craft_pool', 'list_craft_materials', 'estimate_craft_step'],
  );
  assert.ok(DEFAULT_GROUPS.includes('craft'));
  const tb = createToolbox({ groups: ['craft'], services: { craft: createCraft({}) } });
  assert.equal(tb.list().length, 3);
  for (const t of tools)
    assert.ok(t.description.length > 80 && t.inputSchema.additionalProperties === false, t.name);
  assert.ok(/estimate/i.test(tools[2].description) && /weights_source/.test(tools[2].description));
});

// --- pool ---

const craft = createCraft({ market: fakeMarket(PRICES) });

await test('pool: vida num anel com Transmutation bate com o motor', () => {
  const data = classFile('Rings');
  const item = {
    slug: 'Rings',
    base: data.bases[0],
    ilvl: 82,
    rarity: 'normal',
    mods: [],
    sockets: 0,
    socketed: [],
    cap: E.rareCap(data),
  };
  const want = E.poolGroups(item, data, { minLvl: 0, rarity: 'magic' }).groups.find(
    (g) => g.fam === 'IncreasedLife',
  ).chance;
  const r = craft.pool({
    item_class: 'Rings',
    item_level: 82,
    action: 'transmute',
    query: 'maximum life',
  });
  assert.equal(r.total, 1);
  const m = r.modifiers[0];
  assert.equal(m.family, 'IncreasedLife');
  assert.equal(m.side, 'prefix');
  near(m.chance_pct, want * 100, 0.001);
  near(m.chance_pct, 5.108, 0.001, 'valor medido na avaliação');
  assert.equal(m.tiers.length, 8);
  assert.equal(m.tiers[0].tier, 1);
  near(
    m.tiers.reduce((s, t) => s + t.chance_pct, 0),
    m.chance_pct,
    0.01,
  );
  assert.equal(r.eligible_tiers, 203);
});

await test('pool: soma 100%, paginação e filtro por lado', () => {
  const all = craft.pool({ item_class: 'Rings', action: 'transmute', limit: 50 });
  assert.equal(all.modifiers.length, all.eligible_modifiers);
  near(
    all.modifiers.reduce((s, m) => s + m.chance_pct, 0),
    100,
    0.05,
  );
  near(
    all.modifiers.reduce((s, m) => s + m.chance_uniform_pct, 0),
    100,
    0.05,
  );
  assert.ok(all.modifiers[0].chance_pct >= all.modifiers[1].chance_pct);
  assert.equal(all.modifiers[0].tiers, undefined, 'sem tiers numa lista longa');
  const page = craft.pool({ item_class: 'Rings', action: 'transmute', limit: 5, offset: 5 });
  assert.deepEqual(
    page.modifiers.map((m) => m.family),
    all.modifiers.slice(5, 10).map((m) => m.family),
  );
  const suf = craft.pool({ item_class: 'Rings', action: 'transmute', side: 'suffix', limit: 50 });
  assert.ok(suf.modifiers.length > 0 && suf.modifiers.every((m) => m.side === 'suffix'));
});

await test('pool: toda resposta diz a fonte dos pesos e avisa que é estimativa', () => {
  const r = craft.pool({ item_class: 'Rings', action: 'transmute' });
  assert.equal(r.weights_kind, 'community_estimate');
  assert.match(r.weights_source, /poe2db\.tw, community estimate \(data of \d{4}-\d{2}-\d{2}\)/);
  assert.deepEqual(codes(r), ['WEIGHTS_ARE_ESTIMATES']);
  assert.match(r.as_of, /^\d{4}-\d{2}-\d{2}$/);
  // The source as a sentence for the model and as a fixed id: the screen writes it in the interface language.
  assert.deepEqual([r.source, r.source_id], ['Lodestar craft data (poe2db.tw) and Craft simulator rules', 'lodestar_craft']);
  assert.ok(r.assumptions.some((a) => /not verified in game/.test(a)));
});

await test('classe sem peso estimado: diz que o cálculo é uniforme', () => {
  const r = craft.pool({ item_class: 'Claws', action: 'transmute', limit: 50 });
  assert.equal(r.weights_kind, 'uniform');
  assert.match(r.weights_source, /^none: poe2db\.tw has no weight estimate/);
  assert.deepEqual(codes(r), ['NO_WEIGHT_DATA']);
  assert.match(r.warnings[0], /uniform/);
  assert.equal(
    r.modifiers[0].chance_uniform_pct,
    undefined,
    'sem segunda coluna quando tudo já é uniforme',
  );
  // Uniform: the chance of a family is its eligible tiers over all eligible tiers.
  for (const m of r.modifiers.slice(0, 5))
    near(m.chance_pct, (m.tiers_eligible / r.eligible_tiers) * 100, 0.01, m.family);
});

await test('referência uniforme: tiers elegíveis da família sobre o total', () => {
  const r = craft.pool({ item_class: 'Rings', action: 'transmute', limit: 50 });
  for (const m of r.modifiers)
    near(m.chance_uniform_pct, (m.tiers_eligible / r.eligible_tiers) * 100, 0.01, m.family);
  const life = r.modifiers.find((m) => m.family === 'IncreasedLife');
  near(life.chance_uniform_pct, 3.941, 0.001);
});

await test('pool: nível do item e orbe maior cortam tiers', () => {
  const low = craft.pool({
    item_class: 'Rings',
    item_level: 20,
    action: 'transmute',
    query: 'IncreasedLife',
  });
  assert.equal(low.modifiers[0].tiers_eligible, 3);
  assert.equal(low.modifiers[0].best_tier_eligible, 6);
  const greater = craft.pool({
    item_class: 'Rings',
    item_level: 82,
    action: 'exalt',
    currency_tier: 'greater',
    query: 'IncreasedLife',
  });
  assert.equal(greater.currency, 'Greater Exalted Orb');
  assert.equal(greater.min_modifier_level, 35);
  assert.ok(greater.modifiers[0].tiers.every((t) => t.required_level >= 35));
  const byName = craft.pool({
    item_class: 'Rings',
    action: 'Perfect Exalted Orb',
    query: 'IncreasedLife',
  });
  assert.equal(byName.currency, 'Perfect Exalted Orb');
});

await test('pool: mod no item bloqueia a família e ocupa o lado', () => {
  const r = craft.pool({
    item_class: 'Rings',
    action: 'exalt',
    item: { mods: [{ mod: 'maximum life' }] },
    limit: 50,
  });
  assert.ok(!r.modifiers.some((m) => m.family === 'IncreasedLife'));
  assert.deepEqual(r.item, {
    rarity: 'rare',
    prefixes: 1,
    suffixes: 0,
    prefix_slots: 3,
    suffix_slots: 3,
  });
  const full = craft.pool({
    item_class: 'Rings',
    action: 'exalt',
    item: { prefixes: 3 },
    limit: 50,
  });
  assert.ok(full.modifiers.every((m) => m.side === 'suffix'));
  near(
    full.modifiers.reduce((s, m) => s + m.chance_pct, 0),
    100,
    0.05,
  );
});

await test('pool: presságio de lado', () => {
  const r = craft.pool({
    item_class: 'Rings',
    action: 'exalt',
    omens: ['Omen of Sinistral Exaltation'],
    limit: 50,
  });
  assert.ok(r.modifiers.every((m) => m.side === 'prefix'));
  assert.deepEqual(r.omens, ['Omen of Sinistral Exaltation']);
  const short = craft.pool({
    item_class: 'Rings',
    action: 'exalt',
    omens: ['dextral exaltation'],
    limit: 50,
  });
  assert.ok(short.modifiers.every((m) => m.side === 'suffix'));
});

await test('classe: por id, nome, português, singular, base e atributo', () => {
  const slug = (a) => craft.pool({ action: 'transmute', limit: 1, ...a }).item_class;
  assert.equal(slug({ item_class: 'Rings' }), 'Rings');
  assert.equal(slug({ item_class: 'ring' }), 'Rings');
  assert.equal(slug({ item_class: 'anéis' }), 'Rings');
  assert.equal(slug({ item_class: 'Body_Armours_str' }), 'Body_Armours_str');
  assert.equal(slug({ item_class: 'helmets', attribute: 'str_dex' }), 'Helmets_str_dex');
  assert.equal(slug({ item_class: 'helmets int' }), 'Helmets_int');
  const byBase = craft.pool({ base: 'Sapphire Ring', action: 'transmute', limit: 1 });
  assert.equal(byBase.item_class, 'Rings');
  assert.equal(byBase.base, 'Sapphire Ring');
  assert.equal(byBase.base_assumed, undefined);
  assert.throws(
    () => slug({ item_class: 'helmets' }),
    (e) => e.code === 'INVALID_ARGS' && e.details.options.length === 6,
  );
  assert.throws(
    () => slug({ item_class: 'spaceships' }),
    (e) => e.code === 'NOT_FOUND' && e.details.classes.length === 60,
  );
  assert.throws(
    () => slug({ base: 'Anel Inexistente' }),
    (e) => e.code === 'NOT_FOUND',
  );
  assert.throws(
    () => slug({}),
    (e) => e.code === 'INVALID_ARGS',
  );
});

// --- one step ---

await test('passo: chance, um em N e referência uniforme', async () => {
  const r = await craft.step({
    item_class: 'Rings',
    item_level: 82,
    action: 'transmute',
    target: { mod: 'vida máxima' },
  });
  assert.equal(r.target.family, 'IncreasedLife');
  near(r.chance_pct, 5.108, 0.001);
  near(r.one_in, 19.6, 0.05);
  near(r.chance_uniform_pct, 3.941, 0.001);
  near(r.one_in_uniform, 25.4, 0.05);
  assert.equal(r.repeat_until_hit, undefined);
  assert.equal(r.weights_kind, 'community_estimate');
  assert.ok(codes(r).includes('WEIGHTS_ARE_ESTIMATES'));
  assert.deepEqual(r.pob2_check, { status: 'unavailable' });
});

await test('passo: chance analítica bate com a simulação pelo motor', async () => {
  const data = classFile('Amulets');
  const r = await craft.step({
    item_class: 'Amulets',
    item_level: 82,
    action: 'transmute',
    target: { mod: 'IncreasedLife' },
    prices: false,
  });
  const mat = E.CURRENCIES.find((c) => c.id === 'transmute');
  const base = data.bases.find((b) => b.name === r.base);
  const rnd = rng(20261214);
  let hits = 0;
  const N = 40000;
  for (let i = 0; i < N; i++) {
    const item = {
      slug: 'Amulets',
      base,
      ilvl: 82,
      rarity: 'normal',
      mods: [],
      sockets: 0,
      socketed: [],
      cap: E.rareCap(data),
    };
    const out = E.apply(item, data, mat, [], rnd);
    assert.ok(out.ok);
    if (out.item.mods.some((m) => m.row.fam === 'IncreasedLife')) hits++;
  }
  near((hits / N) * 100, r.chance_pct, 0.45, 'simulado vs analítico');
});

await test('passo: Chaos é a média sobre o mod removido e bate com a simulação', async () => {
  const data = classFile('Rings');
  const named = [
    'FireResistance',
    'ColdResistance',
    'LightningResistance',
    'IncreasedMana',
    'IncreasedAccuracy',
    'ItemFoundRarityIncreasePrefix',
  ];
  const rows = named.map(
    (f) => data.mods.filter((m) => m.fam === f && m.lvl <= 82).sort((a, b) => b.lvl - a.lvl)[0],
  );
  assert.ok(rows.every(Boolean), 'famílias do teste existem nos dados');
  assert.deepEqual(rows.map((x) => x.gen).sort(), [1, 1, 1, 2, 2, 2]);
  const r = await craft.step({
    item_class: 'Rings',
    item_level: 82,
    action: 'chaos',
    item: { mods: named.map((mod) => ({ mod })) },
    target: { mod: 'IncreasedLife' },
    repeat: 'until_hit',
    prices: false,
  });
  // Life is a prefix: it can only come when the Chaos Orb removed one of the three prefixes.
  assert.ok(r.chance_pct > 3 && r.chance_pct < 12, String(r.chance_pct));
  const mat = E.CURRENCIES.find((c) => c.id === 'chaos');
  const rnd = rng(7);
  let hits = 0;
  const N = 40000;
  for (let i = 0; i < N; i++) {
    const item = {
      slug: 'Rings',
      base: data.bases[0],
      ilvl: 82,
      rarity: 'rare',
      mods: rows.map((row, j) => ({
        uid: j + 1,
        row,
        vals: [],
        src: 'explicit',
        fractured: false,
      })),
      sockets: 0,
      socketed: [],
      cap: 3,
    };
    const out = E.apply(item, data, mat, [], rnd);
    assert.ok(out.ok);
    if (out.item.mods.some((m) => m.row.fam === 'IncreasedLife')) hits++;
  }
  near((hits / N) * 100, r.chance_pct, 0.5, 'simulado vs analítico');
  assert.equal(r.repeat_until_hit.supported, true);
  assert.equal(r.repeat_until_hit.approximate, true);
  assert.ok(r.assumptions.some((a) => /approximation/.test(a)));
  // Dextral Erasure removes a suffix, so a prefix can never come.
  const dex = await craft.step({
    item_class: 'Rings',
    action: 'chaos',
    omens: ['Omen of Dextral Erasure'],
    item: { mods: named.map((mod) => ({ mod })) },
    target: { mod: 'IncreasedLife' },
    prices: false,
  });
  assert.equal(dex.chance_pct, 0);
  assert.ok(dex.why_zero);
  const sin = await craft.step({
    item_class: 'Rings',
    action: 'chaos',
    omens: ['Omen of Sinistral Erasure'],
    item: { mods: named.map((mod) => ({ mod })) },
    target: { mod: 'IncreasedLife' },
    prices: false,
  });
  near(sin.chance_pct, r.chance_pct * 2, 0.01, 'só prefixos removidos dobra a chance');
});

await test('passo: tier mínimo e motivos de chance zero', async () => {
  const all = await craft.step({
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'IncreasedLife' },
    prices: false,
  });
  const top = await craft.step({
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'IncreasedLife', min_tier: 2 },
    prices: false,
  });
  assert.equal(top.target.tiers.length, 2);
  near(top.chance_pct, (all.chance_pct * 2) / 8, 0.002);
  const low = await craft.step({
    item_class: 'Rings',
    item_level: 20,
    action: 'transmute',
    target: { mod: 'IncreasedLife', min_tier: 2 },
    prices: false,
  });
  assert.equal(low.chance_pct, 0);
  assert.match(low.why_zero, /item level 46/);
  assert.equal(low.one_in, undefined);
  const has = await craft.step({
    item_class: 'Rings',
    action: 'exalt',
    item: { mods: [{ mod: 'IncreasedLife' }] },
    target: { mod: 'IncreasedLife' },
    prices: false,
  });
  assert.equal(has.chance_pct, 0);
  assert.match(has.why_zero, /already has/);
  await assert.rejects(
    craft.step({
      item_class: 'Rings',
      action: 'transmute',
      target: { mod: 'IncreasedLife', min_tier: 0 },
    }),
    (e) => e.code === 'INVALID_ARGS',
  );
});

await test('alvo: ambíguo lista candidatos, texto justo desempata, desconhecido não acha', async () => {
  await assert.rejects(
    craft.step({ item_class: 'Rings', action: 'transmute', target: { mod: 'resistance' } }),
    (e) =>
      e.code === 'INVALID_ARGS' &&
      e.details.candidates.length >= 3 &&
      e.details.candidates.every((c) => c.family && c.text),
  );
  const life = await craft.step({
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'maximum life' },
    prices: false,
  });
  assert.equal(life.target.family, 'IncreasedLife');
  await assert.rejects(
    craft.step({ item_class: 'Rings', action: 'transmute', target: { mod: 'life' } }),
    (e) => e.code === 'INVALID_ARGS',
  );
  await assert.rejects(
    craft.step({ item_class: 'Rings', action: 'transmute', target: { mod: 'teleportation' } }),
    (e) => e.code === 'NOT_FOUND',
  );
  await assert.rejects(
    craft.step({ item_class: 'Claws', action: 'transmute', target: { mod: 'IncreasedLife' } }),
    (e) => e.code === 'NOT_FOUND',
  );
  await assert.rejects(
    craft.step({ item_class: 'Rings', action: 'transmute' }),
    (e) => e.code === 'INVALID_ARGS',
  );
});

await test('regras do motor: moeda que não cabe no item é recusada com o motivo', async () => {
  await assert.rejects(
    craft.step({
      item_class: 'Rings',
      action: 'transmute',
      item: { rarity: 'rare' },
      target: { mod: 'IncreasedLife' },
    }),
    (e) => e.code === 'INVALID_ARGS' && e.details.rule === 'craft.err.needNormal',
  );
  await assert.rejects(
    craft.step({
      item_class: 'Rings',
      action: 'exalt',
      item: { prefixes: 3, suffixes: 3 },
      target: { mod: 'IncreasedLife' },
    }),
    (e) => e.code === 'INVALID_ARGS' && /open modifier slot/.test(e.message),
  );
  await assert.rejects(
    craft.step({
      item_class: 'Rings',
      action: 'exalt',
      omens: ['Omen of Sinistral Exaltation'],
      item: { prefixes: 3 },
      target: { mod: 'IncreasedLife' },
    }),
    (e) => e.details.rule === 'craft.err.noPrefix',
  );
  await assert.rejects(
    craft.step({
      item_class: 'Rings',
      action: 'exalt',
      item: { prefixes: 4 },
      target: { mod: 'IncreasedLife' },
    }),
    (e) => e.code === 'INVALID_ARGS' && /at most 3/.test(e.message),
  );
  await assert.rejects(
    craft.step({
      item_class: 'Rings',
      action: 'augment',
      item: { rarity: 'magic', prefixes: 1, suffixes: 1 },
      target: { mod: 'IncreasedLife' },
    }),
    (e) => e.code === 'INVALID_ARGS',
  );
});

await test('o que a ferramenta não cobre responde NOT_MODELED, sem número', async () => {
  for (const action of [
    'vaal',
    'Vaal Orb',
    'alchemy',
    'annul',
    'desecrate',
    'essence',
    'Orb of Chance',
    'recombinator',
  ]) {
    await assert.rejects(
      craft.step({ item_class: 'Rings', action, target: { mod: 'IncreasedLife' } }),
      (e) =>
        e.code === 'NOT_MODELED' &&
        /do not estimate/.test(e.message) &&
        e.details.not_covered.length > 3,
      action,
    );
  }
  assert.throws(
    () => craft.pool({ item_class: 'Rings', action: 'vaal' }),
    (e) => e.code === 'NOT_MODELED',
  );
  await assert.rejects(
    craft.step({
      item_class: 'Rings',
      action: 'exalt',
      omens: ['Omen of Greater Exaltation'],
      target: { mod: 'IncreasedLife' },
    }),
    (e) => e.code === 'NOT_MODELED',
  );
  await assert.rejects(
    craft.step({
      item_class: 'Rings',
      action: 'exalt',
      omens: ['Omen of Whittling'],
      target: { mod: 'IncreasedLife' },
    }),
    (e) => e.code === 'INVALID_ARGS',
  );
  await assert.rejects(
    craft.step({
      item_class: 'Rings',
      action: 'exalt',
      omens: ['Omen of Nothing'],
      target: { mod: 'IncreasedLife' },
    }),
    (e) => e.code === 'NOT_FOUND',
  );
  assert.deepEqual(ADD_ACTIONS, ['transmute', 'augment', 'regal', 'exalt', 'chaos']);
});

// --- repeating and cost ---

await test('repetir até acertar: média 1/p, mediana e percentil 90', async () => {
  const r = await craft.step({
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'IncreasedLife' },
    repeat: 'until_hit',
  });
  const p = r.chance_pct / 100;
  const a = r.repeat_until_hit.attempts;
  near(a.mean, 1 / p, 0.02);
  assert.equal(a.median, Math.ceil(Math.log(0.5) / Math.log(1 - p)));
  assert.equal(a.p90, Math.ceil(Math.log(0.1) / Math.log(1 - p)));
  assert.deepEqual(a, { mean: 19.58, median: 14, p90: 44 });
  assert.deepEqual(r.repeat_until_hit.attempts_uniform, { mean: 25.38, median: 18, p90: 58 });
  // The definitions hold: P(hit within median) >= 50%, within p90 >= 90%, and one attempt less is below.
  assert.ok(1 - (1 - p) ** a.median >= 0.5 && 1 - (1 - p) ** (a.median - 1) < 0.5);
  assert.ok(1 - (1 - p) ** a.p90 >= 0.9 && 1 - (1 - p) ** (a.p90 - 1) < 0.9);
});

await test('custo: uma tentativa e insistir, em Divine e Exalted, com fonte e data', async () => {
  const market = fakeMarket(PRICES);
  const c = createCraft({ market });
  const r = await c.step({
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'IncreasedLife' },
    repeat: 'until_hit',
    league: 'Minha Liga',
  });
  assert.equal(market.calls.length, 1);
  assert.equal(market.calls[0].league, 'Minha Liga');
  assert.deepEqual(market.calls[0].items, [
    { name: 'Orb of Transmutation', rarity: 'currency', category: 'Currency' },
  ]);
  assert.deepEqual(r.attempt, {
    materials: [{ name: 'Orb of Transmutation', quantity: 1 }],
    cost: { divine: 0.0005, exalted: 0.1 },
  });
  const rep = r.repeat_until_hit;
  near(rep.cost.mean.divine, 19.58 * 0.0005, 1e-5);
  near(rep.cost.mean.exalted, 19.58 * 0.1, 0.002);
  near(rep.cost.median.exalted, 1.4, 1e-9);
  near(rep.cost.p90.exalted, 4.4, 1e-9);
  near(rep.cost_uniform.mean.exalted, 25.38 * 0.1, 0.002);
  assert.deepEqual(rep.materials_mean, [{ name: 'Orb of Transmutation', quantity: 19.58 }]);
  assert.equal(rep.bases_included, false);
  assert.equal(rep.bases_needed_mean, 19.58);
  assert.equal(r.league, 'Minha Liga');
  assert.deepEqual(r.prices, [
    {
      name: 'Orb of Transmutation',
      price: 0.0005,
      unit: 'divine',
      price_exalted: 0.1,
      source: 'poe.ninja',
      as_of: '2026-12-14T10:00:00Z',
      age_minutes: 12,
      confidence: 'high',
    },
  ]);
});

await test('custo: preço da base dado pelo jogador e desfazer com Annulment', async () => {
  const c = createCraft({ market: fakeMarket(PRICES) });
  const withBase = await c.step({
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'IncreasedLife' },
    repeat: 'until_hit',
    base_price_exalted: 1,
  });
  assert.equal(withBase.repeat_until_hit.bases_included, true);
  near(withBase.repeat_until_hit.cost.mean.exalted, 19.58 * (0.1 + 1), 0.02);
  const ann = await c.step({
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'IncreasedLife' },
    repeat: 'until_hit',
    reset: 'annulment',
  });
  const rep = ann.repeat_until_hit;
  assert.equal(rep.reset, 'annulment');
  assert.deepEqual(rep.materials_mean, [
    { name: 'Orb of Transmutation', quantity: 19.58 },
    { name: 'Orb of Annulment', quantity: 18.58 },
  ]);
  near(rep.cost.mean.divine, 19.58 * 0.0005 + 18.58 * 0.25, 1e-3);
  near(rep.cost.median.divine, 14 * 0.0005 + 13 * 0.25, 1e-3);
  assert.equal(rep.bases_included, undefined);
  assert.ok(ann.assumptions.some((a) => /Orb of Annulment/.test(a)));
  assert.equal(ann.prices.length, 2);
});

await test('custo: presságio entra na tentativa; sem preço não inventa', async () => {
  const c = createCraft({ market: fakeMarket(PRICES) });
  const r = await c.step({
    item_class: 'Rings',
    action: 'exalt',
    omens: ['Omen of Sinistral Exaltation'],
    target: { mod: 'IncreasedLife' },
  });
  near(r.attempt.cost.divine, 0.505, 1e-9);
  assert.deepEqual(
    r.attempt.materials.map((m) => m.name),
    ['Exalted Orb', 'Omen of Sinistral Exaltation'],
  );
  const none = createCraft({ market: fakeMarket({}) });
  const u = await none.step({
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'IncreasedLife' },
    repeat: 'until_hit',
  });
  assert.equal(u.attempt.cost, null);
  assert.equal(u.repeat_until_hit.cost, null);
  assert.deepEqual(u.repeat_until_hit.attempts, { mean: 19.58, median: 14, p90: 44 });
  assert.ok(codes(u).includes('UNPRICED'));
  const off = await createCraft({}).step({
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'IncreasedLife' },
  });
  assert.equal(off.attempt.cost, null);
  assert.ok(codes(off).includes('NO_MARKET'));
  const broken = createCraft({ market: { getPrices: async () => { throw Object.assign(new Error('fora do ar'), { code: 'UNAVAILABLE' }); } } }); // prettier-ignore
  const b = await broken.step({
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'IncreasedLife' },
  });
  assert.equal(b.attempt.cost, null);
  assert.ok(codes(b).includes('MARKET_ERROR'));
  near(b.chance_pct, 5.108, 0.001, 'a chance não depende do mercado');
});

await test('repetir: Exalted, Regal e Augmentation só dão a chance de um uso', async () => {
  const c = createCraft({ market: fakeMarket(PRICES) });
  for (const [action, item] of [
    ['exalt', undefined],
    ['regal', { mods: [{ mod: 'FireResistance' }] }],
    ['augment', { mods: [{ mod: 'FireResistance' }] }],
  ]) {
    const r = await c.step({
      item_class: 'Rings',
      action,
      item,
      target: { mod: 'IncreasedLife' },
      repeat: 'until_hit',
    });
    assert.equal(r.repeat_until_hit.supported, false, action);
    assert.ok(r.repeat_until_hit.reason.length > 40);
    assert.equal(r.repeat_until_hit.attempts, undefined);
    assert.ok(r.chance_pct > 0);
  }
});

// --- materials ---

await test('materiais: moedas e presságios com preço e cobertura', async () => {
  const c = createCraft({ market: fakeMarket(PRICES) });
  const cur = await c.materials({ kind: 'currency' });
  assert.equal(cur.total, E.CURRENCIES.length);
  const tr = cur.materials.find((m) => m.name === 'Orb of Transmutation');
  assert.deepEqual(tr.chance_tools, { covered: true, action: 'transmute' });
  assert.equal(tr.price.price, 0.0005);
  assert.equal(tr.price.source, 'poe.ninja');
  assert.deepEqual(cur.materials.find((m) => m.name === 'Greater Exalted Orb').chance_tools, {
    covered: true,
    action: 'exalt',
    currency_tier: 'greater',
  });
  assert.equal(cur.materials.find((m) => m.name === 'Divine Orb').chance_tools.covered, false);
  assert.equal(cur.materials.find((m) => m.name === 'Divine Orb').price.price, null);
  assert.ok(
    cur.not_covered.some((x) => /Vaal/.test(x)) && /do not estimate/.test(cur.not_covered_note),
  );
  assert.equal(cur.source_id, 'lodestar_craft_rules');
  const om = await c.materials({ kind: 'omen', prices: false });
  assert.equal(om.total, E.OMENS.length);
  assert.ok(om.materials.every((m) => m.effect && m.used_with && m.price === undefined));
  assert.equal(om.materials.find((m) => m.name === 'Omen of Whittling').chance_tools.covered, true);
  assert.equal(
    om.materials.find((m) => m.name === 'Omen of Greater Exaltation').chance_tools.covered,
    false,
  );
  const q = await c.materials({ kind: 'omen', query: 'erasure', prices: false });
  assert.equal(q.total, 2);
});

await test('materiais: essências e ossos dependem da classe', async () => {
  const c = createCraft({});
  const es = await c.materials({ kind: 'essence', item_class: 'Rings', prices: false });
  assert.equal(es.source_id, 'lodestar_craft_materials');
  assert.ok(es.total > 5);
  assert.ok(es.materials.every((m) => m.guaranteed_modifier && m.chance_tools.covered === false));
  assert.equal(es.item_class, 'Rings');
  const bones = await c.materials({ kind: 'bone', item_class: 'Rings', prices: false });
  assert.ok(
    bones.total >= 1 &&
      bones.materials.every((m) => /weights of desecrated/.test(m.chance_tools.note)),
  );
  await assert.rejects(c.materials({ kind: 'essence' }), (e) => e.code === 'INVALID_ARGS');
  const page = await c.materials({
    kind: 'essence',
    item_class: 'Rings',
    prices: false,
    limit: 3,
    offset: 2,
  });
  assert.deepEqual(
    page.materials.map((m) => m.name),
    es.materials.slice(2, 5).map((m) => m.name),
  );
});

// --- PoB2 comparison ---

/** Fake knowledge with item mods as the real index has them. */
const fakeKnowledge = (texts) => {
  const state = {
    program: { path: 'x' },
    info: { pob_version: '9.9.9' },
    entries: texts.map(([type, level, text], i) => ({
      k: 'mod',
      id: `m${i}`,
      d: { source: 'item', type, level, text },
    })),
  };
  return { ensure: () => state };
};

await test('PoB2: avisa quando o valor do tier diverge, cala quando bate ou não acha', async () => {
  const c = createCraft({
    knowledge: fakeKnowledge([
      ['Prefix', 54, '+(120-139) to maximum Life'], // differs from the craft data (100—119)
      ['Prefix', 46, '+(85-99) to maximum Life'], // same numbers, other dash
      ['Suffix', 46, '+(85-99) to maximum Life'], // other side: not compared
    ]),
  });
  const r = await c.step({
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'IncreasedLife' },
    prices: false,
  });
  assert.equal(r.pob2_check.pob_version, '9.9.9');
  assert.equal(r.pob2_check.tiers_compared, 2);
  assert.deepEqual(r.pob2_check.tiers_differing, [
    {
      tier: 1,
      required_level: 54,
      craft_data: '+(100—119) to maximum Life',
      pob2: '+(120-139) to maximum Life',
    },
  ]);
  assert.ok(codes(r).includes('TIER_VALUES_DIFFER_FROM_POB2'));
  const same = await c.step({
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'IncreasedLife', min_tier: 2 },
    prices: false,
  });
  assert.equal(same.pob2_check.tiers_differing.length, 1);
  const ok = await createCraft({
    knowledge: fakeKnowledge([['Prefix', 46, '+(85-99) to maximum Life']]),
  }).step({
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'IncreasedLife' },
    prices: false,
  });
  assert.deepEqual(ok.pob2_check.tiers_differing, []);
  assert.ok(!codes(ok).includes('TIER_VALUES_DIFFER_FROM_POB2'));
  const boom = await createCraft({ knowledge: { ensure: () => { throw new Error('sem PoB2'); } } }).step({ item_class: 'Rings', action: 'transmute', target: { mod: 'IncreasedLife' }, prices: false }); // prettier-ignore
  assert.deepEqual(boom.pob2_check, { status: 'unavailable' });
  near(boom.chance_pct, 5.108, 0.001);
});

// --- service edges ---

await test('serviço: dados ausentes e núcleo ausente falham com UNAVAILABLE', async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-craft-'));
  try {
    const c = createCraft({ dataDirs: [empty] });
    assert.throws(
      () => c.pool({ item_class: 'Rings', action: 'transmute' }),
      (e) => e.code === 'UNAVAILABLE',
    );
    assert.equal(c.status().available, false);
    const noCore = createCraft({ engineFile: path.join(empty, 'nao-existe.cjs') });
    assert.throws(
      () => noCore.pool({ item_class: 'Rings', action: 'transmute' }),
      (e) => e.code === 'UNAVAILABLE' && e.details.hint === 'npm run craft:core',
    );
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
  const st = createCraft({}).status();
  assert.equal(st.available, true);
  assert.equal(st.classes, 60);
  assert.equal(st.rules_in_sync, true);
});

await test('todas as 60 classes: pool de Transmutation soma 100% e diz a fonte dos pesos', () => {
  const c = createCraft({});
  let uniform = 0;
  for (const cls of c.classes()) {
    const r = c.pool({ item_class: cls.item_class, action: 'transmute', limit: 50 });
    assert.ok(r.eligible_modifiers > 0, cls.item_class);
    assert.ok(r.weights_source && r.warnings.length >= 1, cls.item_class);
    if (r.total <= 50)
      near(
        r.modifiers.reduce((s, m) => s + m.chance_pct, 0),
        100,
        0.1,
        cls.item_class,
      );
    if (r.weights_kind === 'uniform') uniform++;
  }
  assert.equal(uniform, 17, 'classes sem peso estimado (avaliação: 17 de 60)');
});

await test('ferramentas pelo toolbox: esquema valida e o erro chega com código', async () => {
  const tb = createToolbox({
    groups: ['craft'],
    services: { craft: createCraft({ market: fakeMarket(PRICES) }) },
  });
  const ok = await tb.call('estimate_craft_step', {
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'maximum life' },
    repeat: 'until_hit',
  });
  assert.equal(ok.ok, true);
  near(ok.data.chance_pct, 5.108, 0.001);
  const nm = await tb.call('estimate_craft_step', {
    item_class: 'Rings',
    action: 'vaal',
    target: { mod: 'maximum life' },
  });
  assert.equal(nm.ok, false);
  assert.equal(nm.code, 'NOT_MODELED');
  const bad = await tb.call('estimate_craft_step', {
    item_class: 'Rings',
    action: 'transmute',
    target: { mod: 'maximum life' },
    repeat: 'forever',
  });
  assert.equal(bad.code, 'INVALID_ARGS');
  const pool = await tb.call('get_craft_pool', {
    item_class: 'Rings',
    action: 'transmute',
    limit: 3,
  });
  assert.equal(pool.data.modifiers.length, 3);
  const mats = await tb.call('list_craft_materials', {});
  assert.equal(mats.data.kind, 'currency');
  const none = await createToolbox({ groups: ['craft'], services: {} }).call('get_craft_pool', {
    item_class: 'Rings',
  });
  assert.equal(none.code, 'UNAVAILABLE');
});

// --- real PoB2 (optional) ---

const POB = process.env.LODESTAR_POB_PATH;
if (!POB || !fs.existsSync(POB)) {
  console.log(
    'AVISO: LODESTAR_POB_PATH não aponta para uma pasta do PoB2; a comparação com o PoB2 real foi pulada.',
  );
} else {
  await test('PoB2 real: a comparação roda e acha tiers para comparar', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-craft-pob-'));
    try {
      const { createKnowledge } = require('../main/src/copilot/knowledge/knowledge.cjs');
      const c = createCraft({ knowledge: createKnowledge({ pobPath: POB, dataDir: dir }) });
      const r = await c.step({
        item_class: 'Rings',
        action: 'transmute',
        target: { mod: 'FireResistance' },
        prices: false,
      });
      assert.ok(r.pob2_check.pob_version, 'versão do PoB2');
      assert.ok(r.pob2_check.tiers_compared >= 1, 'achou tiers de resistência a fogo no PoB2');
      const life = await c.step({
        item_class: 'Rings',
        action: 'transmute',
        target: { mod: 'IncreasedLife' },
        prices: false,
      });
      assert.ok(life.pob2_check.tiers_compared >= 1);
      console.log(
        `  PoB2 ${r.pob2_check.pob_version}: resistência a fogo ${r.pob2_check.tiers_differing.length}/${r.pob2_check.tiers_compared} tiers divergentes; vida ${life.pob2_check.tiers_differing.length}/${life.pob2_check.tiers_compared}`,
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

console.log(
  errors ? `\n${errors} de ${checked} testes falharam.` : `craft do copiloto: ${checked} testes OK`,
);
process.exit(errors ? 1 : 0);
