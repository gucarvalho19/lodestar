'use strict';
/**
 * scale_stats (D42), part of group `plan` (spread into plan-tools.cjs): what scales a build. The work is in
 * optimize/scale.cjs and copilot_bridge.lua scale_search; every number is PoB2's and nothing is written to the build.
 */
const { scaleStats, DEFAULTS, MAX_EXTRA_LINES, OBJECTIVES } = require('../optimize/scale.cjs');
const { SCENARIO } = require('./lab-scenarios.cjs');

const BUILD = { type: 'string', minLength: 1, maxLength: 200, description: 'Build id or name (see list_builds). Omit to use the active build.' };
const REVISION = { type: 'string', pattern: '^r[1-9][0-9]{0,5}$', description: 'Revision id (r1, r2...). Omit for the current revision.' };
const LINE = { type: 'string', minLength: 5, maxLength: 300, description: 'A modifier line in English as the game writes it, with {n} where the amount goes: "{n}% increased Attack Speed", "+{n} to Level of all Projectile Skills".' };

function createScaleTools() {
  return [
    {
      name: 'scale_stats',
      description:
        `What scales a build: for each stat worth looking at, how much of it the build needs for +${DEFAULTS.targetPct}% damage and for +${DEFAULTS.targetPct}% defense (EHP), and what a fixed ordinary amount of it gives (per_unit: about one item modifier or one small passive, the same amount for every build). Each stat is one modifier line measured by PoB2 alone on top of the build, without changing it. The candidate lines depend on the build (attack or spell, damage types, critical hits, energy shield, evasion, armour); \`lines\` adds your own. The amount is found by measuring, not by proportion: damage and defense are not linear (caps, critical chance at 100%), and the last measurement confirms the amount reported (\`not_enough\` is the largest measured amount that fell short; \`exact: false\` means the search was stopped early and a smaller amount may do). Per stat and objective: status reached (amount, line, gain_pct), scales_little (the target was not reached up to max_amount; \`best\` is the best gain measured), no_effect (the unit amount did not move it), not_reached (the time limit stopped the search). \`order.damage\` and \`order.defense\` list the stat ids that move that number by the gain of the unit amount, best first: use them to say what helps most. Stats that moved neither number are listed in \`no_effect\`, apart. A stat with status unsupported is a line PoB2 did not read: say "not verified", never "does not work". \`resistances\` lists, apart, what each resistance is missing to its cap and the EHP that closing the gap gives. The answer must say against which enemy it was measured (\`assumptions\`, \`scenario\`), that each stat was measured alone (two gains do not add up) and, when \`search.truncated\`, that the table is partial.`,
      inputSchema: {
        type: 'object',
        properties: {
          build: BUILD,
          revision: REVISION,
          objective: { type: 'string', enum: OBJECTIVES, description: 'both (default), or only damage or only defense stats (faster).' },
          target_pct: { type: 'number', minimum: 1, maximum: 50, description: `Gain to reach, in percent (default ${DEFAULTS.targetPct}).` },
          lines: {
            type: 'array',
            maxItems: MAX_EXTRA_LINES,
            description: 'Extra stats to measure, first in the list.',
            items: {
              type: ['string', 'object'],
              minLength: 5,
              maxLength: 300,
              properties: {
                line: LINE,
                unit: { type: 'integer', minimum: 1, maximum: 100000, description: 'The ordinary amount measured for per_unit (default 10).' },
                max: { type: 'integer', minimum: 1, maximum: 1000000, description: 'The most the search tries (default 40 x unit).' },
                step: { type: 'integer', minimum: 1, maximum: 10000, description: 'Smallest change of the amount (default 1).' },
              },
              required: ['line'],
              additionalProperties: false,
            },
          },
          only_lines: { type: 'boolean', description: 'Measure only `lines`, without the candidate list of the build (default false).' },
          scenario: { ...SCENARIO, description: `Measure under this scenario instead of the current simulation config. ${SCENARIO.description} list_scenarios shows the presets and the saved ones.` },
          time_limit_s: { type: 'number', minimum: 1, maximum: 60, description: `Time budget in seconds (default ${DEFAULTS.timeLimitS}, max 60). When it ends the result is partial and says so.` },
        },
        additionalProperties: false,
      },
      timeoutMs: 180_000,
      handler: (args, ctx) => scaleStats(ctx, args),
    },
  ];
}

module.exports = { createScaleTools };
