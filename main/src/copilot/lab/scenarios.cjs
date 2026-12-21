'use strict';
/**
 * Build Lab: named scenarios and the scenario matrix.
 *
 * A scenario is a name plus a simulation config: the enemy (map, boss, pinnacle, campaign by level, the build's own
 * Configuration tab), conditions (enemy shocked, charges, low life...), raw PoB Configuration keys and, optionally,
 * hypothetical modifier lines (PoB2's Custom Modifiers box). Scenarios never change a build: they are how it is measured.
 *
 *   const scenarios = createScenarios({ engine, store, lab });
 *   scenarios.list()                                              // presets + the ones saved by the player or the agent
 *   scenarios.resolve('pinnacle')                                 // -> { name, simulation } for engine calls
 *   await scenarios.runMatrix({ build, scenarios: ['map', 'pinnacle', { enemy: 'map', conditions: ['enemy_shocked'] }] })
 *
 * Every number of a matrix comes from PoB2: the base revision is loaded once per scenario (engine.snapshot) and each
 * variant is its change set applied again under that scenario (engine.applyChanges). Nothing is added up or estimated.
 * Saved scenarios live in <dataDir>/copilot/scenarios.json; matrix runs in scenario-runs/<id>.json (the screen reads a
 * run again by its id). Pure Node.js (no Electron).
 *
 * The preset keys are PoB2 Configuration variables (Modules/ConfigOptions.lua): the engine test checks each one against
 * the player's PoB2, and a key PoB2 does not know is reported in the result, never applied in silence.
 */
const crypto = require('node:crypto');
const { CopilotError, CODES, isCopilotError } = require('../errors.cjs');
const { change, defenseChange } = require('../optimize/common.cjs');

const MAX_SAVED = 60;
const MAX_SCENARIOS = 8;
const MAX_VARIANTS = 5;
const MAX_RUNS_KEPT = 40;
const RUN_ID_RE = /^mx-[a-z0-9]{6,20}$/;
const ENEMY_RESIST_KEYS = { enemyFireResist: null, enemyColdResist: null, enemyLightningResist: null, enemyChaosResist: null };

/**
 * Enemy presets. `simulation` goes to the engine as it is; a null in pob_config means "PoB2's own default for that
 * option" (so the pinnacle presets get the level and resistances PoB2 itself gives a pinnacle boss).
 */
const ENEMY_PRESETS = [
  { id: 'map', simulation: { context: 'MAP', boss: null, enemy_level: null, enemy_resists: null }, summary: 'Lodestar map preset: not a boss, enemy level 82, resistances 40/40/40/20.' },
  { id: 'map_boss', simulation: { context: 'BOSS', boss: null, enemy_level: null, enemy_resists: null }, summary: 'Lodestar boss preset: standard boss, enemy level 84, resistances 50/50/50/30.' },
  { id: 'pinnacle', simulation: { context: 'BOSS', boss: 'Pinnacle', enemy_level: null, enemy_resists: null }, pob_config: { enemyLevel: null, ...ENEMY_RESIST_KEYS }, summary: "Pinnacle boss with the level, resistances, penetration and defences PoB2's own option gives it." },
  { id: 'uber', simulation: { context: 'BOSS', boss: 'Uber', enemy_level: null, enemy_resists: null }, pob_config: { enemyLevel: null, ...ENEMY_RESIST_KEYS }, summary: "Uber pinnacle boss with PoB2's own defaults for it (including less damage taken)." },
  { id: 'build_config', simulation: { context: 'BUILD', boss: null, enemy_level: null, enemy_resists: null }, summary: "The enemy of the build's own PoB Configuration tab." },
  { id: 'campaign', needs_level: true, simulation: { context: 'MAP', boss: null, enemy_level: null, enemy_resists: null }, summary: 'Campaign enemy for a character of `level`: not a boss, enemy level = that level, PoB2 default resistances, and the elemental resistance penalty of the act that level falls in.' },
];

