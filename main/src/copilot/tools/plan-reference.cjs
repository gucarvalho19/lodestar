'use strict';
/**
 * rank_reference_changes (D43), the plan tool that says which difference between the player's character and the
 * reference build is worth making first. Kept in its own file and spread into plan-tools.cjs.
 */
const { rankReferenceChanges, KINDS, STAGES, DEFAULTS } = require('../optimize/reference-changes.cjs');

const BUILD = (what) => ({ type: 'string', minLength: 1, maxLength: 200, description: what });
const REVISION = (what) => ({ type: 'string', pattern: '^r[1-9][0-9]{0,5}$', description: what });

function createReferenceTools() {
  return [
    {
      name: 'rank_reference_changes',
      description:
        "Which change brings the player's character closer to the reference build (the guide) with the most gain: takes the differences between the two (an item per slot, a gem in a skill group or the whole group, and passives in blocks: a notable with the path to it), applies each one ALONE on the character, measures it with PoB2 and ranks by the objective. Nothing is saved. Each row has the damage and defense change, side effects and new problems (attribute missing, resistance off the cap, spirit), the level it needs and, for passives, the points it costs and which passives it would give back when points are short; `changes` is the row as apply_build_changes / run_experiment changes. Lists: `ranking` (better, best first), `blocked` (measured, but the character lacks the level or the points), `worse` (shown apart, never hidden), `neutral`, `not_verified` (items of a reference that came from the Build Planner file, which are incomplete) and `not_measured` (with the reason code). Say in the answer: the gains do NOT add up (each row is measured alone; measure a set with run_experiment); an item row is the guide's exact item, which the player may not have; the points available are PoB2's estimate for the level; and when `search.partial` is true the time limit cut the list short. Defaults: the builds with the roles 'character' and 'reference', the reference stage of the character's level.",
      inputSchema: {
        type: 'object',
        properties: {
          character: BUILD("The player's build (id or name). Default: the build with the role 'character'."),
          character_revision: REVISION('Revision of the character (default: the current one).'),
          reference: BUILD("The build to move towards (id or name). Default: the build with the role 'reference'."),
          stage: { type: 'string', enum: STAGES, description: "Which stage of a reference with stages (list_build_stages): 'at' = the one for the character's level (default), 'next' = the one after it." },
          reference_revision: REVISION('A revision of the reference to compare with, instead of a stage.'),
          objective: { type: 'string', enum: ['damage', 'defense', 'balanced'], description: 'What to rank by (default balanced: the mean of the damage and defense change).' },
          kinds: { type: 'array', items: { type: 'string', enum: KINDS }, uniqueItems: true, maxItems: KINDS.length, description: 'Only these kinds of difference (default: all).' },
          time_limit_s: { type: 'number', minimum: 5, maximum: DEFAULTS.maxTimeLimitS, description: `Time budget in seconds (default ${DEFAULTS.timeLimitS}, max ${DEFAULTS.maxTimeLimitS}). What does not fit is listed as not measured (TIME_LIMIT).` },
        },
        required: [],
        additionalProperties: false,
      },
      timeoutMs: 300_000,
      handler: (args, ctx) => rankReferenceChanges(ctx, args),
    },
  ];
}

module.exports = { createReferenceTools };
