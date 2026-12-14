'use strict';
/**
 * Turns the stat ids and values of a skill into the lines the game shows on the gem ("Nova radius is 3.2 metres",
 * "Infusion Remnants you create can be collected from any distance"), from the stat description tables of the player's
 * own Path of Building 2 folder (Data/StatDescriptions). Same rule as PoB2's Modules/StatDescriber.lua (MIT),
 * reimplemented: scopes with parents, the first variant whose limits match, then the value handlers.
 * The tables are read as DATA with the app's literal-only Lua parser; no Lua is run. Pure Node.js (no Electron).
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseLuaTable } = require('../../pob/lua-table.cjs');
const { plain } = require('./text.cjs');

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const SCOPE_RE = /^[\w-]+$/;

const round = (v, dp = 0) => {
  const m = 10 ** dp;
  return Math.round(v * m) / m;
};
const floorTo = (v, dp = 0) => {
  const m = 10 ** dp;
  return Math.floor(v * m) / m;
};

/** Value handlers of the description tables: name -> function. Markers without effect map to null. */
const HANDLERS = {
  negate: (v) => -v,
  invert_chance: (v) => 100 - v,
  negate_and_double: (v) => -2 * v,
  double: (v) => v * 2,
  divide_by_two_0dp: (v) => round(v / 2),
  divide_by_three: (v) => v / 3,
  divide_by_four: (v) => v / 4,
  divide_by_five: (v) => v / 5,
  divide_by_six: (v) => v / 6,
  divide_by_ten_0dp: (v) => round(v / 10),
  divide_by_ten_1dp: (v) => round(v / 10, 1),
  divide_by_ten_1dp_if_required: (v) => round(v / 10, 1),
  divide_by_twelve: (v) => v / 12,
  divide_by_fifteen_0dp: (v) => round(v / 15),
  divide_by_twenty: (v) => v / 20,
  divide_by_twenty_then_double_0dp: (v) => round(v / 20) * 2,
  divide_by_fifty: (v) => v / 50,
  divide_by_one_hundred: (v) => v / 100,
  divide_by_one_hundred_0dp: (v) => round(v / 100),
  divide_by_one_hundred_1dp: (v) => round(v / 100, 1),
  divide_by_one_hundred_2dp: (v) => round(v / 100, 2),
  divide_by_one_hundred_2dp_if_required: (v) => round(v / 100, 2),
  divide_by_one_hundred_and_negate: (v) => -v / 100,
  divide_by_one_thousand: (v) => v / 1000,
  divide_by_ten_thousand_1dp: (v) => round(v / 10000, 1),
  per_minute_to_per_second: (v) => floorTo(v / 60, 1),
  per_minute_to_per_second_0dp: (v) => round(v / 60),
  per_minute_to_per_second_1dp: (v) => round(v / 60, 1),
  per_minute_to_per_second_2dp: (v) => round(v / 60, 2),
  per_minute_to_per_second_2dp_if_required: (v) => round(v / 60, 2),
  milliseconds_to_seconds: (v) => v / 1000,
  milliseconds_to_seconds_halved: (v) => v / 2000,
  milliseconds_to_seconds_0dp: (v) => round(v / 1000),
  milliseconds_to_seconds_1dp: (v) => round(v / 1000, 1),
  milliseconds_to_seconds_2dp: (v) => round(v / 1000, 2),
  milliseconds_to_seconds_2dp_if_required: (v) => round(v / 1000, 2),
  deciseconds_to_seconds: (v) => v / 10,
  one_hundred_divide_by_value: (v) => (v ? round(100 / v, 2) : 0),
  multiplicative_damage_modifier: (v) => 100 + v,
  multiplicative_permyriad_damage_modifier: (v) => 100 + v / 100,
  times_one_point_five: (v) => v * 1.5,
  multiply_by_four: (v) => v * 4,
  multiply_by_four_and_negate: (v) => -v * 4,
  multiply_by_ten: (v) => v * 10,
  times_twenty: (v) => v * 20,
  multiply_by_one_hundred: (v) => v * 100,
  plus_two_hundred: (v) => v + 200,
  add_one: (v) => v + 1,
  subtract_one: (v) => v - 1,
  reminderstring: null,
  canonical_line: null,
  canonical_stat: null,
};

