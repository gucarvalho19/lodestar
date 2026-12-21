'use strict';
/**
 * Scenario tools of the Build Lab (part of group `lab`, appended by lab-tools.cjs): named scenarios (enemy, conditions,
 * raw PoB Configuration keys, hypothetical modifiers) and the scenario matrix, which measures a build and its variants
 * under several scenarios in one call. Thin wrappers over ctx.services.scenarios (lab/scenarios.cjs); every number is
 * PoB2's. A matrix carries `view = { type: 'scenario_matrix', build, matrix }` (ids only: the screen reads it again).
 */
const { CopilotError, CODES } = require('../errors.cjs');
const { ENEMY_PRESETS, CONDITION_PRESETS, MAX_SCENARIOS, MAX_VARIANTS } = require('../lab/scenarios.cjs');

const BUILD = { type: 'string', minLength: 1, maxLength: 200, description: 'Build id or name (see list_builds). Omit to use the active build.' };
const REVISION = { type: 'string', pattern: '^r[1-9][0-9]{0,5}$', description: 'Revision id (r1, r2...).' };
const BRANCH = { type: 'string', minLength: 1, maxLength: 40, description: "Branch name (lowercase letters, digits, '-', '.', '_')." };
const EXPERIMENT = { type: 'string', pattern: '^exp-[a-z0-9]{6,20}$', description: 'Experiment id (exp-...).' };
const MATRIX = { type: 'string', pattern: '^mx-[a-z0-9]{6,20}$', description: 'Scenario matrix id (mx-...).' };
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

const MODIFIER_LINES = {
  type: 'array',
  minItems: 1,
  maxItems: 20,
  items: { type: 'string', minLength: 3, maxLength: 300 },
  description:
    'Hypothetical modifier lines, one modifier per line, in English exactly as the game writes modifiers on items and passives (e.g. "20% more Damage against Shocked Enemies", "+2 to Level of all Projectile Skills"). PoB2 reads them through its Custom Modifiers box; each line comes back recognized or unsupported.',
};

const SCENARIO_FIELDS = {
  use: { type: 'string', minLength: 1, maxLength: 60, description: 'A saved scenario (name) or a preset id to start from; the other fields add to it.' },
  name: { type: 'string', minLength: 1, maxLength: 60, description: 'Name shown in the table.' },
  enemy: {
    type: 'string',
    enum: ENEMY_PRESETS.map((p) => p.id),
    description: `The enemy. ${ENEMY_PRESETS.map((p) => `${p.id}: ${p.summary}`).join(' ')} Omit to keep the enemy of the current simulation config.`,
  },
  level: { type: 'integer', minimum: 1, maximum: 100, description: "Character level, for enemy 'campaign'." },
  enemy_level: { type: 'integer', minimum: 1, maximum: 100, description: 'Enemy level, when it must differ from the preset.' },
  enemy_resists: {
    type: 'object',
    properties: { fire: { type: 'number', minimum: -200, maximum: 100 }, cold: { type: 'number', minimum: -200, maximum: 100 }, lightning: { type: 'number', minimum: -200, maximum: 100 }, chaos: { type: 'number', minimum: -200, maximum: 100 } },
    additionalProperties: false,
  },
  conditions: { type: 'array', maxItems: 12, items: { type: 'string', enum: CONDITION_PRESETS.map((p) => p.id) }, description: 'Conditions on top of the enemy (PoB Configuration checkboxes).' },
  pob_config: {
    type: 'object',
    additionalProperties: { type: ['boolean', 'number', 'string', 'null'] },
    description: 'Raw PoB Configuration inputs by their PoB variable name (get_simulation_options lists the real keys and values), e.g. {"multiplierRage": 30}. null = PoB default.',
  },
  custom_modifiers: MODIFIER_LINES,
  note: { type: 'string', maxLength: 240 },
};

const SCENARIO = {
  type: ['string', 'object'],
  minLength: 1,
  maxLength: 60,
  description:
    "A scenario: either a string (a saved scenario name, an enemy preset id, a condition preset id, 'campaign:<level>' or 'current' for the current simulation config) or an object describing it inline.",
  properties: SCENARIO_FIELDS,
  additionalProperties: false,
};

function scenariosOf(ctx) {
  const s = ctx?.services?.scenarios;
  if (!s) throw new CopilotError(CODES.UNAVAILABLE, 'Scenarios are not available.');
  return s;
}

const pctText = (v) => (v === null || v === undefined ? '?' : `${v > 0 ? '+' : ''}${v}%`);

