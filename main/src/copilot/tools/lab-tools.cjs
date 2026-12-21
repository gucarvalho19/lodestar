'use strict';
/**
 * Build Lab tools (group `lab`): structured changes, branches, diffs and experiment campaigns. All of them are thin
 * wrappers over ctx.services.lab (lab/lab.cjs); every number is PoB2's. Results that the screen can draw carry
 * `view = { type, ... }` with ids only (the screen reads the data again by id, also for a conversation read from disk).
 */
const { CopilotError, CODES } = require('../errors.cjs');
const { CHANGE_TYPES, MAX_CANDIDATES } = require('../lab/lab.cjs');
const { createScenarioTools, SCENARIO, MODIFIER_LINES } = require('./lab-scenarios.cjs');

const BUILD = { type: 'string', minLength: 1, maxLength: 200, description: 'Build id or name (see list_builds). Omit to use the active build.' };
const REVISION = { type: 'string', pattern: '^r[1-9][0-9]{0,5}$', description: 'Revision id (r1, r2...).' };
const BRANCH = { type: 'string', minLength: 1, maxLength: 40, description: "Branch name (lowercase letters, digits, '-', '.', '_')." };
const EXPERIMENT = { type: 'string', pattern: '^exp-[a-z0-9]{6,20}$', description: 'Experiment id (exp-...).' };
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

const CHANGE = {
  type: 'object',
  description:
    "One change. allocate_passive / deallocate_passive: node (id or exact name); allocating takes the shortest path PoB2 finds from the tree as it is, and `attribute` (str, dex, int) picks the attribute of the attribute nodes on that path. set_gem: group, gem (name), gem_index to replace (omit to add), level (default: the highest the character can use), quality. remove_gem: group, gem_index. add_skill_group: gems (the skill gem first, then its supports; each a name or { gem, level, quality }), label, main (true = make it the main skill), include_in_full_dps. A group added here counts in PoB2's Full DPS only while it is the main skill; include_in_full_dps true counts it too (only when the player uses both skills together), false keeps it out. set_full_dps: group, include_in_full_dps (true, false, or null = back to that rule; the groups of an imported build keep the player's marks). remove_skill_group: group. equip_item: item_text (game text, English client), slot (omit for the first compatible slot). unequip_item: slot. set_config: key (PoB Configuration variable), value (null = PoB default). set_level: level. set_main_skill: group. set_ascendancy: name (an ascendancy of the build's class, or 'None'; the nodes of the previous ascendancy are dropped). custom_modifiers: lines (HYPOTHETICAL modifiers, effects the player does not have, read by PoB2's Custom Modifiers box), mode add (default), replace or clear. Group and gem indexes come from list_skills (the same numbers PoB2 and calc_stats.full_dps use) and refer to the build as the earlier changes of the same list left it; a group list_skills shows as file:N (loaded false) is not calculated by PoB2 and a change to it is refused, never sent to another group.",
  properties: {
    type: { type: 'string', enum: CHANGE_TYPES },
    node: { type: ['integer', 'string'] },
    group: { type: ['integer', 'string'], minimum: 1, maximum: 200, pattern: '^file:[0-9]{1,4}$' },
    gem_index: { type: 'integer', minimum: 1, maximum: 20 },
    gem: { type: 'string', minLength: 2, maxLength: 80 },
    level: { type: 'integer', minimum: 1, maximum: 100 },
    quality: { type: 'integer', minimum: 0, maximum: 23 },
    slot: { type: 'string', maxLength: 40 },
    item_text: { type: 'string', minLength: 10, maxLength: 8000 },
    key: { type: 'string', maxLength: 80 },
    value: { type: ['string', 'number', 'boolean', 'null'] },
    attribute: { type: 'string', enum: ['str', 'dex', 'int'] },
    gems: {
      type: 'array',
      minItems: 1,
      maxItems: 8,
      items: {
        type: ['string', 'object'],
        minLength: 2,
        maxLength: 80,
        properties: { gem: { type: 'string', minLength: 2, maxLength: 80 }, level: { type: 'integer', minimum: 1, maximum: 40 }, quality: { type: 'integer', minimum: 0, maximum: 23 } },
        required: ['gem'],
        additionalProperties: false,
      },
    },
    label: { type: 'string', maxLength: 60 },
    main: { type: 'boolean' },
    name: { type: 'string', maxLength: 60 },
    lines: MODIFIER_LINES,
    mode: { type: 'string', enum: ['add', 'replace', 'clear'] },
    include_in_full_dps: { type: ['boolean', 'null'] },
  },
  required: ['type'],
  additionalProperties: false,
};
const CHANGES = { type: 'array', minItems: 1, maxItems: 40, items: CHANGE };
const HYPOTHESIS = {
  type: 'object',
  description: 'Why this is worth testing. Recorded with the result; never treated as a fact.',
  properties: {
    title: { type: 'string', maxLength: 120 },
    rationale: { type: 'string', maxLength: 600, description: 'The mechanism expected to make it work.' },
    mechanics: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 60 }, description: 'Mechanics involved (e.g. "freeze", "crit", "energy shield").' },
    success_condition: { type: 'string', maxLength: 240, description: 'What result would confirm it (e.g. "DPS up at least 5% with EHP loss under 10%").' },
    evidence: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 240 }, description: 'Where the idea came from: tool results, wiki pages, game data lines.' },
    exotic: { type: 'boolean', description: 'True for an off-meta or low-confidence idea: the lab keeps the best exotic candidate among the finalists.' },
  },
  additionalProperties: false,
};

