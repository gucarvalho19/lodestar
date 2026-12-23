'use strict';
/**
 * scale_stats: what scales a build (D42). For each stat worth looking at, how much of it the build needs for a gain
 * in damage or in defense (EHP), and what a fixed, ordinary amount of it gives. Each stat is one modifier line in
 * English with {n} for the amount, read by PoB2's own Custom Modifiers box (the hypothetical modifiers of D35): a line
 * PoB2 does not read whole is "not verified" and never counted.
 *
 * The amounts are found by measuring (copilot_bridge.lua scale_search, one Lua call in the loaded session), never by
 * proportion: damage and defense are not linear in a stat (caps, critical chance at 100%). Every number is PoB2's;
 * this module picks the candidate lines for the build, rounds and labels. Nothing is written to the build.
 */
const C = require('./common.cjs');
const { CopilotError, CODES } = require('../errors.cjs');

const DEFAULTS = { targetPct: 10, timeLimitS: 20 };
const MAX_PROBES = 16; // measurements of one search, besides the unit one and the confirmation
const MAX_EXTRA_LINES = 8;
const OBJECTIVES = ['both', 'damage', 'defense'];
const ELEMENTS = ['fire', 'cold', 'lightning', 'chaos'];
const DAMAGE_TYPES = ['physical', 'fire', 'cold', 'lightning', 'chaos'];
const cap = (s) => s[0].toUpperCase() + s.slice(1);

// Fields read from every measurement, besides the damage metric and common.cjs SIDE_FIELDS.
const EXTRA_FIELDS = [
  'Armour', 'Evasion', 'BlockChance', 'CritChance', 'Speed',
  ...ELEMENTS.flatMap((e) => [`Missing${cap(e)}Resist`, `${cap(e)}ResistMax`, `${cap(e)}ResistTotal`, `${cap(e)}ResistOverCap`]),
];

/**
 * The candidate stats for a build, most telling first (a time limit cuts the end of the list). `profile` is what
 * scale_profile read in PoB2: the flags of the main skill and of the skills in Full DPS, and a few numbers. The list
 * leaves out what cannot apply (cast speed for an attack, minion stats without minions, percent of a defense the
 * build has none of); what is left is measured, and a stat that moves nothing is listed apart, not in the table.
 * unit: an ordinary amount of the stat (about one item modifier or one small passive), the same for every build, used
 * by the "per unit" reading. max: the most the search tries; a stat that does not reach the target by then "scales
 * little". kind: which table the stat belongs to when it could not be measured.
 */