/** The matrix as the model reads it: one row per variant, one cell per scenario, numbers PoB2 measured. */
function matrixForModel(run) {
  const cellsOf = (variant) =>
    run.scenarios.map((s) => {
      const c = run.cells.find((x) => x.variant === variant && x.scenario === s.index) || { status: 'skipped' };
      return {
        scenario: s.name,
        status: c.status,
        ...(c.metrics
          ? {
              damage: c.metrics.primary_dps?.value ?? null,
              damage_field: c.metrics.primary_dps?.field ?? null,
              ehp: c.metrics.ehp,
              life: c.metrics.life,
              energy_shield: c.metrics.energy_shield,
              resists: c.metrics.resists,
            }
          : {}),
        ...(c.vs_base ? { vs_base: c.vs_base } : {}),
        ...(c.vs_reference ? { vs_reference: c.vs_reference } : {}),
        ...(c.problems?.length ? { problems: c.problems } : {}),
        ...(c.reasons?.length ? { reasons: c.reasons } : {}),
      };
    });
  // 'unsupported' cells were measured too: PoB2 calculated them and left out the line or key it did not read.
  const notVerified = run.cells.filter((c) => c.status === 'unsupported').length;
  const measured = run.cells.filter((c) => c.status === 'simulated').length + notVerified;
  const counts = { cells: run.cells.length, measured, not_verified: notVerified, not_measured: run.cells.length - measured };
  return {
    matrix: run.id,
    title: run.title,
    build: { ...run.build, revision: run.base.revision, branch: run.base.branch },
    reference_scenario: run.reference,
    scenarios: run.scenarios.map((s) => ({
      name: s.name,
      status: s.status || 'skipped',
      origin: s.origin,
      definition: s.definition,
      hypothetical: !!s.hypothetical,
      ...(s.modifiers?.length ? { modifiers: s.modifiers.map((l) => ({ line: l.line, status: l.status, ...(l.reason ? { reason: l.reason } : {}), ...(l.unparsed ? { unparsed: l.unparsed } : {}) })) } : {}),
      ...(s.campaign ? { campaign: s.campaign } : {}),
      enemy: s.assumptions?.enemy || null,
    })),
    rows: run.variants.map((v) => ({
      variant: v.id,
      title: v.title,
      kind: v.kind,
      ...(v.change_list ? { changes: v.change_list.map((c) => (c.status === 'applied' ? c.text : `${c.text} [${c.status}${c.reason ? `: ${c.reason}` : ''}]`)) } : {}),
      ...(v.converted_groups ? { converted_groups: v.converted_groups } : {}),
      ...(v.converted_gems ? { converted_gems: v.converted_gems } : {}),
      ...(v.hypothetical ? { hypothetical: v.hypothetical } : {}),
      ...(v.modifiers ? { modifiers: v.modifiers.map((l) => ({ line: l.line, status: l.status, ...(l.reason ? { reason: l.reason } : {}) })) } : {}),
      cells: cellsOf(v.id),
    })),
    hypothetical: !!run.hypothetical,
    counts,
    summary:
      `${measured} of ${run.cells.length} cells measured by PoB2` +
      (notVerified ? `, ${notVerified} of them not verified (a modifier line or config key PoB2 did not read is left out of their numbers)` : '') +
      (counts.not_measured ? `, ${counts.not_measured} not measured (skipped, invalid or failed)` : '') +
      `: ${run.variants.length} row(s) x ${run.scenarios.length} scenario(s)${run.hypothetical ? ' (includes hypothetical modifiers)' : ''}`,
    notes: [
      'Every cell was calculated by PoB2: the base revision loaded under that scenario, and each variant applied again on it under the same scenario. vs_base compares a variant with the base in the SAME scenario; vs_reference compares a cell with the same row in the first scenario.',
      "A cell or scenario with status 'unsupported' has a modifier line or a config key PoB2 did not read: its numbers do not include it. Say \"not verified\", never \"does not work\".",
      ...(run.hypothetical ? ['Rows or scenarios marked hypothetical use modifiers the player does NOT have. Present them as "what if", never as the build the player has.'] : []),
    ],
    next: 'Present the table by scenario, name what PoB2 did not read, and keep hypothetical results apart from the real build. save_scenario keeps a scenario for next time.',
    view: { type: 'scenario_matrix', build: run.build.id, matrix: run.id },
    warnings: run.warnings || [],
    source: run.source,
    as_of: run.as_of,
  };
}