const SCENARIO_ARG = { ...SCENARIO, description: `Measure under this scenario instead of the current simulation config. ${SCENARIO.description} list_scenarios shows the presets and the saved ones.` };

/** A scenario argument -> what lab calls take: the engine simulation override and a short record of the scenario. */
function scenarioArgs(ctx, scenario) {
  if (scenario === undefined || scenario === null) return {};
  const svc = ctx?.services?.scenarios;
  if (!svc) throw new CopilotError(CODES.UNAVAILABLE, 'Scenarios are not available.');
  const r = svc.resolve(scenario);
  return { simulation: r.simulation, scenario: { name: r.name, origin: r.origin, definition: r.scenario, hypothetical: r.hypothetical } };
}

function labOf(ctx) {
  const lab = ctx?.services?.lab;
  if (!lab) throw new CopilotError(CODES.UNAVAILABLE, 'The Build Lab is not available.');
  return lab;
}

const pctText = (v) => (v === null || v === undefined ? '?' : `${v > 0 ? '+' : ''}${v}%`);

/** The experiment as the model reads it: every candidate in a few fields, the numbers of the finalists in full. */
function experimentForModel(exp, lab) {
  const finalists = new Set(exp.finalists || []);
  const candidates = exp.candidates.map((c) => ({
    id: c.id,
    title: c.title,
    status: c.status,
    evidence: c.evidence,
    exotic: !!c.hypothesis?.exotic,
    ...(c.status === 'simulated'
      ? {
          damage_change_pct: c.primary?.pct ?? null,
          defense_change_pct: c.defense?.pct ?? null,
          max_hit_change: c.max_hit?.pct !== null && c.max_hit?.pct !== undefined ? { type: c.max_hit.type, pct: c.max_hit.pct } : null,
          score: c.score ?? null,
          verdict: c.verdict || null,
          feasible: c.feasible !== false,
          pareto: !!c.pareto,
          finalist: finalists.has(c.id),
          ...(c.kept_as ? { kept_as: c.kept_as } : {}),
          ...(c.dominated_by ? { dominated_by: c.dominated_by } : {}),
          ...(c.violations?.length ? { violations: c.violations } : {}),
          ...(c.warnings?.length ? { warnings: c.warnings } : {}),
          ...(finalists.has(c.id) ? { metrics: c.metrics, primary: c.primary, defense: c.defense, changes: (c.change_list || []).map((x) => x.text) } : {}),
          ...(c.promoted ? { promoted: c.promoted } : {}),
          ...(c.judgment ? { judgment: c.judgment } : {}),
          ...(c.hypothetical?.length ? { hypothetical: c.hypothetical } : {}),
        }
      : { reasons: c.reasons || [], ...(c.modifiers?.length ? { modifiers: c.modifiers.map((l) => ({ line: l.line, status: l.status, ...(l.reason ? { reason: l.reason } : {}) })) } : {}) }),
  }));
  const hypothetical = exp.candidates.some((c) => c.hypothetical?.length) || !!exp.scenario?.definition?.custom_modifiers?.length;
  const done = exp.status !== 'running' && exp.status !== 'queued';
  return {
    experiment: exp.id,
    title: exp.title,
    status: exp.status,
    running: lab.isRunning(exp.id),
    stop_reason: exp.stop_reason || null,
    progress: exp.progress,
    round: exp.round,
    parent_experiment: exp.parent_experiment || null,
    build: exp.build,
    base: exp.base,
    objective: exp.objective,
    constraints: exp.constraints,
    baseline: exp.baseline,
    ...(exp.scenario ? { scenario: { name: exp.scenario.name || null, definition: exp.scenario.definition || null, ...(exp.scenario.modifiers ? { modifiers: exp.scenario.modifiers } : {}), ...(exp.scenario.campaign ? { campaign: exp.scenario.campaign } : {}) } } : {}),
    hypothetical,
    candidates,
    finalists: exp.finalists || [],
    frontier: exp.frontier || [],
    ...(exp.decision ? { decision: exp.decision } : {}),
    summary: done
      ? `${exp.candidates.filter((c) => c.status === 'simulated').length} of ${exp.candidates.length} candidates simulated, ${(exp.finalists || []).length} finalist(s)`
      : `running: ${exp.progress.done} of ${exp.progress.total} candidates done`,
    next: done
      ? 'Explain the finalists and the useful failures with these numbers only. promote_experiment_candidate keeps one as a branch; run_experiment with parent_experiment starts a refinement round (combine or vary the best ideas: a combination is a new candidate and is simulated as a whole).'
      : `Still running. Call get_experiment with experiment '${exp.id}' and wait_s to wait for it.`,
    view: { type: 'experiment', experiment: exp.id, build: exp.build.id },
    notes: [
      'Each candidate was applied alone on the base revision and measured by PoB2 under the same simulation config as the baseline.',
      'Best among the candidates tested, not a global optimum. PoB2 is a calculator, not the game: a number here does not prove the build plays well.',
      ...(hypothetical ? ['Candidates with `hypothetical` lines (or a scenario with custom modifiers) include effects the player does NOT have: present them as "what if". A candidate whose modifier line PoB2 did not read is unsupported: "not verified", never "does not work".'] : []),
      ...(exp.decision?.judged
        ? ["`judgment` on a candidate is the opinion of a decision model (Jev) about the simulated result, not a measurement: goal_fit (0 to max), upkeep_risk (0 to 1: the gain leans on something the build must keep up) and mechanism_explains (0 to 1). It only changed the order of the finalists. Say it as a judgment ('o Jev avalia...'), never as a fact, and check a high upkeep_risk yourself with the knowledge tools."]
        : []),
    ],
    warnings: exp.baseline_warnings || [],
    assumptions: exp.assumptions,
    source: exp.source,
    as_of: exp.finished_at || exp.updated_at || exp.created_at,
  };
}