const listOf = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.keys(v).filter((k) => /^\d+$/.test(k)).sort((a, b) => a - b).map((k) => v[k]) : []);

function number(v) {
  const r = Math.round(v * 1000) / 1000;
  return String(Object.is(r, -0) ? 0 : r);
}

function limitsMatch(limits, vals) {
  for (let i = 0; i < limits.length; i++) {
    const [lo, hi] = listOf(limits[i]);
    const v = vals[i] ?? 0;
    if (lo === '!') {
      if (v === hi) return false;
    } else if ((hi !== '#' && v > hi) || (lo !== '#' && v < lo)) return false;
  }
  return true;
}

/**
 * @param {string} program PoB2 program folder (the one with Data/)
 * @returns {{ describe: (scope: string, stats: Array<[string, number]>, opts?: { quality?: boolean }) => string[] }}
 */
function createStatDescriber(program) {
  const dir = path.join(program, 'Data', 'StatDescriptions');
  const scopes = new Map();

  function loadScope(name) {
    const key = String(name || '').replace(/^specific_skill_stat_descriptions\//i, '');
    if (scopes.has(key)) return scopes.get(key);
    let chain = [];
    scopes.set(key, chain); // a parent loop ends here
    if (SCOPE_RE.test(key)) {
      let table = null;
      for (const file of [path.join(dir, 'Specific_Skill_Stat_Descriptions', `${key}.lua`), path.join(dir, `${key}.lua`)]) {
        try {
          if (fs.statSync(file).size > MAX_FILE_BYTES) continue;
          table = parseLuaTable(fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').replace(/^--.*$/gm, ''));
          break;
        } catch {
          /* next place */
        }
      }
      if (table && typeof table === 'object') chain = [table, ...(table.parent ? loadScope(table.parent) : [])];
    }
    scopes.set(key, chain);
    return chain;
  }

  /** Lines for these stats in this scope, in the game's order. A stat no table describes gives no line. */
  function describe(scopeName, stats, { quality = false } = {}) {
    const chain = loadScope(scopeName);
    if (!chain.length) return [];
    const values = new Map();
    for (const [id, v] of stats) if (typeof v === 'number' && Number.isFinite(v)) values.set(id, v);
    const picked = new Map(); // first stat of the description -> { depth, order, d }
    for (const [id, v] of values) {
      if (!v) continue;
      for (let depth = 0; depth < chain.length; depth++) {
        const order = chain[depth][id];
        if (order === undefined) continue;
        const d = chain[depth][order];
        const ids = listOf(d?.stats);
        if (d && listOf(d[1]).length && ids.length) picked.set(ids[0], { depth, order: Number(order), d });
        break;
      }
    }
    const out = [];
    for (const { d } of [...picked.values()].sort((a, b) => b.depth - a.depth || a.order - b.order)) {
      const vals = listOf(d.stats).map((id) => values.get(id) ?? 0);
      const variant = listOf(d[1]).find((x) => x && (quality || !x.gem_quality) && limitsMatch(listOf(x.limit), vals));
      if (!variant || typeof variant.text !== 'string') continue;
      let known = true;
      for (const h of listOf(variant)) {
        if (!h || typeof h.k !== 'string') continue;
        const fn = HANDLERS[h.k];
        if (fn === null) continue;
        const i = Number(h.v) - 1;
        if (typeof fn !== 'function' || !(i >= 0 && i < vals.length)) {
          known = false; // a handler this reader does not know: no line is better than a wrong number
          break;
        }
        vals[i] = fn(vals[i]);
      }
      if (!known) continue;
      const text = variant.text
        .replace(/\{(\d)?(?::(\+?)d)?\}/g, (_m, n, sign) => {
          const v = vals[n === undefined ? 0 : Number(n)] ?? 0;
          return `${sign && v >= 0 ? '+' : ''}${number(v)}`;
        })
        .replace(/%%/g, '%');
      // A line break inside one description is only the tooltip's wrapping.
      const line = plain(text).replace(/\s*\n\s*/g, ' ').trim();
      if (line) out.push(line);
    }
    return out;
  }

  return { describe };
}

module.exports = { createStatDescriber, HANDLERS };
