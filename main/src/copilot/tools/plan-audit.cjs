'use strict';
/**
 * Audit tools of the plan group (D44): what each equipped piece is worth (audit_gear) and which spent passive points
 * give the least (audit_passives). Both take things out of the build inside the PoB2 engine, measure and put them
 * back; the saved build is never changed. Spread into plan-tools.cjs.
 */
const { auditGear } = require('../optimize/gear-audit.cjs');
const { auditPassives } = require('../optimize/passive-audit.cjs');

const BUILD = { type: 'string', minLength: 1, maxLength: 200, description: 'Build id or name (see list_builds). Omit to use the active build.' };
const REVISION = { type: 'string', pattern: '^r[1-9][0-9]{0,5}$', description: 'Revision id (r1, r2...). Omit for the current revision.' };
const OBJECTIVE = { type: 'string', enum: ['damage', 'defense', 'balanced'] };
const TIME_LIMIT = (def, max) => ({ type: 'number', minimum: 1, maximum: max, description: `Time budget in seconds (default ${def}, max ${max}). What does not fit comes back as not measured, never estimated.` });
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

function createTools() {
  return [
    {
      name: 'audit_gear',
      description:
        "Weight of every equipped piece (items, jewels, flasks, charms): what the build loses in damage, defense (EHP) and max hit without it, measured by PoB2 one piece at a time without changing the saved build. Each row says what explains the loss beyond the piece's own modifiers (causes: a skill it grants, the main skill stopping, an attribute or Spirit requirement no longer met, a resistance falling below the cap, passives or jewels that leave with it) and whether PoB2 counts the slot at all (counted: false for a flask or charm not ticked as in use, or a weapon of another weapon set: no weight, which is not 'worth nothing'). Empty slots are listed as empty. upgrade_order is a rule of thumb (empty slots, then the smallest loss): a small weight means a weak piece or a slot that gives little, not proof that swapping it helps; say so, and measure a real candidate with rank_upgrade_candidates before recommending a swap. A row with an understated cause loses more in the game than shown. Partial results (time limit) are declared in search and warnings.",
      inputSchema: obj({
        build: BUILD,
        revision: REVISION,
        objective: { ...OBJECTIVE, description: 'What the weight is made of: damage, defense, or their mean (default balanced). Damage, defense and max hit are always shown.' },
        time_limit_s: TIME_LIMIT(20, 90),
      }),
      timeoutMs: 240_000,
      handler: (args, ctx) => auditGear(ctx, args),
    },
    {
      name: 'audit_passives',
      description:
        "Among the passive points already spent, which give the least, measured by PoB2 without changing the saved build. The unit is what can be given back now without disconnecting the tree: a notable with the small passives that lead only to it, or a single node at a tip. Each unit shows the points given back, the damage, defense (EHP) and max hit loss, and the loss per point; units come weakest first. A unit PoB2 shows no change for goes to `utility`: say it is not measured by PoB2 in this configuration (utility, or a condition that is off), never that it is useless. Keystones, jewel sockets (measured with the jewel in them) and weapon-set passives are measured and listed apart, outside the ranking; ascendancy and campaign quest reward nodes are never units. To see whether the points do better elsewhere, pass reinvest (the N weakest ranked units) or refund (unit ids from an earlier answer): the units are given back and the points go through the same greedy search as suggest_passives; trade.total compares the original build with the final one (the complete trade), and trade.verdict says BETTER, WORSE, MIXED (one of damage and defense up, the other down), NEUTRAL or SAME_TREE (the search took the same passives again). It is a limited search: a trade that is not better here is not proof that none exists. The time limit applies to the audit and to the trade separately.",
      inputSchema: obj({
        build: BUILD,
        revision: REVISION,
        objective: { ...OBJECTIVE, description: 'What ranks the units and guides the reinvestment: damage, defense, or their mean (default balanced, so defensive passives are not ranked as weak).' },
        top: { type: 'integer', minimum: 1, maximum: 80, description: 'Ranked units to return, weakest first (default 40).' },
        reinvest: { type: 'integer', minimum: 0, maximum: 6, description: 'After the audit, give back this many of the weakest ranked units and measure where the points do best (default 0: audit only).' },
        refund: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'integer' }, description: 'Unit ids (units[].id) from an earlier audit: skips the audit and measures the trade of exactly these units.' },
        attribute: { type: 'string', enum: ['str', 'dex', 'int'], description: 'Attribute for the attribute nodes the reinvestment allocates (default: PoB default, Strength).' },
        max_units: { type: 'integer', minimum: 1, maximum: 200, description: 'Most units measured (default 80).' },
        time_limit_s: TIME_LIMIT(20, 90),
      }),
      timeoutMs: 300_000,
      handler: (args, ctx) => auditPassives(ctx, args),
    },
  ];
}

module.exports = { createTools };