function candidatesFor(profile = {}) {
  const flags = new Set(profile.flags || []);
  const n = profile.numbers || {};
  const has = (k) => Number(n[k]) > 0;
  const attack = flags.has('attack');
  const spell = flags.has('spell');
  const minion = !!profile.minion || flags.has('minion');
  // A skill PoB2 gives neither flag (or no profile at all): nothing is ruled out.
  const unknown = !attack && !spell && !minion;
  const out = [];
  const add = (id, line, unit, max, kind = 'damage') => out.push({ id, line, unit, max, step: 1, kind });

  // ---- damage ---------------------------------------------------------------------------------------------------------
  if (minion) {
    add('minion_damage', 'Minions deal {n}% increased Damage', 10, 400);
    add('minion_speed', 'Minions have {n}% increased Attack and Cast Speed', 5, 150);
    add('level_minion', '+{n} to Level of all Minion Skills', 1, 6);
  }
  add('damage', '{n}% increased Damage', 10, 400);
  if (attack || unknown) add('attack_speed', '{n}% increased Attack Speed', 5, 150);
  if (spell || unknown) add('cast_speed', '{n}% increased Cast Speed', 5, 150);
  add('crit_chance', '{n}% increased Critical Hit Chance', 10, 400);
  add('crit_damage', '{n}% increased Critical Damage Bonus', 10, 400);
  if (flags.has('projectile') || unknown) add('level_projectile', '+{n} to Level of all Projectile Skills', 1, 6);
  if (flags.has('melee') || unknown) add('level_melee', '+{n} to Level of all Melee Skills', 1, 6);
  if (spell || unknown) add('level_spell', '+{n} to Level of all Spell Skills', 1, 6);
  for (const t of DAMAGE_TYPES) add(`${t}_damage`, `{n}% increased ${cap(t)} Damage`, 10, 400);
  add('elemental_damage', '{n}% increased Elemental Damage', 10, 400);
  if (attack || unknown) add('attack_damage', '{n}% increased Attack Damage', 10, 400);
  if (spell || unknown) add('spell_damage', '{n}% increased Spell Damage', 10, 400);
  if (flags.has('projectile') || unknown) add('projectile_damage', '{n}% increased Projectile Damage', 10, 400);
  if (flags.has('melee') || unknown) add('melee_damage', '{n}% increased Melee Damage', 10, 400);
  for (const t of ['fire', 'cold', 'lightning']) add(`${t}_penetration`, `Damage Penetrates {n}% ${cap(t)} Resistance`, 5, 60);
  if (attack || unknown) {
    // The amount is the average of the added damage: the line adds the same number at both ends.
    for (const t of ['physical', 'fire', 'cold', 'lightning']) add(`added_${t}`, `Adds {n} to {n} ${cap(t)} Damage to Attacks`, 10, 600);
    add('accuracy', '+{n} to Accuracy Rating', 100, 4000);
  }
  for (const t of ['fire', 'cold', 'lightning']) add(`extra_${t}`, `Gain {n}% of Damage as Extra ${cap(t)} Damage`, 5, 100);
  // PoB2 0.26.0 reads this wording of ignite magnitude whole (not "Magnitude of Ignite you inflict").
  add('ignite_magnitude', '{n}% increased Ignite Magnitude', 10, 400);
  add('bleed_magnitude', '{n}% increased Magnitude of Bleeding you inflict', 10, 400);
  add('poison_magnitude', '{n}% increased Magnitude of Poison you inflict', 10, 400);

  // ---- both -----------------------------------------------------------------------------------------------------------
  add('strength', '+{n} to Strength', 10, 400, 'both');
  add('dexterity', '+{n} to Dexterity', 10, 400, 'both');
  add('intelligence', '+{n} to Intelligence', 10, 400, 'both');

  // ---- defense --------------------------------------------------------------------------------------------------------
  add('life', '+{n} to maximum Life', 50, 2000, 'defense');
  add('life_pct', '{n}% increased maximum Life', 5, 100, 'defense');
  add('energy_shield', '+{n} to maximum Energy Shield', 50, 2000, 'defense');
  if (has('EnergyShield')) add('energy_shield_pct', '{n}% increased maximum Energy Shield', 10, 300, 'defense');
  add('evasion', '+{n} to Evasion Rating', 100, 10000, 'defense');
  if (has('Evasion')) add('evasion_pct', '{n}% increased Evasion Rating', 10, 300, 'defense');
  if (has('Evasion')) add('deflection', 'Gain Deflection Rating equal to {n}% of Evasion Rating', 5, 100, 'defense');
  add('armour', '+{n} to Armour', 100, 10000, 'defense');
  if (has('Armour')) add('armour_pct', '{n}% increased Armour', 10, 300, 'defense');
  if (has('BlockChance')) add('block', '{n}% increased Block chance', 5, 100, 'defense');
  add('max_resistances', '+{n}% to all Maximum Elemental Resistances', 1, 10, 'defense');
  add('mana', '+{n} to maximum Mana', 50, 2000, 'defense');
  return out;
}

/** Lines the caller adds to the list: a string with {n}, or { line, unit, max, step }. */
function extraCandidates(lines) {
  const out = [];
  for (const [i, entry] of (Array.isArray(lines) ? lines : []).slice(0, MAX_EXTRA_LINES).entries()) {
    const src = typeof entry === 'string' ? { line: entry } : entry || {};
    const line = String(src.line || '').replace(/\s+/g, ' ').trim();
    if (!line.includes('{n}')) {
      throw new CopilotError(CODES.INVALID_ARGS, `Line ${i + 1} needs {n} where the amount goes, e.g. "{n}% increased Attack Speed" (got '${line}').`, { reason: 'line-without-amount', index: i + 1, line });
    }
    const unit = Number.isFinite(Number(src.unit)) && Number(src.unit) >= 1 ? Math.trunc(Number(src.unit)) : 10;
    const step = Number.isFinite(Number(src.step)) && Number(src.step) >= 1 ? Math.trunc(Number(src.step)) : 1;
    const max = Number.isFinite(Number(src.max)) && Number(src.max) >= unit ? Math.trunc(Number(src.max)) : unit * 40;
    out.push({ id: `custom_${i + 1}`, line, unit, max, step, kind: 'both', custom: true });
  }
  return out;
}

