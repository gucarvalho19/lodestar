'use strict';
/**
 * rank_reference_changes (D43): which difference between the player's character and the reference build (the guide)
 * is worth making first. The differences come from the lab's structural diff (lab.diffRevisions, character against the
 * reference's stage): an item per slot, a gem inside a skill group (or the whole group) and the passives, in blocks
 * that make sense on the tree (a notable with the path to it). Each one is applied ALONE on the character with the
 * lab's own change ops, measured by PoB2 and taken back (copilot_bridge.lua rank_changes, one session for all of
 * them), then ranked by the objective.
 *
 * Nothing here writes a build, and no number comes from this file: it only compares, rounds and labels what PoB2
 * measured. The gains do not add up (each one is measured on the character as it is), an item is the reference's own
 * item, and an item of a reference that came from the game's Build Planner file is "not verified".
 */
const C = require('./common.cjs');
const { CopilotError, CODES } = require('../errors.cjs');

const KINDS = ['item', 'gem', 'passive'];
const STAGES = ['at', 'next'];
const DEFAULTS = { timeLimitS: 30, maxTimeLimitS: 120, maxBlocks: 40, maxRefunds: 12, maxBlockOps: 40 };
// A change of the objective below this (in percent) is PoB2 saying "the same".
const EPS_PCT = 0.05;
// What the diff and the session cost before the first candidate, kept out of the candidates' share of the time.
const LUA_MARGIN_MS = 1500;
const MIN_LUA_MS = 3000;

const NOTES = [
  'NOT_ADDITIVE: every row was measured alone on the character as it is now. The gains do not add up: two rows together can give more or less than their sum. Measure a set of them with run_experiment or apply_build_changes.',
  "GUIDE_ITEMS: an item row is the reference's own item, with its exact modifiers. The player may not have one like it: it shows how much that slot matters, not what a similar item would give.",
  'ONE_AT_A_TIME: a row says what that one change does. It is not a plan to reach the reference, and the order of the ranking is not an order to apply them all.',
];

const NOT_COVERED = [
  'Jewels and jewel sockets: the lab does not write jewel sockets yet, so the jewels of the reference are not measured.',
  'Weapon-set (swap) passives and items of the second weapon set are not measured.',
  'Gem level and quality differences of a gem both builds have are not rows.',
  "Simulation config differences (charges, enemy, conditions) are not rows: each build keeps its own config and the character's is used for every measurement.",
  'The points available are an estimate of PoB2 for the character level (level, quest points by act, extra points of the build); PoB2 does not know which quests were done.',
];

const list = (v) => (Array.isArray(v) ? v : []);
const norm = (s) => String(s || '').trim().toLowerCase();

function labOf(ctx) {
  const lab = ctx?.services?.lab;
  if (!lab) throw new CopilotError(CODES.UNAVAILABLE, 'The build lab is not available.');
  return lab;
}

/** The character and the reference: the builds named, else the ones with those roles (D40). */
function resolvePair(engine, args) {
  const all = engine.listBuilds();
  const byRole = (role) => all.find((b) => b.role === role) || null;
  const pick = (given, role) => {
    if (given) return engine.getBuild(given);
    const found = byRole(role);
    if (!found) throw new CopilotError(CODES.INVALID_ARGS, `No build has the role '${role}'. Give ${role} (a build id or name) or set the role with set_build_role.`, { reason: `no-${role}`, role });
    return engine.getBuild(found.id);
  };
  const character = pick(args.character, 'character');
  const reference = pick(args.reference, 'reference');
  if (character.id === reference.id) throw new CopilotError(CODES.INVALID_ARGS, 'The character and the reference are the same build.', { reason: 'same-build' });
  return { character, reference };
}

/** The reference revision to compare with: the one given, else the stage of the character's level (or the next). */
function resolveStage(engine, reference, level, args, warnings) {
  const staged = engine.buildStages(reference.id, { level });
  const stageOf = (revision) => list(staged.stages).find((s) => s.revision === revision) || null;
  const out = (revision, which) => {
    const s = revision ? stageOf(revision) : null;
    return { revision: revision || undefined, which, stage: s ? { index: s.index, label: s.label, level: s.level, revision: s.revision } : null, stages: list(staged.stages).length };
  };
  if (args.reference_revision) return out(args.reference_revision, 'given');
  if (!list(staged.stages).length || !staged.at) return out(undefined, 'current');
  if (args.stage === 'next') {
    if (staged.next) return out(staged.next.revision, 'next');
    warnings.push(`NO_NEXT_STAGE: '${reference.name}' has no stage after '${staged.at.label}' (level ${staged.at.level}); compared with that one.`);
  }
  return out(staged.at.revision, 'at');
}