/** Conditions: PoB2 Configuration checkboxes, added on top of whatever enemy the scenario has. */
const CONDITION_PRESETS = [
  { id: 'enemy_shocked', pob_config: { conditionEnemyShocked: true } },
  { id: 'enemy_electrocuted', pob_config: { conditionEnemyElectrocuted: true } },
  { id: 'enemy_frozen', pob_config: { conditionEnemyFrozen: true } },
  { id: 'enemy_chilled', pob_config: { conditionEnemyChilled: true } },
  { id: 'enemy_ignited', pob_config: { conditionEnemyIgnited: true } },
  { id: 'enemy_armour_broken', pob_config: { conditionEnemyArmourBroken: true } },
  { id: 'enemy_exposed', pob_config: { conditionEnemyFireExposure: true, conditionEnemyColdExposure: true, conditionEnemyLightningExposure: true } },
  { id: 'enemy_immobilised', pob_config: { conditionEnemyImmobilised: true } },
  { id: 'enemy_stunned', pob_config: { conditionEnemyStunned: true } },
  { id: 'enemy_heavy_stunned', pob_config: { conditionEnemyHeavyStunned: true } },
  { id: 'enemy_pinned', pob_config: { conditionEnemyPinned: true } },
  { id: 'enemy_bleeding', pob_config: { conditionEnemyBleeding: true } },
  { id: 'enemy_poisoned', pob_config: { conditionEnemyPoisoned: true } },
  { id: 'enemy_cursed', pob_config: { conditionEnemyCursed: true } },
  { id: 'enemy_blinded', pob_config: { conditionEnemyBlinded: true } },
  { id: 'enemy_low_life', pob_config: { conditionEnemyLowLife: true } },
  { id: 'enemy_full_life', pob_config: { conditionEnemyFullLife: true } },
  { id: 'low_life', pob_config: { conditionLowLife: true } },
  { id: 'full_life', pob_config: { conditionFullLife: true } },
  { id: 'power_charges', pob_config: { usePowerCharges: true } },
  { id: 'frenzy_charges', pob_config: { useFrenzyCharges: true } },
  { id: 'endurance_charges', pob_config: { useEnduranceCharges: true } },
  { id: 'onslaught', pob_config: { buffOnslaught: true } },
  { id: 'leeching', pob_config: { conditionLeeching: true } },
  { id: 'flask_active', pob_config: { conditionUsingFlask: true } },
];

const ENEMY_IDS = ENEMY_PRESETS.map((p) => p.id);
const CONDITION_IDS = CONDITION_PRESETS.map((p) => p.id);
const clip = (s, n) => String(s ?? '').slice(0, n);
const round = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10 ** d) / 10 ** d);