function shapeSeek(s, objective) {
  if (!s || !s.status) return { status: 'not_measured' };
  const out = { status: s.status };
  if (s.status === 'reached' || s.status === 'unconfirmed') {
    out.amount = s.amount;
    out.line = s.line;
    out.gain_pct = C.pct(s.gain);
    // What the same amount does to the other objective (the confirming measurement is a full calculation).
    out.other_pct = C.pct(objective === 'damage' ? s.defense : s.damage);
    // The largest amount measured that did not reach the target: the smallest one that does is above it.
    out.not_enough = { amount: s.below?.amount ?? 0, gain_pct: C.pct(s.below?.gain ?? 0) };
    out.exact = !!s.exact;
  } else if (s.best) {
    // best: the smallest measured amount with the best gain. at_most: the largest amount measured. The same gain in
    // both (`capped`) means more of the stat stopped helping.
    out.best = { amount: s.best.amount, gain_pct: C.pct(s.best.gain) };
    out.max_amount = s.max;
    if (s.last) {
      out.at_most = { amount: s.last.amount, gain_pct: C.pct(s.last.gain) };
      out.capped = s.last.amount > s.best.amount && C.pct(s.last.gain) <= C.pct(s.best.gain);
    }
  }
  if (s.stop) out.stop = s.stop;
  if (s.probes != null) out.measurements = s.probes;
  return out;
}

function shapeRow(row, cand, wanted) {
  const out = { id: row.id, kind: cand.kind, template: cand.line, status: row.status, ...(cand.custom ? { custom: true } : {}) };
  if (row.status === 'unsupported') {
    return { ...out, line: row.line, reason: row.reason || 'NOT_RECOGNIZED', ...(row.unparsed ? { unparsed: row.unparsed } : {}) };
  }
  if (row.status !== 'measured') return { ...out, ...(row.line ? { line: row.line } : {}), ...(row.reason ? { reason: row.reason } : {}), ...(row.message ? { message: row.message } : {}) };
  out.per_unit = { amount: row.unit.amount, line: row.line, damage_pct: C.pct(row.unit.damage), defense_pct: C.pct(row.unit.defense) };
  if (wanted.damage) out.damage = shapeSeek(row.damage, 'damage');
  if (wanted.defense) out.defense = shapeSeek(row.defense, 'defense');
  return out;
}

/** What each resistance is missing to its cap and what closing the gap gives, measured (D42). */
function shapeResistances(engine, base, fixed) {
  const res = engine.helpers.metrics.resistances(base);
  const byId = new Map((fixed || []).map((f) => [f.id, f]));
  const measured = (f, element) => {
    if (!f) return null;
    const out = { status: f.status, lines: (f.lines || []).map((l) => l.line) };
    if (f.status === 'unsupported') out.not_verified = (f.lines || []).filter((l) => l.status !== 'recognized').map((l) => ({ line: l.line, reason: l.reason || 'NOT_RECOGNIZED' }));
    if (f.status !== 'measured') return { ...out, ...(f.reason ? { reason: f.reason } : {}) };
    out.defense = C.defenseChange(base, f.after);
    out.damage_pct = C.pct(f.damage);
    if (element) {
      out.max_hit = C.change(`${cap(element)}MaximumHitTaken`, base, f.after, 0);
      out.resist_after = C.num(f.after, `${cap(element)}Resist`);
    }
    return out;
  };
  const rows = ELEMENTS.map((el) => {
    const r = res[el];
    const missing = r.missing_to_cap;
    const status = r.value === null || missing === null ? 'unknown' : missing > 0 ? 'below_cap' : 'at_cap';
    return { element: el, status, value: r.value, cap: r.cap, total_uncapped: r.total_uncapped, overcap: r.overcap, missing, ...(byId.has(`res_${el}`) ? { closing: measured(byId.get(`res_${el}`), el) } : {}) };
  });
  return { rows, ...(byId.has('res_elemental') ? { all_elemental: measured(byId.get('res_elemental'), null) } : {}) };
}

