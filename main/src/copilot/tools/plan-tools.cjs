'use strict';
/**
 * Plan tools of the copilot: limited optimization searches, build diagnosis, progression plans and export to the
 * Path of Exile 2 in-game Build Planner. Numbers come from the PoB2 engine (services.engine); the catalog
 * (services.knowledge) and prices (services.market) are optional and the tools say when they were not there.
 * Nothing here changes a saved build. The only tool that writes outside the copilot's data folder is
 * save_build_planner_file, and only with the player's confirmation.
 */
const { optimizeSupports } = require('../optimize/supports.cjs');
const { suggestPassives } = require('../optimize/passives.cjs');
const { rankUpgradeCandidates } = require('../optimize/upgrades.cjs');
const { diagnoseBuild } = require('../optimize/diagnose.cjs');
const { createProgressionPlan, getProgressionPlan, updateProgressionPlan } = require('../planner/progression.cjs');
const { exportBuildPlanner, saveBuildPlannerFile } = require('../planner/build-planner.cjs');
const { simulateProgression, MAX_MILESTONES, GEAR_MODES } = require('../planner/milestones.cjs');

const BUILD = { type: 'string', minLength: 1, maxLength: 200, description: 'Build id or name (see list_builds). Omit to use the active build.' };
const REVISION = { type: 'string', pattern: '^r[1-9][0-9]{0,5}$', description: 'Revision id (r1, r2...). Omit for the current revision.' };
const OBJECTIVE = { type: 'string', enum: ['damage', 'defense', 'balanced'] };
const TIME_LIMIT = (def, max) => ({ type: 'number', minimum: 1, maximum: max, description: `Search time budget in seconds (default ${def}, max ${max}).` });
const PLAN_ID = { type: 'string', pattern: '^plan-[a-z0-9-]{1,120}$', description: 'Plan id (see get_progression_plan with list: true).' };
const CURRENCY = { type: 'string', minLength: 1, maxLength: 80 };
const PRICE = {
  type: 'object',
  properties: { amount: { type: 'number', minimum: 0 }, currency: { ...CURRENCY, description: "Currency name: 'Divine Orb', 'Exalted Orb', 'div', 'ex'..." } },
  required: ['amount', 'currency'],
  additionalProperties: false,
};
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