function createTools() {
  return [
    {
      name: 'apply_build_changes',
      description:
        "Apply a list of changes (passives, gems and skill groups, items, config, level, ascendancy, hypothetical modifiers) to a build and measure before/after in PoB2, all changes together. Without save nothing is written (a what-if). With save: true the result becomes a NEW revision on `branch` (created from the base revision when it does not exist); the original is never overwritten. Saving on 'main' or on the build's current branch asks the player first; saving on another branch does not. Prefer a branch for anything experimental. A save is all or nothing: when a change cannot be applied as asked, nothing is written (no revision, no new branch) and the error has details.reason 'changes-not-applied' with `failed` (by the change's number in the list, and why), `would_apply` and `already_as_asked`. Without save, `not_applied` lists the changes that are not in the numbers. For \"what if I had this effect\": a custom_modifiers change with the modifier lines; the result lists each line as recognized or unsupported (PoB2 did not read it: not verified, never counted), `hypothetical.active` marks the numbers as a scenario the player does not have, and such a result is never saved on 'main' (only on another branch, where it stays marked). `scenario` measures before and after under a scenario (a boss, a condition) instead of the current simulation config.",
      inputSchema: obj(
        {
          build: BUILD,
          revision: { ...REVISION, description: 'Base revision. Omit for the head of `branch`, or the current revision.' },
          branch: { ...BRANCH, description: 'Branch to work on (and to save to). Omit for the current branch.' },
          changes: CHANGES,
          save: { type: 'boolean', default: false },
          label: { type: 'string', maxLength: 120, description: 'Short name of the new revision.' },
          hypothesis: HYPOTHESIS,
          scenario: SCENARIO_ARG,
        },
        ['changes'],
      ),
      timeoutMs: 240_000,
      async confirm(args, ctx) {
        if (!args.save) return null;
        const engine = ctx.services.engine;
        let current = 'main';
        try {
          current = engine.getBuild(args.build).current_branch || 'main';
        } catch {
          /* the call itself reports a bad build */
        }
        const target = String(args.branch || current).toLowerCase();
        if (target !== 'main' && target !== current) return null;
        return `Save ${args.changes.length} change(s) as a new revision on branch '${target}'${args.label ? ` ("${args.label}")` : ''}? The previous revision stays in the history.`;
      },
      async handler(args, ctx) {
        const { scenario, ...rest } = args;
        const out = await labOf(ctx).applyChanges({ ...rest, ...scenarioArgs(ctx, scenario) });
        return {
          ...out,
          summary: `${out.applied} change(s) ${out.saved ? `saved as ${out.revision.id} on '${out.revision.branch}'` : 'simulated (not saved)'}${out.hypothetical?.active ? ', HYPOTHETICAL scenario' : ''}: damage ${pctText(out.primary.pct)}, defense ${pctText(out.defense.pct)}`,
          view: out.saved ? { type: 'comparison', build: out.build.id, a: out.build.revision, b: out.revision.id } : undefined,
        };
      },
    },
    {
      name: 'create_build_branch',
      description: 'Create a branch of a build at a revision (default: the current one), to try an idea without touching the original. No revision is written. checkout: true also makes it the current branch.',
      inputSchema: obj({ build: BUILD, name: BRANCH, from_revision: REVISION, note: { type: 'string', maxLength: 400 }, checkout: { type: 'boolean', default: false } }, ['name']),
      async handler(args, ctx) {
        const engine = ctx.services.engine;
        const out = await engine.createBranch(args.build, args.name, { from: args.from_revision, note: args.note, checkout: args.checkout });
        return { build: { id: out.build.id, name: out.build.name }, branch: out.branch, current_branch: out.build.current_branch, view: { type: 'version_graph', build: out.build.id }, as_of: new Date().toISOString(), source: 'copilot build store' };
      },
    },
    {
      name: 'list_build_branches',
      description: 'The version graph of a build: its branches (head, base, which is current) and every revision with its parents, label, reason and the changes that produced it.',
      inputSchema: obj({ build: BUILD }),
      async handler(args, ctx) {
        const g = await labOf(ctx).versionGraph(args.build);
        return { ...g, view: { type: 'version_graph', build: g.build.id } };
      },
    },
    {
      name: 'switch_build_branch',
      description: "Make a branch the build's current one: every tool without an explicit revision then works on that branch's head. Nothing is written or lost; switching back is the same call.",
      inputSchema: obj({ build: BUILD, branch: BRANCH }, ['branch']),
      async handler(args, ctx) {
        const out = await ctx.services.engine.switchBranch(args.build, args.branch);
        return { build: { id: out.build.id, name: out.build.name }, current_branch: out.branch.name, current_revision: out.branch.head, view: { type: 'version_graph', build: out.build.id }, as_of: new Date().toISOString(), source: 'copilot build store' };
      },
    },
    {
      name: 'delete_build_branch',
      description: "Remove a branch name (not 'main', not the current branch). Its revisions stay in the history and can still be restored.",
      inputSchema: obj({ build: BUILD, branch: BRANCH }, ['branch']),
      async handler(args, ctx) {
        const out = await ctx.services.engine.deleteBranch(args.build, args.branch);
        return { build: { id: out.build.id, name: out.build.name }, deleted: out.deleted, view: { type: 'version_graph', build: out.build.id }, as_of: new Date().toISOString(), source: 'copilot build store' };
      },
    },
    {
      name: 'merge_build_branch',
      description:
        "Bring a branch into another (default target: the current branch). A merge is never a sum of deltas: mode 'reapply' applies the branch's recorded changes again on the target's head (optionally only some of its revisions) and PoB2 recalculates the combined build; mode 'adopt' takes the branch's build as it is. The result is a new revision on the target with both parents, with before/after numbers. A reapply is saved all or nothing: a change the target does not take refuses the merge (details.reason 'changes-not-applied', each failed change with its revision). A recorded change that points at a skill group goes to the same group in the target, found by its skill (and, for a group an item or passive grants, its source) and its gems, even when the target numbers it differently (converted_groups lists those); when the target no longer has that group (GROUP_NOT_IN_TARGET) or has more than one it cannot tell apart (GROUP_AMBIGUOUS, with candidates), the merge is refused. In that group, a set_gem or remove_gem recorded on a gem_index goes to the same gem (by its name), wherever it sits on the target (converted_gems lists those); when the group no longer has that gem there (GEM_NOT_IN_TARGET) or has more than one it cannot tell apart (GEM_AMBIGUOUS, with candidates), the merge is refused. Asks the player first.",
      inputSchema: obj(
        {
          build: BUILD,
          from: { ...BRANCH, description: 'Branch to bring in.' },
          into: { ...BRANCH, description: 'Target branch. Omit for the current branch.' },
          mode: { type: 'string', enum: ['reapply', 'adopt'], default: 'reapply' },
          revisions: { type: 'array', maxItems: 40, items: REVISION, description: "reapply only: the revisions of `from` to bring (selective merge). Omit for all of them." },
          label: { type: 'string', maxLength: 120 },
        },
        ['from'],
      ),
      timeoutMs: 240_000,
      async confirm(args) {
        return `Merge branch '${args.from}' into '${args.into || 'the current branch'}' (${args.mode || 'reapply'})? A new revision is added; nothing is overwritten.`;
      },
      async handler(args, ctx) {
        const out = await labOf(ctx).mergeBranch(args);
        return { ...out, summary: `merged '${out.merged.from}' into '${out.merged.into}' as ${out.revision.id}: damage ${pctText(out.primary.pct)}, defense ${pctText(out.defense.pct)}`, view: { type: 'comparison', build: out.build.id, a: out.revision.parents[0], b: out.revision.id } };
      },
    },
    {
      name: 'diff_build_revisions',
      description:
        "What changed between two revisions of a build (any branches): passives added and removed, skill groups, items per slot, config and level, plus the PoB2 numbers of both under the same simulation config. Each skill group is found on both sides by its skill (and, for a granted group, its source) and its gems, not by its place: gems lists only the groups that changed ('changed' with gems in and out, gem level, quality and on/off, group on/off, main skill, Full DPS; 'removed'; 'added'), each with PoB2's number on each side (group_a, group_b); renumbered lists the groups whose number alone changed. Two identical groups of one skill that nothing tells apart come as removed and added with ambiguous: true.",
      inputSchema: obj({ build: BUILD, a: { ...REVISION, description: 'The "before" revision.' }, b: { ...REVISION, description: 'The "after" revision.' } }, ['a', 'b']),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const out = await labOf(ctx).diffRevisions(args);
        return { ...out, view: { type: 'comparison', build: out.build.id, a: out.a.revision, b: out.b.revision } };
      },
    },
    {
      name: 'run_experiment',
      description:
        `Run a small experiment campaign: up to ${MAX_CANDIDATES} candidates, each a hypothesis with a list of changes, each applied ALONE on the same base revision and measured by PoB2 under the same simulation config. Nothing in the build changes. Returns every candidate with its status (simulated, invalid, unsupported, failed), damage and defense change against the baseline, the Pareto frontier and the finalists; failures are kept with their reason. Candidates must be distinct ideas (crit, conversion, ailments, defense...), and at least one should be exotic. Use the knowledge tools and optimize_supports / suggest_passives to find what to test before calling this. Waits up to wait_s for the result; a longer run keeps going and get_experiment reads it.`,
      inputSchema: obj(
        {
          build: BUILD,
          revision: { ...REVISION, description: 'Base revision. Omit for the head of `branch`, or the current revision.' },
          branch: BRANCH,
          title: { type: 'string', maxLength: 120 },
          goal: { type: 'string', maxLength: 600, description: "The player's goal for this campaign, in their words." },
          objective: { type: 'string', enum: ['damage', 'defense', 'balanced'], default: 'balanced' },
          constraints: obj({
            min_damage_change_pct: { type: 'number', minimum: -100, maximum: 1000, description: 'Lowest acceptable damage change, e.g. -10 = may lose up to 10%.' },
            min_defense_change_pct: { type: 'number', minimum: -100, maximum: 1000, description: 'Lowest acceptable defense (EHP) change, e.g. -10 = may lose up to 10%.' },
            allow_new_problems: { type: 'boolean', description: 'Accept candidates that create a new problem (unmet attributes, lost resistance cap, spirit over-reserved). Default false.' },
          }),
          candidates: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_CANDIDATES,
            items: obj({ title: { type: 'string', minLength: 2, maxLength: 120 }, hypothesis: HYPOTHESIS, changes: CHANGES }, ['title', 'changes']),
          },
          parent_experiment: { ...EXPERIMENT, description: 'The experiment this round refines.' },
          scenario: { ...SCENARIO_ARG, description: `Measure the baseline and every candidate under this scenario instead of the current simulation config. ${SCENARIO.description}` },
          max_finalists: { type: 'integer', minimum: 1, maximum: 8, default: 5 },
          time_limit_s: { type: 'integer', minimum: 20, maximum: 900, default: 240 },
          wait_s: { type: 'integer', minimum: 0, maximum: 100, default: 90 },
        },
        ['candidates'],
      ),
      timeoutMs: 230_000,
      async handler(args, ctx) {
        const lab = labOf(ctx);
        const { scenario, ...rest } = args;
        const exp = await lab.startExperiment({ ...rest, ...scenarioArgs(ctx, scenario) });
        const done = await lab.waitExperiment(exp.id, (args.wait_s ?? 90) * 1000);
        return experimentForModel(done, lab);
      },
    },
    {
      name: 'get_experiment',
      description: 'Read an experiment (status, candidates, finalists), optionally waiting for a running one; or list the experiments of a build with list: true. Add candidate to get one candidate in full (every delta, the hypothesis, the changes).',
      inputSchema: obj({ experiment: EXPERIMENT, candidate: { type: 'string', pattern: '^c[1-9][0-9]?$' }, wait_s: { type: 'integer', minimum: 0, maximum: 100, default: 0 }, list: { type: 'boolean' }, build: BUILD }),
      timeoutMs: 130_000,
      async handler(args, ctx) {
        const lab = labOf(ctx);
        if (args.list || !args.experiment) {
          let buildId;
          try {
            buildId = ctx.services.engine.getBuild(args.build).id;
          } catch {
            buildId = undefined;
          }
          const rows = lab.listExperiments({ build: buildId });
          return { experiments: rows, count: rows.length, as_of: new Date().toISOString(), source: 'copilot build lab' };
        }
        const exp = await lab.waitExperiment(args.experiment, (args.wait_s || 0) * 1000);
        if (args.candidate) {
          const c = exp.candidates.find((x) => x.id === args.candidate);
          if (!c) throw new CopilotError(CODES.NOT_FOUND, `Candidate '${args.candidate}' not found.`, { candidates: exp.candidates.map((x) => x.id) });
          const { ops, ...rest } = c;
          return { experiment: exp.id, baseline: exp.baseline, candidate: rest, view: { type: 'experiment', experiment: exp.id, build: exp.build.id }, assumptions: exp.assumptions, source: exp.source, as_of: exp.updated_at };
        }
        return experimentForModel(exp, lab);
      },
    },
    {
      name: 'cancel_experiment',
      description: 'Stop a running experiment after the candidate in progress. What was already simulated is kept.',
      inputSchema: obj({ experiment: EXPERIMENT }, ['experiment']),
      async handler(args, ctx) {
        const out = labOf(ctx).cancelExperiment(args.experiment);
        return { experiment: out.experiment.id, cancelled: out.cancelled, status: out.cancelled ? 'stopping' : out.experiment.status, view: { type: 'experiment', experiment: out.experiment.id, build: out.experiment.build.id }, as_of: new Date().toISOString(), source: 'copilot build lab' };
      },
    },
    {
      name: 'promote_experiment_candidate',
      description:
        "Keep a simulated candidate of an experiment: it becomes a revision on a branch (default: a new branch named after the experiment), loaded again in PoB2 to confirm the numbers. When the branch moved on since the experiment, the candidate's changes are applied again on its head, all or nothing (details.reason 'changes-not-applied' when one no longer applies); a change to a skill group goes to the same group on the head, and one recorded on a gem_index to the same gem of that group, as in a merge reapply (converted_groups, GROUP_NOT_IN_TARGET, GROUP_AMBIGUOUS; converted_gems, GEM_NOT_IN_TARGET, GEM_AMBIGUOUS). The build's current branch and the original stay as they are; switch_build_branch or merge_build_branch decide what happens next.",
      inputSchema: obj({ experiment: EXPERIMENT, candidate: { type: 'string', pattern: '^c[1-9][0-9]?$' }, branch: BRANCH, label: { type: 'string', maxLength: 120 } }, ['experiment', 'candidate']),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const out = await labOf(ctx).promoteCandidate(args);
        return { ...out, summary: `candidate ${out.candidate.id} saved as ${out.revision.id} on '${out.branch}'`, view: { type: 'version_graph', build: out.build.id } };
      },
    },
    ...createScenarioTools({ CHANGES }),
  ];
}

module.exports = { createTools, experimentForModel, CHANGE, CHANGES };