/** The lines that close each resistance gap of `raw`, one measurement per element and one for the elemental ones together. */
function resistanceProbes(engine, raw) {
  const res = engine.helpers.metrics.resistances(raw);
  const fixed = [];
  const elementalLines = [];
  for (const el of ELEMENTS) {
    const missing = res[el].missing_to_cap;
    if (!(missing > 0)) continue;
    const line = `+${Math.ceil(missing)}% to ${cap(el)} Resistance`;
    fixed.push({ id: `res_${el}`, lines: [line] });
    if (el !== 'chaos') elementalLines.push(line);
  }
  if (elementalLines.length >= 2) fixed.push({ id: 'res_elemental', lines: elementalLines });
  return fixed;
}

async function scaleStats(ctx, args = {}) {
  const engine = C.engineOf(ctx);
  const objective = OBJECTIVES.includes(args.objective) ? args.objective : 'both';
  const wanted = { damage: objective !== 'defense', defense: objective !== 'damage' };
  const targetPct = Number.isFinite(Number(args.target_pct)) ? Math.max(1, Math.min(50, Number(args.target_pct))) : DEFAULTS.targetPct;
  const extras = extraCandidates(args.lines);

  // A scenario (a boss, a condition) instead of the current simulation config, as the lab tools take it.
  let scenario = null;
  if (args.scenario !== undefined && args.scenario !== null) {
    const svc = ctx?.services?.scenarios;
    if (!svc) throw new CopilotError(CODES.UNAVAILABLE, 'Scenarios are not available.');
    scenario = svc.resolve(args.scenario);
  }
  const where = { build: args.build, revision: args.revision, ...(scenario ? { simulation: scenario.simulation } : {}) };

  const snap = await engine.snapshot(args.build, { revision: args.revision, ...(scenario ? { simulation: scenario.simulation } : {}) });
  const primary = C.damageMetric(engine, snap);
  const limitMs = C.timeLimitMs(args.time_limit_s, { def: DEFAULTS.timeLimitS, max: 60 });
  const t0 = Date.now();

  const profile = (await engine.lua('scale_profile', {}, where)).result || {};
  const catalog = args.only_lines ? [] : candidatesFor(profile).filter((c) => c.kind === 'both' || wanted[c.kind]);
  const candidates = [...extras, ...catalog];
  const fixed = wanted.defense ? resistanceProbes(engine, snap.raw) : [];
  const fields = [...new Set([primary.field, ...C.SIDE_FIELDS, ...EXTRA_FIELDS])];

  const out = await engine.lua(
    'scale_search',
    {
      metric: primary.field,
      target: targetPct / 100,
      max_probes: MAX_PROBES,
      objectives: wanted,
      candidates: candidates.map(({ id, line, unit, max, step }) => ({ id, line, unit, max, step })),
      fixed,
      fields,
      time_limit_ms: limitMs,
    },
    where,
  );
  const r = out.result || {};
  const base = r.base || {};
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const shaped = (r.rows || []).filter((row) => byId.has(row.id)).map((row) => shapeRow(row, byId.get(row.id), wanted));
  // A stat whose unit amount moved neither number is not a row of the table: it is listed apart, by its line.
  const moved = (s) => s.status !== 'measured' || ['damage', 'defense'].some((o) => s[o] && s[o].status !== 'no_effect');
  const stats = shaped.filter(moved);
  const noEffect = shaped.filter((s) => !moved(s)).map((s) => ({ id: s.id, kind: s.kind, line: s.per_unit.line, amount: s.per_unit.amount }));

  // What helps most, per objective: the measured stats that move it, by the gain of their unit amount (best first;
  // ties keep the list order). The unit amounts are this module's choice of "an ordinary amount", the same for
  // every build, so the order is a reading aid, not a measurement of its own.
  const orderOf = (o) =>
    stats
      .filter((s) => s.status === 'measured' && s[o] && s[o].status !== 'no_effect')
      .map((s, i) => ({ id: s.id, gain: s.per_unit[`${o}_pct`] ?? 0, i }))
      .sort((a, b) => b.gain - a.gain || a.i - b.i)
      .map((x) => x.id);
  const order = { ...(wanted.damage ? { damage: orderOf('damage') } : {}), ...(wanted.defense ? { defense: orderOf('defense') } : {}) };

  const count = (fn) => shaped.filter(fn).length;
  const counts = {
    candidates: shaped.length,
    measured: count((s) => s.status === 'measured'),
    no_effect: noEffect.length,
    not_verified: count((s) => s.status === 'unsupported'),
    not_measured: count((s) => s.status === 'skipped' || s.status === 'failed'),
  };
  const defense = C.defenseValue(base);
  const scenarioLines = out.scenario?.custom_mods || [];
  const warnings = [];
  if (r.truncated) warnings.push(`PARTIAL_RESULT: the time limit (${Math.round(limitMs / 1000)} s) ended the measurement; ${counts.not_measured} stat(s) were not measured and a search may have stopped early (status not_reached). Say the table is partial.`);
  if (counts.not_verified) warnings.push(`MODIFIER_NOT_VERIFIED: PoB2 did not read ${counts.not_verified} line(s); they were not measured. Say "not verified", never "does not work".`);
  if (r.restored === false) warnings.push('BASELINE_DRIFT: the build measured again without any probe line did not give the first numbers; treat this table with care.');
  if (!C.num(base, primary.field)) warnings.push(`NO_DAMAGE_MEASURED: PoB2 shows no ${primary.field} for this build, so damage gains cannot be measured.`);
  if (scenarioLines.some((l) => l.status !== 'recognized')) warnings.push('SCENARIO_LINE_NOT_VERIFIED: PoB2 did not read a hypothetical line of the scenario; the numbers do not include it.');
  if (scenario?.hypothetical) warnings.push('HYPOTHETICAL: measured under a scenario with hypothetical modifiers (effects the player does not have).');

  return C.envelope(
    { ...snap, assumptions: out.assumptions || snap.assumptions },
    {
      target_pct: targetPct,
      objective,
      damage: { field: primary.field, value: C.round(C.num(base, primary.field), 1), confidence: primary.confidence, ...(primary.sum_of ? { sum_of: primary.sum_of } : {}) },
      defense: { field: defense.field, value: C.round(defense.value, 0) },
      ...(scenario
        ? { scenario: { name: scenario.name, origin: scenario.origin, definition: scenario.scenario, hypothetical: !!scenario.hypothetical, ...(scenarioLines.length ? { modifiers: scenarioLines } : {}), ...(out.scenario?.campaign ? { campaign: out.scenario.campaign } : {}) } }
        : {}),
      profile: {
        main_skill: (profile.skills || []).find((s) => s.main)?.name || null,
        skills: (profile.skills || []).map((s) => s.name),
        flags: profile.flags || [],
        damage_types: profile.damage_types || [],
      },
      stats,
      order,
      no_effect: noEffect,
      counts,
      ...(wanted.defense ? { resistances: shapeResistances(engine, base, r.fixed) } : {}),
      search: C.searchReport({
        method: 'each stat alone, as one modifier line in PoB2\'s Custom Modifiers box: one measurement of its unit amount, then measured steps (secant, then interpolation) to the smallest amount that reaches the target, confirmed by a last full calculation',
        evaluated: counts.measured,
        considered: candidates.length,
        truncated: !!r.truncated,
        stopReason: r.truncated ? 'TIME_LIMIT' : null,
        timeMs: Date.now() - t0,
        timeLimitMs: limitMs,
        extra: {
          calculations: r.calculations ?? 0,
          engine_time_ms: Math.round(r.time_ms ?? 0),
          target_pct: targetPct,
          max_measurements_per_search: MAX_PROBES,
          scope: 'Each stat is measured alone on top of the build as it is: the gains of two stats do not add up. Only the listed candidate stats were tried, each up to its max amount; a stat that is not in the list was not measured.',
        },
      }),
    },
    warnings,
  );
}

module.exports = { scaleStats, candidatesFor, extraCandidates, resistanceProbes, DEFAULTS, MAX_EXTRA_LINES, OBJECTIVES };
