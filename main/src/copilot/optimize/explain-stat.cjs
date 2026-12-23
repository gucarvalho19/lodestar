'use strict';
/**
 * explain_stat: where one number of a build comes from, as PoB2 itself breaks it down (copilot_origin.lua
 * explain_stat: the breakdown PoB2's sidebar shows when the player hovers the number, and for the main skill's damage
 * the "Skill Hit Damage" box of its Calcs tab). No formula is rebuilt here: this module picks the PoB2 output value
 * behind each number of the screen, trims the rows it sends back and says what PoB2 gave no origin for.
 *
 * A section is one of:
 *   formula  PoB2's own lines for the value (base, increased, more, total), as text
 *   mods     the modifiers of one type, each with its source (item, passive, gem, base, config...) and value, plus
 *            `totals`: PoB2's own total of each modifier type (the aggregate its calculation uses) next to the rows put
 *            together, with `matches` saying the two agree
 *   table    any other table of PoB2 (gear slots, damage types)
 */
const C = require('./common.cjs');
const { CopilotError, CODES } = require('../errors.cjs');

/**
 * Numbers the screen shows -> the PoB2 output value explained. `box`: also the cells of that box of PoB2's Calcs tab
 * (ids of Modules/CalcSections.lua), `box_rows` only its rows whose label has this text.
 */
const STATS = {
  damage: { stat: 'TotalDPS', box: 'HitDamage', group: 'offense' },
  speed: { stat: 'Speed', group: 'offense' },
  crit_chance: { stat: 'CritChance', group: 'offense' },
  crit_multiplier: { stat: 'CritMultiplier', box: 'Crit', box_rows: 'Crit Multiplier', group: 'offense' },
  life: { stat: 'Life', group: 'pool' },
  energy_shield: { stat: 'EnergyShield', group: 'pool' },
  mana: { stat: 'Mana', group: 'pool' },
  spirit: { stat: 'Spirit', group: 'pool' },
  ehp: { stat: 'TotalEHP', group: 'defense' },
  armour: { stat: 'Armour', group: 'defense' },
  evasion: { stat: 'Evasion', group: 'defense' },
  fire_resist: { stat: 'FireResist', group: 'resist' },
  cold_resist: { stat: 'ColdResist', group: 'resist' },
  lightning_resist: { stat: 'LightningResist', group: 'resist' },
  chaos_resist: { stat: 'ChaosResist', group: 'resist' },
};
const STAT_IDS = Object.keys(STATS);
const DETAILS = ['summary', 'full'];
const DEFAULT_ROWS = 15;
const MAX_ROWS = 300;
const MAX_STATS = 6;

const list = (v) => (Array.isArray(v) ? v : []);

function modRow(r) {
  return {
    kind: r.kind || 'unknown',
    // PoB2's own word for a source this app has no kind for (an attribute, a buff...).
    ...(r.kind === 'other' && r.source_type ? { source_type: r.source_type } : {}),
    name: r.name ?? null,
    ...(r.slot ? { slot: r.slot } : {}),
    ...(r.node ? { node: r.node } : {}),
    type: r.type ?? null,
    stat: r.stat ?? null,
    value: typeof r.value === 'number' ? C.round(r.value, 4) : r.value ?? null,
    ...(r.display ? { display: r.display } : {}),
    ...(r.skill_types ? { skill_types: r.skill_types } : {}),
    ...(r.notes ? { notes: r.notes } : {}),
  };
}

const where = (s) => ({
  ...(s.row ? { row: s.row } : {}),
  ...(s.column ? { column: s.column } : {}),
  ...(s.pob_value ? { pob_value: s.pob_value } : {}),
});

function sectionOut(s, maxRows) {
  if (s.kind === 'formula') return { kind: 'formula', ...where(s), lines: list(s.lines) };
  if (s.kind === 'table') {
    const rows = list(s.rows);
    return {
      kind: 'table',
      ...where(s),
      label: s.label ?? null,
      columns: list(s.columns),
      rows: rows.slice(0, maxRows),
      ...(rows.length > maxRows || s.truncated ? { rows_more: Math.max(0, rows.length - maxRows), truncated: true } : {}),
      ...(s.footer ? { footer: s.footer } : {}),
    };
  }
  const rows = list(s.rows);
  return {
    kind: 'mods',
    ...where(s),
    label: s.label ?? null,
    of: s.of === 'enemy' ? 'enemy' : 'player',
    ...(s.mod_type ? { mod_type: s.mod_type } : {}),
    // PoB2's total per modifier type and the rows put together; without it PoB2 lists the rows and gives no total.
    totals: list(s.totals).map((t) => ({
      type: t.type,
      stat: t.stat,
      total: C.round(t.total, 4),
      listed: C.round(t.listed, 4),
      matches: t.matches === true,
      rows: t.rows,
      // The same rows put together per kind of source (a sum; a multiplier for MORE): they add up to `listed`.
      by_kind: Object.fromEntries(Object.entries(t.by_kind && typeof t.by_kind === 'object' ? t.by_kind : {}).map(([k, v]) => [k, C.round(v, 4)])),
    })),
    rows: rows.slice(0, maxRows).map(modRow),
    ...(rows.length > maxRows ? { rows_more: rows.length - maxRows } : {}),
    // true: PoB2 itself listed more rows than the bridge carries, so there are no totals for this table.
    ...(s.truncated ? { truncated: true } : {}),
  };
}