function createTools() {
  return [
    {
      name: 'optimize_supports',
      description:
        "Find better support gems for one skill group of a build, simulated by PoB2 without changing the saved build. Tries every support PoB2 says is compatible (one at a time: added if the group has free slots, else in place of the support that adds the least), then pairs among the 5 best. Ranks by gain in the objective (damage by default) and shows defense, mana/spirit and attribute side effects, plus what each current support adds. The answer must say it is a limited search (see 'search': candidates evaluated, time, config), not a global optimum.",
      inputSchema: obj({
        build: BUILD,
        revision: REVISION,
        group: { type: ['integer', 'string'], minimum: 1, maximum: 200, pattern: '^file:[0-9]{1,4}$', description: 'Skill group index from list_skills (a file:N group is not calculated by PoB2 and is refused). Default: the main skill group.' },
        objective: { ...OBJECTIVE, description: 'What to rank by (default damage).' },
        max_candidates: { type: 'integer', minimum: 1, maximum: 600, description: 'Most single supports to simulate (default 300: usually all compatible ones).' },
        max_supports: { type: 'integer', minimum: 1, maximum: 10, description: 'Support sockets the skill gem has (default 5). With fewer supports than this, candidates are added; otherwise they replace the weakest.' },
        combos: { type: 'boolean', description: 'Also try pairs among the 5 best singles (default true).' },
        top: { type: 'integer', minimum: 1, maximum: 30, description: 'Rows in the ranking (default 10; one per support family).' },
        time_limit_s: TIME_LIMIT(20, 90),
      }),
      timeoutMs: 240_000,
      handler: (args, ctx) => optimizeSupports(ctx, args),
    },
    {
      name: 'suggest_passives',
      description:
        "Suggest where to spend the next N passive points for an objective (damage, defense or balanced), simulated by PoB2 without changing the saved build. Greedy search: each step measures the whole path to every reachable notable (and nearby small passives; keystones only with include_keystones) and takes the best gain per point. Every candidate shows its effect on damage, EHP and max hit, not only the objective. A candidate that drops damage, EHP or max hit by more than max_tradeoff_pct (default 5) is never picked: it is listed in strong_tradeoffs with the reason. Returns the steps with measured gains, the best first-step alternatives, the strong trade-offs, and what the search does not cover (attribute node choices, weapon-set passives, jewels, ascendancy). Present strong trade-offs apart from the suggestion, with their drawback. The answer must say it is a limited greedy search, not a global optimum.",
      inputSchema: obj(
        {
          build: BUILD,
          revision: REVISION,
          points: { type: 'integer', minimum: 1, maximum: 40, description: 'Passive points to spend.' },
          objective: { ...OBJECTIVE, description: 'What to maximize (default damage).' },
          attribute: { type: 'string', enum: ['str', 'dex', 'int'], description: 'Attribute for the attribute nodes on the paths (default: PoB default, Strength).' },
          exclude: { type: 'array', maxItems: 100, items: { type: 'integer' }, description: 'Node ids never to target.' },
          max_candidates: { type: 'integer', minimum: 1, maximum: 1500, description: 'Most targets measured per step (default 250, nearest first).' },
          small_reach: { type: 'integer', minimum: 0, maximum: 5, description: 'Small passives count as targets only up to this many points away (default 2).' },
          alternatives: { type: 'integer', minimum: 1, maximum: 15, description: 'First-step alternatives to list (default 8; each one is measured with the full calculation).' },
          verify_top: { type: 'integer', minimum: 1, maximum: 20, description: 'Best estimated candidates per step that are allocated for real and measured with the full calculation before choosing (default 6).' },
          include_keystones: { type: 'boolean', description: 'Also target keystones (default false: they usually trade a large drawback for their gain).' },
          max_tradeoff_pct: { type: 'number', minimum: 0, maximum: 100, description: 'Largest drop in damage, EHP or max hit (percent) a suggestion may cause (default 5); worse candidates go to strong_tradeoffs. 100 turns the filter off.' },
          time_limit_s: TIME_LIMIT(20, 90),
        },
        ['points'],
      ),
      timeoutMs: 240_000,
      handler: (args, ctx) => suggestPassives(ctx, args),
    },
    ...require('./plan-audit.cjs').createTools(),
    {
      name: 'rank_upgrade_candidates',
      description:
        'Rank a list of items (text copied from the game, English client) as upgrades for a build: each item is simulated by PoB2 in every compatible slot with the same simulation config, without changing the saved build. Returns the ranking by gain in the objective, gain per unit of currency when prices are given (converted with the market service when available), the Pareto frontier damage x defense x cost, and the items that failed to parse. Optional budget marks what fits.',
      inputSchema: obj(
        {
          build: BUILD,
          revision: REVISION,
          items: {
            type: 'array',
            minItems: 1,
            maxItems: 20,
            items: obj(
              {
                text: { type: 'string', minLength: 10, maxLength: 20_000, description: 'Item text exactly as copied from the game.' },
                price: PRICE,
                label: { type: 'string', maxLength: 80, description: 'Short name to refer to the item.' },
                slot: { type: 'string', maxLength: 40, description: "Optional PoB slot: 'Helmet', 'Ring 1'..." },
              },
              ['text'],
            ),
          },
          budget: PRICE,
          currency: { ...CURRENCY, description: 'Currency to compare prices in (default: the budget currency, else the first price).' },
          league: { type: 'string', maxLength: 80, description: 'League for price conversion (default: the market service default).' },
          objective: { ...OBJECTIVE, description: 'What to rank by (default balanced: mean of damage and defense change).' },
          time_limit_s: TIME_LIMIT(90, 200),
        },
        ['items'],
      ),
      timeoutMs: 300_000,
      handler: (args, ctx) => rankUpgradeCandidates(ctx, args),
    },
    ...require('./plan-reference.cjs').createReferenceTools(),
    {
      name: 'diagnose_build',
      description:
        'Diagnose a build: prioritized problems with the PoB2 number behind each one (unmet attributes, over-reservation, mana cost above pool, resistances below cap and by how much, weak maximum hit per damage type, small life/ES pool or little mitigation for the level, mana sustain, empty slots, gems this PoB2 version does not know). Each problem says if its threshold is engine data or a rule of thumb (basis), with a short suggestion.',
      inputSchema: obj({ build: BUILD, revision: REVISION }),
      timeoutMs: 240_000,
      handler: (args, ctx) => diagnoseBuild(ctx, args),
    },
    ...require('./plan-scale.cjs').createScaleTools(),
    {
      name: 'create_progression_plan',
      description:
        'Create a leveling plan from a finished (target) build and save it: checkpoints by character level (campaign, early maps, endgame) with the passives to take in order, the gems and supports usable at that level and their attribute needs, and gear priorities. Each part says if it comes from the PoB2 engine or is a heuristic (provenance). Read it later with get_progression_plan, adjust with update_progression_plan.',
      inputSchema: obj({
        build: BUILD,
        revision: REVISION,
        objective: { ...OBJECTIVE, description: 'What to take first when ordering notables (default balanced).' },
        checkpoint_levels: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'integer', minimum: 2, maximum: 99 }, description: 'Character levels that close a checkpoint (default 12, 24, 36, 48, 60, 70, 80, 90; the target level is always last).' },
        bonus_points: { type: 'integer', minimum: 0, maximum: 60, description: 'Quest passive points by the end of the campaign (default: inferred from the target tree: points beyond level - 1).' },
        title: { type: 'string', maxLength: 120 },
        time_limit_s: TIME_LIMIT(30, 120),
      }),
      timeoutMs: 240_000,
      handler: (args, ctx) => createProgressionPlan(ctx, args),
    },
    {
      name: 'get_progression_plan',
      description: 'Read a saved progression plan (by id, or the latest one of a build; default the active build), or list all plans with list: true.',
      inputSchema: obj({ plan: PLAN_ID, build: BUILD, list: { type: 'boolean', description: 'List all saved plans (brief).' } }),
      handler: (args, ctx) => getProgressionPlan(ctx, args),
    },
    {
      name: 'update_progression_plan',
      description:
        'Adjust a saved progression plan: title, notes, the player\'s current level (returns the current checkpoint), checkpoint done/notes. New checkpoint_levels, bonus_points or objective recompute the plan with the engine on the same build revision, keeping notes and done flags of checkpoints that end at the same level. Each update is recorded in the plan history.',
      inputSchema: obj(
        {
          plan: PLAN_ID,
          title: { type: 'string', maxLength: 120 },
          notes: { type: 'string', maxLength: 4000 },
          current_level: { type: 'integer', minimum: 1, maximum: 100 },
          checkpoints: {
            type: 'array',
            maxItems: 20,
            items: obj({ index: { type: 'integer', minimum: 1, maximum: 20 }, done: { type: 'boolean' }, notes: { type: 'string', maxLength: 2000 } }, ['index']),
          },
          checkpoint_levels: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'integer', minimum: 2, maximum: 99 } },
          bonus_points: { type: 'integer', minimum: 0, maximum: 60 },
          objective: OBJECTIVE,
          time_limit_s: TIME_LIMIT(30, 120),
        },
        ['plan'],
      ),
      timeoutMs: 240_000,
      handler: (args, ctx) => updateProgressionPlan(ctx, args),
    },
    {
      name: 'simulate_progression',
      description:
        "Measure a build at earlier levels (milestones), each one calculated by PoB2: the passives that level's points pay for, gems lowered to the level the character can use (unusable ones turned off), the enemy of that point of the campaign (or the current simulation config from the endgame on) and the gear you say. Returns one row per milestone plus the target, with damage, life, EHP, resistances, what was kept and what was dropped, and `hypotheses`: what the tool ASSUMED and PoB2 does not know (the order the passives are taken, when ascendancy points arrive, the gear worn). Always tell the player those hypotheses. Gear: by default each milestone is measured WITHOUT equipment (say 'sem equipamento'); gear 'target_usable' keeps the target build's items the character can already equip, 'target' keeps them all, and milestones[].items gives the items of that level (game text). passive_order gives the order the player takes the passives (names or ids, earliest first); without it the order is a heuristic. Nothing is saved. Unlike create_progression_plan (a checklist of what to take), this one measures.",
      inputSchema: obj({
        build: BUILD,
        revision: REVISION,
        levels: { type: 'array', minItems: 1, maxItems: MAX_MILESTONES, items: { type: 'integer', minimum: 1, maximum: 100 }, description: 'Milestone levels (default 20, 40, 60, 80). The build as it is (its own level) is always the last row.' },
        milestones: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_MILESTONES,
          description: 'Milestones with their own gear or points, instead of `levels`.',
          items: obj(
            {
              level: { type: 'integer', minimum: 1, maximum: 100 },
              gear: { type: 'string', enum: GEAR_MODES },
              items: {
                type: 'array',
                maxItems: 14,
                items: obj({ slot: { type: 'string', maxLength: 40 }, item_text: { type: 'string', minLength: 10, maxLength: 8000, description: 'Item text copied from the game (English client).' } }, ['item_text']),
                description: 'Items worn at this milestone, equipped on top of the gear mode.',
              },
              passive_points: { type: 'integer', minimum: 0, maximum: 200, description: 'Passive points at this level, when the player knows the real number.' },
              ascendancy_points: { type: 'integer', minimum: 0, maximum: 8, description: 'Ascendancy points at this level, when the player knows the real number.' },
            },
            ['level'],
          ),
        },
        gear: { type: 'string', enum: GEAR_MODES, description: "Gear at every milestone without its own: none (default, no equipment), target_usable (the target's items the character can already equip) or target (all of them, even above its level)." },
        enemy: { type: 'string', enum: ['campaign', 'current'], description: "campaign (default): a normal monster of the character's level with that act's resistance penalty, by PoB2's own table; current: the current simulation config, enemy level capped to the character level." },
        passive_order: { type: 'array', maxItems: 200, items: { type: ['string', 'integer'], maxLength: 80 }, description: 'Passives in the order the player takes them (names or node ids). Their paths come with them; the rest follows the heuristic.' },
        objective: { ...OBJECTIVE, description: 'What the heuristic passive order favors (default balanced).' },
        quest_rewards: { type: 'boolean', description: "Turn off the campaign quest rewards of areas above each milestone's level (default true)." },
        time_limit_s: TIME_LIMIT(60, 180),
      }),
      timeoutMs: 300_000,
      handler: (args, ctx) => simulateProgression(ctx, args),
    },
    {
      name: 'export_build_planner',
      description:
        "Export a build to the Path of Exile 2 in-game Build Planner format (.build JSON, format version 1, experimental), produced by PoB2's own exporter. One loadout per file (passive tree, skill set, item set; default the active ones). Passive ids come from PoB2's tree data: trees 0_1-0_3 have none (no passives in the file unless convert_tree); 0_4, 0_5 and 1_0 have them (PoB2 0.25.0 had node names in the 1_0 tree, PoB2 issue #2728, fixed in 0.26.0; the tool warns when it sees that). Gems this PoB2 version does not know are left out and listed in unrecognized_gems. With plan, passives get level ranges from that progression plan. Returns the file content, a suggested file name and the game's BuildPlanner folder; it writes nothing (use save_build_planner_file after the player agrees).",
      inputSchema: obj({
        build: BUILD,
        revision: REVISION,
        name: { type: 'string', minLength: 1, maxLength: 120, description: 'Build name shown in the game (default: the copilot build name).' },
        author: { type: 'string', maxLength: 80 },
        description: { type: 'string', maxLength: 2000 },
        tree_set: { type: 'integer', minimum: 1, maximum: 200, description: 'Passive tree set index (default active; listed in sets).' },
        skill_set: { type: 'integer', minimum: 1, maximum: 200, description: 'Skill set id (default active).' },
        item_set: { type: 'integer', minimum: 1, maximum: 200, description: 'Item set id (default active).' },
        use_generated_item_text: { type: 'boolean', description: 'Describe equipped items in the slot hints when they have no note (default true, as PoB2).' },
        plan: { ...PLAN_ID, description: 'Progression plan whose levels go into passive level_interval.' },
        convert_tree: { type: 'string', pattern: '^(latest|[0-9]{1,2}_[0-9]{1,2})$', description: "Convert the passive tree first, only for this file (PoB2's own conversion; passives missing in the new tree are dropped): 'latest' or a version like '0_5' (see tree.available). Trees 0_1-0_3 have no passive ids in PoB2." },
      }),
      timeoutMs: 240_000,
      handler: (args, ctx) => exportBuildPlanner(ctx, args),
    },
    {
      name: 'save_build_planner_file',
      description:
        "Write a .build file (content from export_build_planner) into the Path of Exile 2 BuildPlanner folder (Documents/My Games/Path of Exile 2/BuildPlanner, or directory), where the game picks it up. Only after the player explicitly agreed: confirm must be true. Never replaces an existing file unless overwrite is true (ask the player first; the old file is backed up in the copilot data folder).",
      inputSchema: obj(
        {
          content: { type: 'string', minLength: 2, maxLength: 2_000_000, description: 'The .build JSON (export_build_planner content).' },
          file_name: { type: 'string', minLength: 1, maxLength: 200, description: 'File name (default: the build name + .build).' },
          directory: { type: 'string', minLength: 3, maxLength: 1000, description: 'Absolute folder (default: the game BuildPlanner folder).' },
          confirm: { type: 'boolean', description: 'Must be true: the player agreed to write this file.' },
          overwrite: { type: 'boolean', description: 'Replace an existing file with the same name (default false; ask the player first).' },
        },
        ['content', 'confirm'],
      ),
      handler: (args, ctx) => saveBuildPlannerFile(ctx, args),
    },
    ...require('./plan-origin.cjs').createTools(),
  ];
}

module.exports = { createTools };
