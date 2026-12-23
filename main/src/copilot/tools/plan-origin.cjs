'use strict';
/**
 * Plan tools about what PoB2's numbers hold (D45): what they leave out (list_not_calculated) and where one number
 * comes from (explain_stat). Both only read the build PoB2 loaded and calculated; nothing is saved.
 * Spread into the plan group by plan-tools.cjs.
 */
const { listNotCalculated } = require('../optimize/not-calculated.cjs');
const { explainStat, STAT_IDS, DETAILS, MAX_STATS } = require('../optimize/explain-stat.cjs');

const BUILD = { type: 'string', minLength: 1, maxLength: 200, description: 'Build id or name (see list_builds). Omit to use the active build.' };
const REVISION = { type: 'string', pattern: '^r[1-9][0-9]{0,5}$', description: 'Revision id (r1, r2...). Omit for the current revision.' };
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

function createTools() {
  return [
    {
      name: 'list_not_calculated',
      description:
        "List what the numbers of a build do NOT include, as PoB2 itself marks it: items the build file equips and PoB2 could not load, lines of equipped items, jewels, flasks and charms it did not read (or read in part), allocated passives with unread lines, gems it does not know and supports that support nothing, skill groups it dropped, unread Custom Modifiers lines, the quest rewards of an older build, and what is in the build but turned off (flask or charm not active, gem or group disabled, jewel in a socket that is not allocated, the other weapon set). Each entry has kind, code, severity (missing: the whole thing is out; line: one line is out; inactive: left out by the state of the build), where it is (slot, node, group, block) and the reason. Call it before explaining why a number looks low or when the player asks whether something of theirs is counted. Say \"not calculated\" or \"not verified\", never \"does not work\": PoB2 not modelling a line says nothing about the game. The list is not complete (complete is always false): a line PoB2 read may still have no effect; not_covered lists what this check cannot see. Reads only; nothing is changed.",
      inputSchema: obj({ build: BUILD, revision: REVISION }),
      timeoutMs: 240_000,
      handler: (args, ctx) => listNotCalculated(ctx, args),
    },
    {
      name: 'explain_stat',
      description:
        `Explain where one number of a build comes from, with PoB2's own breakdown (what its sidebar and Calcs tab show): for each stat, the formula PoB2 prints (base, increased, more, total) and the modifiers behind it, each with its source (kind: item, passive, gem, base, config, custom, quest or other; the item's slot or the passive's node) and value, split by modifier type as PoB2 does (BASE, INC, MORE, OVERRIDE, FLAG). totals gives PoB2's own total of each type next to the rows put together (matches says they agree) and by_kind the same rows per kind of source (a sum; a multiplier for MORE). stat: ${STAT_IDS.join(', ')}. damage is the hit DPS of the main skill (PoB2's TotalDPS; screen_damage says when the build's headline is another field): the summary lists increased and more damage by source and the damage of each type, detail 'full' adds PoB2's per-type columns (added damage, enemy modifiers, conversions). Where sourced is false PoB2 gives only a formula (ehp is one: no list of sources); where available is false it gives no origin for that number: say so, never fill it in. Never add, rebuild or estimate a contribution yourself. Reads only; nothing is changed.`,
      inputSchema: obj(
        {
          build: BUILD,
          revision: REVISION,
          stat: { type: 'string', enum: STAT_IDS, description: 'The number to explain.' },
          stats: { type: 'array', minItems: 1, maxItems: MAX_STATS, items: { type: 'string', enum: STAT_IDS }, description: `Several numbers in one call (at most ${MAX_STATS}), instead of stat.` },
          detail: { type: 'string', enum: DETAILS, description: "summary (default) or full (every cell of PoB2's Calcs box for the number, per damage type)." },
          max_rows: { type: 'integer', minimum: 1, maximum: 300, description: "Most modifier rows per table (default 15, in PoB2's order: by stat, then largest value first); rows_more says how many were cut. Totals always cover every row." },
        },
      ),
      timeoutMs: 240_000,
      handler: (args, ctx) => explainStat(ctx, args),
    },
  ];
}

module.exports = { createTools };