/** @param {object} deps deps.CHANGES: the change-list schema of apply_build_changes (lab-tools.cjs owns it). */
function createScenarioTools({ CHANGES } = {}) {
  return [
    {
      name: 'list_scenarios',
      description:
        'The scenarios a build can be measured under: enemy presets (map, map boss, pinnacle, uber, campaign by level, the build\'s own Configuration tab), condition presets (enemy shocked, electrocuted, frozen, armour broken, charges, low life...) with the PoB Configuration keys each one sets, and the scenarios saved by the player or by you. No engine call.',
      inputSchema: obj(),
      async handler(_args, ctx) {
        return scenariosOf(ctx).list();
      },
    },
    {
      name: 'save_scenario',
      description:
        "Save a named scenario for later use (run_scenario_matrix, apply_build_changes and run_experiment take it by name): the enemy, conditions, raw PoB Configuration keys and, optionally, hypothetical modifier lines. Saving with a name that exists replaces it. With a build at hand the config keys are checked against PoB2's own option list (an unknown key refuses the save) and each modifier line comes back recognized or unsupported. A scenario never changes a build: it is how a build is measured.",
      inputSchema: obj({ scenario: { type: 'object', properties: SCENARIO_FIELDS, required: ['name'], additionalProperties: false }, build: BUILD }, ['scenario']),
      timeoutMs: 120_000,
      async handler(args, ctx) {
        const { use, ...fields } = args.scenario;
        const svc = scenariosOf(ctx);
        // `use` is flattened before saving, so the saved scenario does not depend on another one.
        const flat = use ? { ...svc.resolve({ use, ...fields }).scenario, name: fields.name } : fields;
        return svc.save(flat, { build: args.build, by: ctx?.source === 'agent' ? 'agent' : 'player' });
      },
    },
    {
      name: 'delete_scenario',
      description: 'Delete a saved scenario by name. Presets cannot be deleted. Matrices already run with it stay as they are.',
      inputSchema: obj({ name: { type: 'string', minLength: 1, maxLength: 60 } }, ['name']),
      async handler(args, ctx) {
        return scenariosOf(ctx).remove(args.name);
      },
    },
    {
      name: 'run_scenario_matrix',
      description:
        `Measure a build under several scenarios at once and get the table: damage, EHP, life, energy shield and resistances per scenario, all from PoB2. Up to ${MAX_SCENARIOS} scenarios (presets, saved ones or inline) and, optionally, up to ${MAX_VARIANTS} variants of the build measured next to it: change sets given in \`variants\` (same change format as apply_build_changes, including custom_modifiers for a "what if I had this effect") and/or the candidates of an experiment (default: its finalists). Use it for "how does this do against a boss, in maps and with the enemy shocked?" in one call. Nothing is saved to the build. The first scenario is the reference column.`,
      inputSchema: obj(
        {
          build: BUILD,
          revision: { ...REVISION, description: 'Base revision. Omit for the head of `branch`, or the current revision.' },
          branch: BRANCH,
          title: { type: 'string', maxLength: 140 },
          scenarios: { type: 'array', minItems: 1, maxItems: MAX_SCENARIOS, items: SCENARIO },
          variants: {
            type: 'array',
            maxItems: MAX_VARIANTS,
            items: obj({ title: { type: 'string', minLength: 2, maxLength: 80 }, changes: CHANGES || { type: 'array', minItems: 1, maxItems: 40, items: { type: 'object' } } }, ['title', 'changes']),
            description: 'Variants of the build to measure in every scenario: each is a title and a list of changes (the apply_build_changes change format).',
          },
          experiment: { ...EXPERIMENT, description: 'Measure candidates of this experiment as variants.' },
          candidates: { type: 'array', maxItems: MAX_VARIANTS, items: { type: 'string', pattern: '^c[1-9][0-9]?$' }, description: 'Candidate ids of `experiment` (default: its finalists).' },
          time_limit_s: { type: 'integer', minimum: 20, maximum: 600, default: 180 },
        },
        ['scenarios'],
      ),
      timeoutMs: 620_000,
      async handler(args, ctx) {
        const run = await scenariosOf(ctx).runMatrix(args);
        return matrixForModel(run);
      },
    },
    {
      name: 'get_scenario_matrix',
      description: 'Read a scenario matrix that was run before (by id), or list the matrices of a build with list: true.',
      inputSchema: obj({ matrix: MATRIX, list: { type: 'boolean' }, build: BUILD }),
      async handler(args, ctx) {
        const svc = scenariosOf(ctx);
        if (args.list || !args.matrix) {
          let buildId;
          try {
            buildId = ctx.services.engine.getBuild(args.build).id;
          } catch {
            buildId = undefined;
          }
          const rows = svc.listRuns({ build: buildId });
          return { matrices: rows, count: rows.length, as_of: new Date().toISOString(), source: 'copilot build lab' };
        }
        return matrixForModel(svc.getRun(args.matrix));
      },
    },
  ];
}

module.exports = { createScenarioTools, matrixForModel, SCENARIO, SCENARIO_FIELDS, MODIFIER_LINES };