const activeSpec = (facts) => list(facts?.treeSpecs).find((s) => s.active) || list(facts?.treeSpecs)[0] || { nodes: [] };

/** The attribute the reference gave each attribute node (PoB2's AttributeOverride of the active tree). */
function attributeChoices(facts) {
  const out = {};
  const xml = String(facts?.xml || '');
  const specs = xml.match(/<Spec\b[\s\S]*?<\/Spec>/g) || [];
  const active = Math.max(0, list(facts?.treeSpecs).findIndex((s) => s.active));
  const body = specs[active] || specs[0] || '';
  const tag = /<AttributeOverride\b[^>]*>/.exec(body)?.[0] || '';
  for (const [attr, key] of [['str', 'strNodes'], ['dex', 'dexNodes'], ['int', 'intNodes']]) {
    const ids = new RegExp(`\\b${key}="([^"]*)"`).exec(tag)?.[1] || '';
    for (const id of ids.split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s))) out[id] = attr;
  }
  return out;
}

/** Items of the active item set by slot, as the build file lists them (name, base, mods). */
function slotItems(facts) {
  const set = list(facts?.items?.sets).find((s) => s.active) || list(facts?.items?.sets)[0] || { slots: {} };
  const out = new Map();
  for (const [slot, id] of Object.entries(set.slots || {})) {
    const it = facts.items.byId.get(id);
    if (it) out.set(slot, it);
  }
  return out;
}

const sameItem = (x, y) => !!x && !!y && x.name === y.name && x.base === y.base && JSON.stringify(x.mods) === JSON.stringify(y.mods);
// "Ring 1" and "Ring 2" (and the two weapon hands) hold the same kind of item: the same item in the other one is no change.
const slotFamily = (slot) => String(slot).replace(/\s+\d+$/, '');

function itemBrief(it) {
  return it ? { name: it.name || null, base: it.base || null, rarity: it.rarity || null } : null;
}

/** One candidate per slot where the reference has another item. */
function itemCandidates({ diff, refSnap, fromPlanner, out }) {
  const refEquip = new Map(list(refSnap.equipment).filter((e) => e && e.slot).map((e) => [e.slot, e]));
  const mine = slotItems(diff.facts.a);
  const theirs = slotItems(diff.facts.b);
  for (const row of list(diff.items)) {
    if (!row.after) {
      out.skipped.reference_empty_slots += 1;
      continue;
    }
    const slot = row.slot;
    const base = { id: `item:${slot}`, kind: 'item', slot, item: itemBrief(row.after), replaces: itemBrief(row.before), ...(fromPlanner ? { from_planner: true } : {}) };
    if (/^Jewel /.test(slot)) {
      out.notMeasured.push({ ...base, reason: 'JEWEL_SOCKETS_NOT_SUPPORTED' });
      continue;
    }
    const wanted = theirs.get(slot);
    const sibling = [...mine.entries()].find(([s, it]) => s !== slot && slotFamily(s) === slotFamily(slot) && sameItem(it, wanted));
    if (sibling) {
      // The character already wears it, in the other slot of the pair: equipping a second copy is not a real trade.
      out.skipped.same_item_other_slot += 1;
      continue;
    }
    const text = String(refEquip.get(slot)?.raw || '').trim();
    if (!text) {
      out.notMeasured.push({ ...base, reason: 'ITEM_TEXT_MISSING' });
      continue;
    }
    out.candidates.push({ ...base, ops: [{ op: 'equip', slot, item_raw: text }], changes: [{ type: 'equip_item', slot, item_text: text }] });
  }
}

/** Position (1-based) in the character's group of each gem name in `names`, each position used once. */
function gemPositions(group, names) {
  const used = new Set();
  const out = [];
  for (const name of names) {
    const gem = list(group?.gems).find((g) => !used.has(g.gem_index) && norm(g.name) === norm(name));
    if (!gem) return null;
    used.add(gem.gem_index);
    out.push({ name: gem.name, gem_index: gem.gem_index });
  }
  return out;
}