/** summary: what PoB2's sidebar shows, and from a Calcs box only its first column (all types) and its tables. */
function inDetail(s, detail) {
  if (detail === 'full' || !s.row) return true;
  return s.kind === 'table' || s.column_index === 1;
}

/** One stat of the bridge's answer as the tool returns it (pure: the fake-engine test calls it). */
function statOut(id, res, { maxRows = DEFAULT_ROWS, detail = 'summary' } = {}) {
  const def = STATS[id];
  const all = list(res?.sections);
  const kept = all.filter((s) => inDetail(s, detail));
  const sections = kept.map((s) => sectionOut(s, maxRows));
  const sourced = sections.some((s) => s.kind === 'mods' && s.rows.length > 0);
  const available = res?.available === true && sections.length > 0;
  const mismatches = sections.flatMap((s) => (s.kind === 'mods' ? s.totals.filter((t) => !t.matches).map((t) => ({ type: t.type, stat: t.stat, total: t.total, listed: t.listed })) : []));
  return {
    id,
    group: def.group,
    pob_stat: res?.pob_stat || def.stat,
    pob_label: res?.pob_label ?? null,
    value: C.round(res?.value ?? null, 4),
    ...(Number.isFinite(res?.over_cap) ? { over_cap: res.over_cap } : {}),
    available,
    // NO_SIDEBAR_ROW | NO_BREAKDOWN | BREAKDOWN_FAILED | POB_VERSION: PoB2 gave no origin for this number.
    ...(available ? {} : { reason: res?.reason || 'NO_BREAKDOWN', ...(res?.error ? { error: res.error } : {}) }),
    // false with available true: PoB2 gives the formula of this number and not the sources behind it.
    sourced,
    ...(res?.shown_in_pob_sidebar === false ? { shown_in_pob_sidebar: false } : {}),
    sections,
    ...(all.length > kept.length ? { sections_more: all.length - kept.length } : {}),
    ...(mismatches.length ? { mismatches } : {}),
  };
}

async function explainStat(ctx, args = {}) {
  const engine = C.engineOf(ctx);
  const wanted = [...new Set([...(args.stat ? [args.stat] : []), ...list(args.stats)])];
  if (!wanted.length) throw new CopilotError(CODES.INVALID_ARGS, `explain_stat needs stat (one of: ${STAT_IDS.join(', ')}).`);
  const unknown = wanted.filter((id) => !STATS[id]);
  if (unknown.length) throw new CopilotError(CODES.INVALID_ARGS, `Unknown stat ${unknown.map((u) => `'${u}'`).join(', ')}. Known: ${STAT_IDS.join(', ')}.`);
  if (wanted.length > MAX_STATS) throw new CopilotError(CODES.INVALID_ARGS, `At most ${MAX_STATS} stats per call.`);
  const maxRows = Math.max(1, Math.min(MAX_ROWS, Math.floor(Number(args.max_rows) || DEFAULT_ROWS)));
  const detail = DETAILS.includes(args.detail) ? args.detail : 'summary';

  const snap = await engine.snapshot(args.build, { revision: args.revision });
  const t0 = Date.now();
  const call = await engine.lua('explain_stat', { stats: wanted.map((id) => ({ id, stat: STATS[id].stat, ...(STATS[id].box ? { box: STATS[id].box } : {}), ...(STATS[id].box_rows ? { box_rows: STATS[id].box_rows } : {}) })) }, { build: snap.build.id, revision: snap.revision.id });
  const lua = call.result || {};
  const byId = new Map(list(lua.stats).map((s) => [s.id, s]));
  const supported = lua.supported !== false;
  const stats = wanted.map((id) => statOut(id, supported ? byId.get(id) : { available: false, reason: 'POB_VERSION', value: C.num(snap.raw, STATS[id].stat) }, { maxRows, detail }));

  const warnings = [];
  if (!supported) warnings.push('EXPLAIN_UNSUPPORTED: this PoB2 version does not expose the breakdown of its sidebar, so no origin can be listed. The totals of the build are still PoB2\'s.');
  const primary = C.damageMetric(engine, snap);
  const damage = stats.find((s) => s.id === 'damage');
  // The headline damage of the screen may be another PoB2 field (Combined DPS, Full DPS, a minion's): say which one
  // this breakdown is about.
  const screen = damage ? { field: primary.field, value: C.round(primary.value, 1), same_field: primary.field === 'TotalDPS' } : null;
  if (screen && !screen.same_field) warnings.push(`DAMAGE_FIELD: the build's headline damage is PoB2's ${primary.field}; this breakdown is of TotalDPS (the hit damage per second of the main skill), the part PoB2 breaks down by source.`);
  for (const s of stats) {
    if (s.mismatches) warnings.push(`ROWS_DO_NOT_ADD_UP: for ${s.id}, the rows listed do not add up to PoB2's own total in ${s.mismatches.length} table(s) (see mismatches); trust the total.`);
  }
  return C.envelope(
    snap,
    {
      main_skill: lua.main_skill ?? null,
      ...(screen ? { screen_damage: screen } : {}),
      stats,
      detail,
      max_rows: maxRows,
      supported,
      // Sums are checked against PoB2's own aggregate; nothing here is recalculated from the game's formulas.
      note: "Rows and totals are PoB2's. 'matches' compares the rows put together with the total PoB2's calculation uses for that modifier type. Where 'sourced' is false PoB2 gives only the formula; where 'available' is false it gives no origin at all.",
      time_ms: Date.now() - t0,
    },
    warnings,
  );
}

module.exports = { explainStat, statOut, STATS, STAT_IDS, DETAILS, MAX_STATS };