function slug(name) {
  return String(name || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function plainConfig(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [k, v] of Object.entries(value)) {
    if (!/^[A-Za-z][\w]{0,80}$/.test(k) && !/^quest/.test(k)) continue;
    if (v === null || typeof v === 'boolean' || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
  }
  return out;
}

function createScenarios({ engine, store, lab, now = () => new Date(), log = () => {} } = {}) {
  if (!engine || !store || !lab) throw new CopilotError(CODES.INVALID_ARGS, 'createScenarios needs the engine, the store and the lab.');
  const iso = () => now().toISOString();
  const FILE = 'scenarios.json';
  const runRel = (id) => `scenario-runs/${id}.json`;

  // ---- saved scenarios -------------------------------------------------------------------------------------------------
  function readSaved() {
    const data = store.readJson(FILE, null);
    return Array.isArray(data?.scenarios) ? data.scenarios : [];
  }

  function writeSaved(list) {
    store.writeJson(FILE, { version: 1, scenarios: list });
  }

  /** The fields of a scenario, cleaned: what is stored and what resolve() reads. */
  function normalize(input, { requireName = false } = {}) {
    const src = input && typeof input === 'object' ? input : {};
    const name = clip(String(src.name || '').replace(/\s+/g, ' ').trim(), 60);
    if (requireName && !name) throw new CopilotError(CODES.INVALID_ARGS, 'A scenario needs a name.');
    const enemy = src.enemy === undefined || src.enemy === null || src.enemy === '' || src.enemy === 'current' ? null : String(src.enemy);
    if (enemy && !ENEMY_IDS.includes(enemy)) throw new CopilotError(CODES.INVALID_ARGS, `Unknown enemy '${enemy}'. Use one of ${ENEMY_IDS.join(', ')} (or leave it out for the current simulation config).`, { enemies: ENEMY_IDS });
    const level = Number.isFinite(Number(src.level)) && src.level !== null && src.level !== '' ? Math.max(1, Math.min(100, Math.trunc(Number(src.level)))) : null;
    if (enemy === 'campaign' && level === null) throw new CopilotError(CODES.INVALID_ARGS, "The 'campaign' enemy needs `level` (the character level at that point of the campaign).");
    const conditions = [...new Set((Array.isArray(src.conditions) ? src.conditions : []).map(String))];
    const unknown = conditions.filter((c) => !CONDITION_IDS.includes(c));
    if (unknown.length) throw new CopilotError(CODES.INVALID_ARGS, `Unknown condition ${unknown.map((c) => `'${c}'`).join(', ')}. Use ${CONDITION_IDS.join(', ')}, or a raw PoB key in pob_config (get_simulation_options lists them).`, { conditions: CONDITION_IDS });
    const resists = {};
    for (const el of ['fire', 'cold', 'lightning', 'chaos']) {
      const v = src.enemy_resists?.[el];
      if (Number.isFinite(Number(v)) && v !== null && v !== '') resists[el] = Number(v);
    }
    const out = {
      ...(name ? { name } : {}),
      ...(enemy ? { enemy } : {}),
      ...(level !== null && enemy === 'campaign' ? { level } : {}),
      ...(Number.isFinite(Number(src.enemy_level)) && src.enemy_level !== null && src.enemy_level !== '' ? { enemy_level: Math.max(1, Math.min(100, Math.trunc(Number(src.enemy_level)))) } : {}),
      ...(Object.keys(resists).length ? { enemy_resists: resists } : {}),
      ...(conditions.length ? { conditions } : {}),
    };
    const cfg = plainConfig(src.pob_config);
    if (Object.keys(cfg).length) out.pob_config = cfg;
    const lines = engine.helpers.modifierLines(src.custom_modifiers);
    if (lines.length) out.custom_modifiers = lines;
    if (src.note) out.note = clip(src.note, 240);
    return out;
  }

  function autoName(s) {
    const parts = [];
    if (s.enemy) parts.push(s.enemy === 'campaign' ? `campaign lv ${s.level}` : s.enemy.replace(/_/g, ' '));
    for (const c of s.conditions || []) parts.push(c.replace(/_/g, ' '));
    if (s.enemy_level) parts.push(`enemy lv ${s.enemy_level}`);
    if (s.enemy_resists) parts.push('custom resists');
    const cfg = Object.keys(s.pob_config || {});
    if (cfg.length) parts.push(cfg.length <= 2 ? cfg.join(', ') : `${cfg.length} config keys`);
    if ((s.custom_modifiers || []).length) parts.push(`${s.custom_modifiers.length} hypothetical`);
    return clip(parts.join(' + ') || 'current config', 60);
  }

  /**
   * A scenario reference -> { name, origin, scenario, simulation }. A string is a saved scenario (by name or id), an
   * enemy preset, a condition preset or 'campaign:<level>'; an object is an inline scenario.
   */
  function resolve(ref) {
    let scenario;
    let origin = 'inline';
    let id = null;
    if (typeof ref === 'string') {
      const text = ref.trim();
      const key = text.toLowerCase();
      const saved = readSaved().find((s) => s.id === slug(text) || String(s.name).toLowerCase() === key);
      const campaign = key.match(/^campaign[:\s]+(\d{1,3})$/);
      if (saved) {
        scenario = normalize(saved);
        origin = 'saved';
        id = saved.id;
      } else if (campaign) {
        scenario = normalize({ enemy: 'campaign', level: Number(campaign[1]) });
        origin = 'preset';
      } else if (key === 'current') {
        scenario = normalize({ name: 'current config' });
        origin = 'preset';
      } else if (ENEMY_IDS.includes(key)) {
        scenario = normalize({ enemy: key });
        origin = 'preset';
        id = key;
      } else if (CONDITION_IDS.includes(key)) {
        scenario = normalize({ conditions: [key] });
        origin = 'preset';
        id = key;
      } else {
        throw new CopilotError(CODES.NOT_FOUND, `No scenario named '${text}'. Use a saved scenario, an enemy preset (${ENEMY_IDS.join(', ')}; 'campaign:<level>'), a condition preset or an inline scenario object. list_scenarios shows them all.`, {
          saved: readSaved().map((s) => s.name),
          enemies: ENEMY_IDS,
          conditions: CONDITION_IDS,
        });
      }
    } else if (ref && typeof ref === 'object' && ref.use) {
      // A saved scenario or a preset with more on top: conditions, config keys and modifier lines add up.
      const { use, ...rest } = ref;
      const base = resolve(String(use));
      const extra = normalize(rest);
      const { name: baseName, ...from } = base.scenario;
      const { name: extraName, ...more } = extra;
      scenario = normalize({
        ...from,
        ...more,
        conditions: [...(from.conditions || []), ...(more.conditions || [])],
        pob_config: { ...(from.pob_config || {}), ...(more.pob_config || {}) },
        custom_modifiers: [...(from.custom_modifiers || []), ...(more.custom_modifiers || [])],
      });
      const added = autoName({ ...more, enemy: more.enemy && more.enemy !== from.enemy ? more.enemy : undefined });
      scenario.name = extraName || (Object.keys(more).length && added !== 'current config' ? clip(`${baseName} + ${added}`, 60) : baseName);
      origin = Object.keys(more).length ? 'inline' : base.origin;
      if (origin !== 'inline') id = base.id || null;
    } else {
      scenario = normalize(ref);
    }
    const name = scenario.name || autoName(scenario);
    // On top of the saved simulation config: its standing PoB keys stay unless the scenario sets them.
    const global = engine.getSimulationConfig();
    const sim = { pob_config: { ...(global.pob_config || {}) } };
    const enemy = ENEMY_PRESETS.find((p) => p.id === scenario.enemy);
    if (enemy) {
      Object.assign(sim, enemy.simulation);
      Object.assign(sim.pob_config, enemy.pob_config || {});
      if (enemy.id === 'campaign') sim.campaign_level = scenario.level;
    }
    if (scenario.enemy_level) sim.enemy_level = scenario.enemy_level;
    if (scenario.enemy_resists) sim.enemy_resists = { ...scenario.enemy_resists };
    for (const c of scenario.conditions || []) Object.assign(sim.pob_config, CONDITION_PRESETS.find((p) => p.id === c).pob_config);
    Object.assign(sim.pob_config, scenario.pob_config || {});
    if (scenario.custom_modifiers) sim.custom_modifiers = scenario.custom_modifiers;
    return { name, origin, ...(id ? { id } : {}), scenario: { ...scenario, name }, simulation: sim, hypothetical: (scenario.custom_modifiers || []).length > 0 };
  }

  function list() {
    return {
      enemies: ENEMY_PRESETS.map((p) => ({ id: p.id, summary: p.summary, ...(p.needs_level ? { needs_level: true } : {}) })),
      conditions: CONDITION_PRESETS.map((p) => ({ id: p.id, pob_config: p.pob_config })),
      saved: readSaved().map((s) => ({ ...s, hypothetical: (s.custom_modifiers || []).length > 0 })),
      limits: { scenarios_per_matrix: MAX_SCENARIOS, variants_per_matrix: MAX_VARIANTS, saved: MAX_SAVED },
      as_of: iso(),
      source: 'copilot scenario store',
    };
  }

  /**
   * Saves (or replaces, by name) a scenario. With a build and PoB2 at hand its raw config keys are checked against
   * PoB2's own option list first; unknown keys refuse the save.
   */
  async function save(input, { build, by = 'agent' } = {}) {
    const scenario = normalize(input, { requireName: true });
    const id = slug(scenario.name);
    if (!id) throw new CopilotError(CODES.INVALID_ARGS, 'The scenario name needs letters or digits.');
    if (ENEMY_IDS.includes(id) || CONDITION_IDS.includes(id.replace(/-/g, '_')) || id === 'current') throw new CopilotError(CODES.CONFLICT, `'${scenario.name}' is the name of a preset; pick another name.`);
    const resolved = resolve(scenario);
    const keys = Object.keys(resolved.simulation.pob_config || {});
    const warnings = [];
    let modifiers = null;
    try {
      if (keys.length) {
        const found = (await engine.lua('config_options', { keys, limit: 400 }, { build })).result.options || [];
        const known = new Set(found.map((o) => o.key));
        const unknown = keys.filter((k) => !known.has(k));
        if (unknown.length) throw new CopilotError(CODES.INVALID_ARGS, `PoB2 has no Configuration option named ${unknown.map((k) => `'${k}'`).join(', ')}. get_simulation_options lists the real keys.`, { reason: 'unknown-config-key', unknown });
      }
      if (resolved.hypothetical) {
        const snap = await engine.snapshot(build, { simulation: resolved.simulation });
        modifiers = snap.scenario?.custom_mods || [];
        warnings.push(...lab.modifierWarnings(modifiers));
      }
    } catch (err) {
      if (err?.code === CODES.INVALID_ARGS) throw err;
      if (err?.code !== CODES.NO_BUILD_LOADED && err?.code !== CODES.POB_NOT_CONFIGURED && err?.code !== CODES.NOT_FOUND) throw err;
      warnings.push('NOT_CHECKED: saved without checking its config keys and modifier lines against PoB2 (no build or no PoB2 at hand); they are checked when the scenario runs.');
    }
    const all = readSaved();
    const at = iso();
    const prev = all.find((s) => s.id === id);
    if (!prev && all.length >= MAX_SAVED) throw new CopilotError(CODES.CONFLICT, `At most ${MAX_SAVED} saved scenarios; delete one first.`);
    const row = { id, ...scenario, created_by: prev?.created_by || (by === 'player' ? 'player' : 'agent'), created_at: prev?.created_at || at, updated_at: at };
    writeSaved(prev ? all.map((s) => (s.id === id ? row : s)) : [...all, row]);
    return { scenario: { ...row, hypothetical: resolved.hypothetical }, replaced: !!prev, ...(modifiers ? { modifiers } : {}), warnings, source: 'copilot scenario store', as_of: at };
  }

  function remove(name) {
    const all = readSaved();
    const key = String(name || '').trim().toLowerCase();
    const hit = all.find((s) => s.id === slug(key) || String(s.name).toLowerCase() === key);
    if (!hit) throw new CopilotError(CODES.NOT_FOUND, `No saved scenario named '${name}'.`, { saved: all.map((s) => s.name) });
    writeSaved(all.filter((s) => s.id !== hit.id));
    return { deleted: { id: hit.id, name: hit.name }, source: 'copilot scenario store', as_of: iso() };
  }

  // ---- matrix ----------------------------------------------------------------------------------------------------------
  function readRun(id) {
    if (!RUN_ID_RE.test(String(id || ''))) throw new CopilotError(CODES.INVALID_ARGS, `Invalid scenario matrix id '${id}'.`);
    const run = store.readJson(runRel(id), null);
    if (!run || run.id !== id) throw new CopilotError(CODES.NOT_FOUND, `Scenario matrix '${id}' not found.`);
    return run;
  }

  function listRuns({ build } = {}) {
    const out = [];
    for (const name of store.list('scenario-runs')) {
      const id = String(name).replace(/\.json$/, '');
      if (!RUN_ID_RE.test(id) || !String(name).endsWith('.json')) continue;
      try {
        const r = readRun(id);
        if (build && r.build.id !== build) continue;
        out.push({ id: r.id, title: r.title, build: r.build, scenarios: r.scenarios.map((s) => s.name), variants: r.variants.map((v) => v.title), hypothetical: !!r.hypothetical, created_at: r.created_at });
      } catch {
        /* unreadable file: skip */
      }
    }
    out.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return out;
  }

  function prune() {
    const all = listRuns();
    for (const r of all.slice(MAX_RUNS_KEPT)) store.remove(runRel(r.id));
  }

  /** Removes the matrix runs of a build that is being deleted. */
  function removeRunsOf(buildId) {
    const ids = listRuns({ build: buildId }).map((r) => r.id);
    for (const id of ids) store.remove(runRel(id));
    return ids;
  }

  function cellOf(headline, extra = {}) {
    return { status: 'simulated', metrics: headline, ...extra };
  }

  /** Change of a cell against the same row in the first scenario (the reference column). */
  function againstReference(cell, ref) {
    if (!cell?.raw || !ref?.raw || cell === ref) return null;
    const field = cell.metrics?.primary_dps?.field;
    const dmg = field ? change(field, ref.raw, cell.raw, 1) : { pct: null };
    const def = defenseChange(ref.raw, cell.raw);
    return { damage_pct: dmg.pct, defense_pct: def.pct };
  }

  /**
   * Measures a build revision (the base row) and up to MAX_VARIANTS variants of it (change sets, or the candidates of
   * an experiment) under each scenario. Returns the saved run.
   */
  async function runMatrix({ build, revision, branch, title, scenarios, variants, experiment, candidates, time_limit_s = 180 } = {}) {
    if (!Array.isArray(scenarios) || !scenarios.length) throw new CopilotError(CODES.INVALID_ARGS, 'A scenario matrix needs at least one scenario.');
    if (scenarios.length > MAX_SCENARIOS) throw new CopilotError(CODES.INVALID_ARGS, `At most ${MAX_SCENARIOS} scenarios in one matrix.`);
    const cols = scenarios.map((s) => resolve(s));
    const seen = new Set();
    for (const c of cols) {
      let name = c.name;
      for (let n = 2; seen.has(name.toLowerCase()); n++) name = `${c.name} (${n})`;
      c.name = name;
      seen.add(name.toLowerCase());
    }
    const meta = engine.getBuild(build);
    let baseRev = revision || null;
    let baseBranch = meta.current_branch || 'main';
    if (branch) {
      const b = engine.listBranches(meta.id).branches.find((x) => x.name === String(branch).toLowerCase());
      if (!b) throw new CopilotError(CODES.NOT_FOUND, `Branch '${branch}' not found.`, { branches: engine.listBranches(meta.id).branches.map((x) => x.name) });
      baseBranch = b.name;
      if (!baseRev) baseRev = b.head;
    }
    // Variants: change sets given here, then experiment candidates (their recorded changes, applied on this base).
    const rows = [];
    for (const v of Array.isArray(variants) ? variants : []) {
      if (!Array.isArray(v?.changes) || !v.changes.length) throw new CopilotError(CODES.INVALID_ARGS, `Variant '${v?.title || rows.length + 1}' has no changes.`);
      rows.push({ id: `v${rows.length + 1}`, title: clip(v.title || `Variant ${rows.length + 1}`, 80), changes: v.changes });
    }
    let exp = null;
    if (experiment) {
      exp = lab.getExperiment(experiment);
      if (exp.build.id !== meta.id) throw new CopilotError(CODES.INVALID_ARGS, `Experiment '${experiment}' belongs to another build.`);
      if (!baseRev) baseRev = exp.base.revision;
      const wanted = Array.isArray(candidates) && candidates.length ? candidates : exp.finalists || [];
      for (const cid of wanted) {
        const c = exp.candidates.find((x) => x.id === cid);
        if (!c) throw new CopilotError(CODES.NOT_FOUND, `Candidate '${cid}' not found in ${exp.id}.`, { candidates: exp.candidates.map((x) => x.id) });
        rows.push({ id: `${exp.id}:${c.id}`, title: clip(c.title, 80), changes: c.changes, experiment: exp.id, candidate: c.id });
      }
      if (!wanted.length) throw new CopilotError(CODES.CONFLICT, `Experiment '${experiment}' has no finalists; name the candidates to measure.`);
    }
    if (rows.length > MAX_VARIANTS) throw new CopilotError(CODES.INVALID_ARGS, `At most ${MAX_VARIANTS} variants (change sets plus experiment candidates) in one matrix.`);

    const where = { build: meta.id, revision: baseRev || undefined };
    const id = `mx-${crypto.randomBytes(5).toString('hex')}`;
    const deadline = Date.now() + Math.max(20, Math.min(600, Number(time_limit_s) || 180)) * 1000;
    const t0 = Date.now();
    const run = {
      schema: 1,
      id,
      title: clip(title || `${meta.name}: ${cols.map((c) => c.name).join(' / ')}`, 140),
      build: { id: meta.id, name: meta.name },
      base: { revision: null, branch: baseBranch },
      scenarios: [],
      variants: [{ id: 'base', title: 'Base', kind: 'base' }, ...rows.map((r) => ({ id: r.id, title: r.title, kind: r.experiment ? 'candidate' : 'changes', ...(r.experiment ? { experiment: r.experiment, candidate: r.candidate } : {}) }))],
      cells: [],
      hypothetical: false,
      warnings: [],
      created_at: iso(),
    };
    // Resolve each variant's changes once, on the base revision. An experiment's candidate names the skill groups of the
    // experiment's base, and the gems by their position there: measured on another base, each change goes to the same
    // group and the same gem there (lab.resolveRecordedOps, the rule of the diff and the merge) or the candidate's cells
    // are invalid, never measured on another group or another gem.
    for (const r of rows) {
      try {
        const from = r.experiment && exp.base.revision !== baseRev ? exp.base.revision : null;
        const out = await lab.toOps(r.changes, from ? { build: meta.id, revision: from } : where);
        r.ops = out.ops;
        r.unresolved = out.unresolved;
        if (from && out.ops.length) {
          const sent = await lab.resolveRecordedOps({ build: meta.id, steps: [{ revision: null, parent: from, ops: out.ops }], target: baseRev });
          r.ops = sent.ops;
          r.unresolved = [...out.unresolved, ...sent.unresolved.map((u) => ({ ...u, index: out.positions[u.index - 1] }))].sort((x, y) => x.index - y.index);
          if (sent.moved.length) r.converted_groups = sent.moved.map((x) => ({ ...x, index: out.positions[x.index - 1] }));
          if (sent.moved_gems.length) r.converted_gems = sent.moved_gems.map((x) => ({ ...x, index: out.positions[x.index - 1] }));
        }
      } catch (err) {
        if (!isCopilotError(err) || err.code !== CODES.INVALID_ARGS) throw err;
        throw new CopilotError(CODES.INVALID_ARGS, `Variant '${r.title}': ${err.message}`, err.details);
      }
    }
    const raws = new Map(); // `${variant}|${scenario index}` -> { raw, metrics }
    let source = null;
    let stopped = false;
    for (let si = 0; si < cols.length; si++) {
      const col = cols[si];
      const colRow = { index: si + 1, name: col.name, origin: col.origin, ...(col.id ? { id: col.id } : {}), definition: col.scenario, hypothetical: col.hypothetical, modifiers: [], warnings: [] };
      run.scenarios.push(colRow);
      if (stopped || Date.now() > deadline) {
        stopped = true;
        for (const v of run.variants) run.cells.push({ variant: v.id, scenario: colRow.index, status: 'skipped', reasons: ['TIME_LIMIT'] });
        continue;
      }
      let base;
      try {
        base = await engine.snapshot(meta.id, { revision: baseRev || undefined, simulation: col.simulation });
      } catch (err) {
        if (err?.code === CODES.POB_NOT_CONFIGURED) throw err;
        for (const v of run.variants) run.cells.push({ variant: v.id, scenario: colRow.index, status: 'failed', reasons: [`${err?.code || 'ENGINE_ERROR'}: ${clip(err?.message, 240)}`] });
        continue;
      }
      source = base.source;
      run.base.revision = base.revision.id;
      run.pob_version = base.pob?.version || null;
      colRow.assumptions = base.assumptions;
      colRow.modifiers = base.scenario?.custom_mods || [];
      if (base.scenario?.campaign) colRow.campaign = base.scenario.campaign;
      colRow.warnings.push(...lab.modifierWarnings(colRow.modifiers));
      if ((base.scenario?.unknown_config || []).length) colRow.warnings.push(`UNKNOWN_CONFIG: PoB2 has no Configuration option named ${base.scenario.unknown_config.map((k) => `'${k}'`).join(', ')}; it was not applied.`);
      // A scenario whose hypothetical lines PoB2 did not read measures something else than what was asked.
      const unread = colRow.modifiers.filter((l) => l.status !== 'recognized');
      colRow.status = unread.length || (base.scenario?.unknown_config || []).length ? 'unsupported' : 'simulated';
      if (col.hypothetical || (base.hypothetical || []).length) run.hypothetical = true;
      const baseHead = lab.headline(base.info, base.raw);
      raws.set(`base|${si}`, { raw: base.raw, metrics: baseHead });
      run.cells.push({ variant: 'base', scenario: colRow.index, ...cellOf(baseHead, { status: colRow.status }) });
      for (const r of rows) {
        const cell = { variant: r.id, scenario: colRow.index };
        run.cells.push(cell);
        if (Date.now() > deadline) {
          stopped = true;
          Object.assign(cell, { status: 'skipped', reasons: ['TIME_LIMIT'] });
          continue;
        }
        if (r.unresolved.length || !r.ops.length) {
          Object.assign(cell, { status: 'invalid', reasons: r.unresolved.map((u) => `#${u.index} ${u.type}${u.node ? ` '${u.node}'` : ''}${u.group !== undefined ? ` group ${u.group}` : ''}: ${u.reason}${u.detail && u.group !== undefined ? ` (${u.detail})` : ''}`) });
          continue;
        }
        try {
          const out = await engine.applyChanges({ ...where, ops: r.ops, simulation: col.simulation });
          const res = out.result;
          const bad = (res.ops || []).filter((row) => row.status !== 'applied');
          const mods = lab.modifierRows(res.ops);
          const unreadMods = mods.filter((l) => l.status !== 'recognized');
          r.change_list = r.ops.map((op, i) => ({ text: lab.describeOp(op, (res.ops || [])[i]), status: (res.ops || [])[i]?.status || 'unknown', reason: (res.ops || [])[i]?.reason || null }));
          if (mods.length) r.modifiers = mods;
          if ((out.hypothetical || []).length) {
            r.hypothetical = out.hypothetical;
            run.hypothetical = true;
          }
          const onlyMods = bad.length > 0 && bad.every((row) => row.op === 'custom_mods' && row.reason === 'NO_MODIFIER_RECOGNIZED');
          if (bad.length && !onlyMods) {
            Object.assign(cell, { status: 'invalid', reasons: lab.opWarnings(res.ops, r.ops) });
            continue;
          }
          const measured = lab.measure(res.build, res.before, res.after);
          raws.set(`${r.id}|${si}`, { raw: res.after, metrics: measured.after });
          const status = unreadMods.length || (res.unrecognized_gems || []).length || colRow.status === 'unsupported' ? 'unsupported' : 'simulated';
          Object.assign(cell, cellOf(measured.after, {
            status,
            vs_base: { damage_pct: measured.primary.pct, defense_pct: measured.defense.pct },
            ...(measured.problems.length ? { problems: measured.problems } : {}),
            ...(status === 'unsupported' ? { reasons: [...lab.modifierWarnings(unreadMods), ...((res.unrecognized_gems || []).length ? [`PoB2 does not know ${res.unrecognized_gems.map((g) => `'${g.name}'`).join(', ')}.`] : [])] } : {}),
          }));
        } catch (err) {
          if (err?.code === CODES.POB_NOT_CONFIGURED) throw err;
          Object.assign(cell, { status: 'failed', reasons: [`${err?.code || 'ENGINE_ERROR'}: ${clip(err?.message, 240)}`] });
        }
      }
    }
    // Each cell against the same row in the first scenario (the reference column).
    for (const cell of run.cells) {
      if (cell.scenario === 1 || !cell.metrics) continue;
      const vs = againstReference(raws.get(`${cell.variant}|${cell.scenario - 1}`), raws.get(`${cell.variant}|0`));
      if (vs) cell.vs_reference = vs;
    }
    for (const r of rows) {
      const v = run.variants.find((x) => x.id === r.id);
      if (r.change_list) v.change_list = r.change_list;
      if (r.modifiers) v.modifiers = r.modifiers;
      if (r.hypothetical) v.hypothetical = r.hypothetical;
      // A candidate measured on another base than its experiment's: the changes whose group has another number here.
      if (r.converted_groups) v.converted_groups = r.converted_groups;
      // ... and the changes whose gem sits at another position of its group here.
      if (r.converted_gems) v.converted_gems = r.converted_gems;
    }
    run.reference = run.scenarios[0]?.name || null;
    if (stopped) run.warnings.push('TIME_LIMIT: the time limit stopped the matrix; the cells marked skipped were not measured.');
    if (run.hypothetical) run.warnings.push('HYPOTHETICAL: at least one scenario or variant uses modifiers the player does not have. Present those numbers as "what if", never as the player\'s build.');
    for (const s of run.scenarios) for (const w of s.warnings) run.warnings.push(`${s.name}: ${w}`);
    run.source = source || 'PoB2 headless';
    run.as_of = iso();
    run.duration_ms = Date.now() - t0;
    store.writeJson(runRel(id), run);
    try {
      prune();
    } catch (err) {
      log('scenarios: prune failed', { error: String(err?.message || err) });
    }
    return run;
  }

  return { ENEMY_PRESETS, CONDITION_PRESETS, MAX_SCENARIOS, MAX_VARIANTS, list, resolve, normalize, save, remove, runMatrix, getRun: readRun, listRuns, removeRunsOf };
}

module.exports = { createScenarios, ENEMY_PRESETS, CONDITION_PRESETS, MAX_SCENARIOS, MAX_VARIANTS };