const refGem = (group, name, taken) => {
  const gem = list(group?.gems).find((g) => !taken.has(g) && norm(g.name) === norm(name));
  if (gem) taken.add(gem);
  return gem || { name };
};
const gemOp = (gem) => ({ gem: gem.name, ...(Number.isFinite(gem.level) ? { level: gem.level } : {}), ...(Number.isFinite(gem.quality) ? { quality: gem.quality } : {}) });

/** Candidates of the skill groups: a gem alone, the group made like the reference's, a whole group the character lacks. */
function gemCandidates({ diff, charSnap, refSnap, out }) {
  const mine = new Map(list(charSnap.skill_groups?.groups).map((g) => [g.index, g]));
  const theirs = new Map(list(refSnap.skill_groups?.groups).map((g) => [g.index, g]));
  if (!charSnap.skill_groups || !refSnap.skill_groups) {
    out.notMeasured.push({ id: 'gems', kind: 'gem', reason: 'SKILL_GROUPS_NOT_LISTED' });
    return;
  }
  for (const row of list(diff.gems)) {
    const skill = row.skill || row.label || null;
    if (row.change === 'removed') {
      // A group only the character has: nothing of the reference to try.
      if (!row.ambiguous) out.skipped.character_only_groups += 1;
      else out.notMeasured.push({ id: `group:a${row.group_a}`, kind: 'skill_group', skill, group: row.group_a, reason: 'GROUP_AMBIGUOUS' });
      continue;
    }
    const theirGroup = theirs.get(row.group_b);
    if (row.change === 'added') {
      const base = { id: `group:b${row.group_b}`, kind: 'skill_group', skill, reference_group: row.group_b, gems_added: list(row.added) };
      if (row.ambiguous) out.notMeasured.push({ ...base, reason: 'GROUP_AMBIGUOUS' });
      else if (row.granted_by) out.notMeasured.push({ ...base, granted_by: row.granted_by, reason: 'GROUP_GRANTED_BY_SOURCE' });
      else if (!list(theirGroup?.gems).length) out.notMeasured.push({ ...base, reason: 'GROUP_EMPTY' });
      else {
        const gems = list(theirGroup.gems).slice(0, 8).map(gemOp);
        const main = row.main?.after === true;
        out.candidates.push({
          ...base,
          ...(main ? { becomes_main_skill: true } : {}),
          ops: [{ op: 'add_group', gems, ...(main ? { main: true } : {}) }],
          changes: [{ type: 'add_skill_group', gems, ...(main ? { main: true } : {}) }],
        });
      }
      continue;
    }
    // The same group on both sides, with other gems.
    const added = list(row.added);
    const removed = list(row.removed);
    if (list(row.gems_changed).length) out.skipped.gem_level_differences += list(row.gems_changed).length;
    if (!added.length && !removed.length) continue;
    const group = row.group_a;
    const myGroup = mine.get(group);
    const base = { group, reference_group: row.group_b, skill };
    if (row.granted_by) {
      out.notMeasured.push({ id: `group:${group}`, kind: 'gem_group', ...base, gems_added: added, gems_removed: removed, granted_by: row.granted_by, reason: 'GROUP_GRANTED_BY_SOURCE' });
      continue;
    }
    const taken = new Set();
    const wanted = added.map((name) => refGem(theirGroup, name, taken));
    const places = gemPositions(myGroup, removed);
    if (added.length === 1 && removed.length === 1 && places) {
      // One for one: the reference's gem in the place of the character's.
      const g = gemOp(wanted[0]);
      out.candidates.push({
        id: `gem:${group}:${norm(added[0])}`,
        kind: 'gem',
        ...base,
        gem: wanted[0].name,
        replaces_gem: places[0].name,
        ops: [{ op: 'set_gem', group, gem_index: places[0].gem_index, ...g }],
        changes: [{ type: 'set_gem', group, gem_index: places[0].gem_index, ...g }],
      });
      continue;
    }
    const seen = new Set();
    for (const gem of wanted) {
      // The reference's gem next to the ones the character has: the skill gem needs a free socket for it.
      const id = `gem:${group}:${norm(gem.name)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const g = gemOp(gem);
      out.candidates.push({ id, kind: 'gem', ...base, gem: gem.name, replaces_gem: null, ...(removed.length ? { needs_free_socket: true } : {}), ops: [{ op: 'set_gem', group, ...g }], changes: [{ type: 'set_gem', group, ...g }] });
    }
    if (removed.length) {
      // The whole group as the reference has it: the character's other gems out, the reference's in.
      const whole = { id: `group:${group}`, kind: 'gem_group', ...base, gems_added: added, gems_removed: removed };
      if (!places) {
        out.notMeasured.push({ ...whole, reason: 'GEM_POSITION_UNKNOWN' });
        continue;
      }
      const drops = [...places].sort((x, y) => y.gem_index - x.gem_index);
      out.candidates.push({
        ...whole,
        ops: [...drops.map((p) => ({ op: 'remove_gem', group, gem_index: p.gem_index })), ...wanted.map((gem) => ({ op: 'set_gem', group, ...gemOp(gem) }))],
        changes: [...drops.map((p) => ({ type: 'remove_gem', group, gem_index: p.gem_index })), ...wanted.map((gem) => ({ type: 'set_gem', group, ...gemOp(gem) }))],
      });
    }
  }
}

/** Items and gems take turns, so a run cut short by the time limit has measured some of each. */
function interleave(candidates) {
  const byKind = new Map();
  for (const c of candidates) {
    const k = c.kind === 'item' ? 'item' : 'gem';
    if (!byKind.has(k)) byKind.set(k, []);
    byKind.get(k).push(c);
  }
  const keyed = [];
  for (const rows of byKind.values()) rows.forEach((c, i) => keyed.push({ c, pos: (i + 0.5) / rows.length }));
  return keyed.sort((x, y) => x.pos - y.pos).map((k) => k.c);
}

const nodeRow = (n) => ({ id: Number(n.id), name: n.name || null, type: n.type || null, ...(n.attribute ? { attribute: true } : {}) });

/** A passive block of the Lua plan as a row: what it allocates, what it costs and what it gives back. */
function blockRow(block, points) {
  const ascendancy = block.kind === 'ascendancy';
  const cost = Number.isFinite(block.cost) ? block.cost : null;
  const refunds = list(block.refunds).map(nodeRow);
  return {
    id: block.key,
    kind: ascendancy ? 'ascendancy' : 'passive',
    node_kind: ascendancy ? String(block.target?.type || '').toLowerCase() || 'normal' : block.kind,
    target: nodeRow(block.target || {}),
    ...(list(block.members).length > 1 ? { members: list(block.members).map(nodeRow) } : {}),
    path: list(block.path).map(nodeRow),
    includes: list(block.includes).map(nodeRow),
    cost,
    route: block.route || null,
    ...(list(block.off_reference).length ? { off_reference: list(block.off_reference).map(nodeRow) } : {}),
    refunds,
    // Ascendancy points are another pool: PoB2's estimate of the points available does not cover them.
    points: ascendancy ? { pool: 'ascendancy', cost } : { pool: 'passive', cost, available: points?.available ?? null, refunded: refunds.length, missing: Number(block.points_missing) || 0 },
    changes: list(block.ops).map((op) => (op.op === 'deallocate' ? { type: 'deallocate_passive', node: op.node } : { type: 'allocate_passive', node: op.node, ...(op.attribute ? { attribute: op.attribute } : {}) })),
  };
}

const publicRow = ({ ops, ...row }) => row;

async function rankReferenceChanges(ctx, args = {}) {
  const engine = C.engineOf(ctx);
  const lab = labOf(ctx);
  const t0 = Date.now();
  const objective = C.OBJECTIVES.includes(args.objective) ? args.objective : 'balanced';
  const limitMs = C.timeLimitMs(args.time_limit_s, { def: DEFAULTS.timeLimitS, max: DEFAULTS.maxTimeLimitS });
  const kinds = list(args.kinds).filter((k) => KINDS.includes(k));
  const wants = (k) => !kinds.length || kinds.includes(k);
  const warnings = [];

  const { character, reference } = resolvePair(engine, args);
  const charSnap = await engine.snapshot(character.id, { revision: args.character_revision });
  const level = C.num(charSnap.raw, 'CharacterLevel') ?? Number(charSnap.info?.level) ?? null;
  const target = resolveStage(engine, reference, level, { ...args, stage: STAGES.includes(args.stage) ? args.stage : 'at' }, warnings);
  const fromPlanner = !!reference.planner || reference.source?.kind === 'build-planner';

  // The lab's own structural diff, character (a) against the reference (b), with both files as PoB2 writes them.
  const diff = await lab.diffRevisions({ build: character.id, a: charSnap.revision.id, build_b: reference.id, b: target.revision, withFacts: true });
  const refSnap = diff.snapshots.b;
  const primary = C.damageMetric(engine, charSnap);
  const mainName = (snap) => snap.info?.main_skill_identity?.display_label || snap.info?.main_skill_identity?.skill_name || snap.info?.main_skill || null;
  if (mainName(charSnap) !== mainName(refSnap)) warnings.push(`DIFFERENT_MAIN_SKILL: '${mainName(charSnap)}' vs '${mainName(refSnap)}' (every gain is measured on the character's main skill)`);
  for (const w of list(diff.warnings)) warnings.push(w);
  if (fromPlanner) warnings.push("REFERENCE_FROM_PLANNER: the reference came from the game's Build Planner file, whose items are incomplete (default rolls, lines PoB2 did not read). Its item rows are in not_verified: measured by PoB2 as the file describes them, which is not the real item.");

  const out = { candidates: [], notMeasured: [], skipped: { reference_empty_slots: 0, same_item_other_slot: 0, character_only_groups: 0, gem_level_differences: 0 } };
  if (wants('item')) itemCandidates({ diff, refSnap, fromPlanner, out });
  if (wants('gem')) gemCandidates({ diff, charSnap, refSnap, out });
  const candidates = interleave(out.candidates);

  // Passives: the blocks are planned by PoB2 on the character's own tree (rank_changes).
  const specA = activeSpec(diff.facts.a);
  const specB = activeSpec(diff.facts.b);
  let passives = null;
  if (wants('passive')) {
    if (specA.treeVersion && specB.treeVersion && specA.treeVersion !== specB.treeVersion) {
      out.notMeasured.push({ id: 'passives', kind: 'passive', reason: 'TREE_VERSION_MISMATCH', character_tree: specA.treeVersion, reference_tree: specB.treeVersion });
    } else if (specA.classId !== specB.classId) {
      out.notMeasured.push({ id: 'passives', kind: 'passive', reason: 'DIFFERENT_CLASS', count: list(diff.passives?.added).length });
      warnings.push('DIFFERENT_CLASS: the reference is another class, so its passive tree starts elsewhere; passives were not compared.');
    } else {
      const weaponSet = [...list(specB.set1), ...list(specB.set2)].map(Number).filter(Number.isFinite);
      if (weaponSet.length) out.notMeasured.push({ id: 'passives:weapon-sets', kind: 'passive', reason: 'WEAPON_SET_PASSIVE', count: weaponSet.length });
      passives = {
        nodes: list(specB.nodes).map(Number).filter(Number.isFinite),
        skip: weaponSet,
        attributes: attributeChoices(diff.facts.b),
        objective,
        metric: primary.field,
        max_blocks: DEFAULTS.maxBlocks,
        max_refunds: DEFAULTS.maxRefunds,
        max_ops: DEFAULTS.maxBlockOps,
      };
    }
  }

  // One PoB2 session measures every candidate alone and puts the build back after each one.
  const luaBudget = Math.max(MIN_LUA_MS, limitMs - (Date.now() - t0) - LUA_MARGIN_MS);
  const where = { build: character.id, revision: charSnap.revision.id };
  let run = { rows: [], before: charSnap.raw };
  if (candidates.length || passives) {
    run = (
      await engine.lua(
        'rank_changes',
        { candidates: candidates.map((c) => ({ key: c.id, ops: c.ops })), ...(passives ? { passives } : {}), time_limit_ms: luaBudget, full_dps_marks: engine.helpers.fullDps.marksOf(charSnap.revision) },
        where,
      )
    ).result;
  }
  const before = run.before || charSnap.raw;
  const points = run.points || null;
  const plan = run.passive_plan || null;

  const byId = new Map(candidates.map((c) => [c.id, c]));
  for (const block of list(plan?.blocks)) {
    const row = blockRow(block, points);
    if (block.skipped) out.notMeasured.push({ ...row, reason: block.skipped });
    else byId.set(block.key, { ...row, ops: list(block.ops) });
  }
  if (plan) {
    if (list(plan.unknown).length) out.notMeasured.push({ id: 'passives:unknown', kind: 'passive', reason: 'UNKNOWN_NODE', count: plan.unknown.length });
    if (plan.other_ascendancy) out.notMeasured.push({ id: 'passives:ascendancy', kind: 'ascendancy', reason: 'DIFFERENT_ASCENDANCY', count: plan.other_ascendancy });
    if (plan.default_attribute_nodes) warnings.push(`ATTRIBUTE_NODES_DEFAULT: ${plan.default_attribute_nodes} attribute node(s) on the measured paths have no choice in the reference; they took PoB2's default attribute.`);
  }

  // A session that could not put the build back as it was stops there: what is left is measured on a freshly loaded
  // build, one call each, while the time lasts.
  const measured = new Map();
  let fallback = 0;
  let stopReason = run.stopped || null;
  for (const r of list(run.rows)) measured.set(r.key, r);
  if (run.stopped === 'RESTORE_MISMATCH') {
    ctx?.log?.('rank_reference_changes: session restore mismatch', { build: character.id, ...(run.mismatch || {}) });
    warnings.push('SESSION_RESTORE_FALLBACK: PoB2 did not return to the same numbers after one of the changes, so the remaining ones were measured one by one on a freshly loaded build (slower).');
    stopReason = null;
    for (const r of list(run.rows)) {
      if (r.status !== 'not_measured' || r.reason !== 'RESTORE_MISMATCH') continue;
      if (Date.now() - t0 > limitMs) {
        r.reason = 'TIME_LIMIT';
        stopReason = 'TIME_LIMIT';
        continue;
      }
      const c = byId.get(r.key);
      try {
        const res = (await engine.applyChanges({ ...where, ops: c.ops })).result;
        measured.set(r.key, { key: r.key, status: 'measured', ops: res.ops, after: res.after, before: res.before, points_used: res.points_used, fallback: true });
        fallback += 1;
      } catch (err) {
        measured.set(r.key, { key: r.key, status: 'failed', reason: err?.code || 'ENGINE_ERROR', error: String(err?.message || err).slice(0, 200) });
      }
    }
  }

  const ranking = [];
  const worse = [];
  const neutral = [];
  const blocked = [];
  const notVerified = [];
  let evaluated = 0;
  // Differences that never became a candidate (a jewel socket, a granted group, a block too large).
  const leftOut = out.notMeasured.length;
  for (const [id, cand] of byId) {
    const row = publicRow(cand);
    const m = measured.get(id);
    if (!m || m.status === 'not_measured') {
      out.notMeasured.push({ ...row, reason: m?.reason || 'NOT_RUN' });
      continue;
    }
    if (m.status !== 'measured') {
      out.notMeasured.push({ ...row, reason: m.reason || 'ENGINE_ERROR', ...(m.error ? { detail: String(m.error).slice(0, 200) } : {}) });
      continue;
    }
    // A change PoB2 applied only in part is not the trade: it is said, not ranked.
    const bad = list(m.ops).find((o) => o.status !== 'applied');
    if (bad || !list(m.ops).length) {
      const d = bad?.detail || {};
      out.notMeasured.push({ ...row, reason: bad?.reason || 'CHANGE_NOT_APPLIED', ...(list(d.missing).length ? { missing: d.missing } : d.gem ? { missing: [d.gem] } : {}), ...(d.error ? { detail: String(d.error).slice(0, 200) } : {}) });
      continue;
    }
    evaluated += 1;
    const base = m.before || before;
    const res = lab.measure(charSnap.info, base, m.after);
    const score = C.objectiveScore(objective, res.primary.pct, res.defense.pct);
    // A requirement of level 1 or none is no requirement.
    const needLevel = Number.isFinite(m.requires_level) && m.requires_level > 1 ? m.requires_level : null;
    const levelShort = needLevel !== null && level !== null && needLevel > level;
    const pointsShort = row.points?.pool === 'passive' && row.points.missing > 0;
    const full = {
      ...row,
      damage: { field: res.primary.field, before: res.primary.before, after: res.primary.after, abs: res.primary.abs, pct: res.primary.pct },
      defense: res.defense,
      max_hit: res.max_hit,
      score_pct: score,
      ...(row.cost ? { score_per_point_pct: C.round(score / row.cost, 3) } : {}),
      side_effects: C.sideEffects(base, m.after),
      problems: res.problems,
      usable: {
        ok: !levelShort && !pointsShort,
        ...(needLevel !== null ? { level_required: needLevel, character_level: level } : {}),
        ...(pointsShort ? { points_missing: row.points.missing } : {}),
        ...(m.fallback ? { level_checked: false } : {}),
      },
      ...(m.main_group && run.main_group && m.main_group !== run.main_group ? { main_skill_after: m.main_skill || null } : {}),
      ...(list(m.unrecognized_gems).length ? { unrecognized_gems: m.unrecognized_gems.map((g) => g.name) } : {}),
    };
    if (row.kind === 'item' && fromPlanner) notVerified.push({ ...full, reason: 'PLANNER_ITEM' });
    else if (!full.usable.ok) blocked.push(full);
    else if (score > EPS_PCT) ranking.push(full);
    else if (score < -EPS_PCT) worse.push(full);
    else neutral.push(full);
  }
  const byScore = (x, y) => (y.score_pct ?? 0) - (x.score_pct ?? 0);
  for (const rows of [ranking, worse, neutral, blocked, notVerified]) rows.sort(byScore);

  const considered = byId.size;
  const timedOut = stopReason === 'TIME_LIMIT';
  if (timedOut) warnings.push(`PARTIAL_RESULT: the time limit (${Math.round(limitMs / 1000)} s) ended with ${evaluated} of ${considered} changes measured; the others are in not_measured with reason TIME_LIMIT. Ask again with a larger time_limit_s or fewer kinds.`);
  if (!considered && !out.notMeasured.length) warnings.push('NO_DIFFERENCES: the character already has the items, gems and passives of the reference that this tool compares.');
  if (primary.value === null || !(primary.value > 0)) warnings.push("NO_DAMAGE_BASELINE: PoB2 measures no damage for the character's main skill, so damage gains have no percentage.");

  return C.envelope(
    charSnap,
    {
      objective,
      character: { id: character.id, name: character.name, revision: charSnap.revision.id, level, main_skill: mainName(charSnap) },
      reference: { id: reference.id, name: reference.name, revision: refSnap.revision.id, level: C.num(refSnap.raw, 'CharacterLevel'), main_skill: mainName(refSnap), stage: target.stage, stage_choice: target.which, stages: target.stages, from_planner: fromPlanner },
      damage_metric: { field: primary.field, value: C.round(primary.value, 1), confidence: primary.confidence },
      before: lab.headline(charSnap.info, before),
      points,
      gains_additive: false,
      // Better for the objective, best first. Rows are alone on the character: they do not add up.
      ranking,
      // Measured, but the character cannot use it yet (level of the gem or item, or passive points it does not have).
      blocked,
      // Measured and worse for the objective: shown apart, never hidden.
      worse,
      // Measured and the objective did not move.
      neutral,
      // Items of a reference that came from the Build Planner file: PoB2's numbers for an incomplete item.
      not_verified: notVerified,
      // Not measured, each with the reason code.
      not_measured: out.notMeasured,
      counts: { differences: considered + leftOut, measured: evaluated, ranking: ranking.length, blocked: blocked.length, worse: worse.length, neutral: neutral.length, not_verified: notVerified.length, not_measured: out.notMeasured.length },
      skipped: { ...out.skipped, ...(plan ? { passives_missing: plan.missing, ascendancy_missing: plan.ascendancy_missing, character_only_passives: plan.extras } : {}) },
      evidence: 'simulated',
      notes: NOTES,
      not_covered: NOT_COVERED,
      search: C.searchReport({
        method: 'each difference applied alone on the character and measured by PoB2 (one session, build restored and checked after each)',
        evaluated,
        considered,
        truncated: timedOut,
        timeMs: Date.now() - t0,
        timeLimitMs: limitMs,
        stopReason,
        extra: { partial: timedOut, session_ms: run.time_ms ?? null, restore_checks: run.restore_checks ?? 0, ...(fallback ? { measured_on_fresh_build: fallback } : {}) },
      }),
    },
    warnings,
  );
}

module.exports = { rankReferenceChanges, KINDS, STAGES, DEFAULTS };
