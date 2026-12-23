'use strict';
/**
 * Build Lab: structured changes, branches and experiment campaigns on top of the PoB2 engine.
 *
 *   const lab = createLab({ engine, store, log });
 *   await lab.applyChanges({ build, changes, save, branch })      // one change set, measured (and saved when asked)
 *   const exp = await lab.startExperiment({ goal, candidates })   // a campaign: each candidate simulated alone
 *   await lab.waitExperiment(exp.id, 60_000)                      // progress is saved after every candidate
 *   await lab.promoteCandidate({ experiment, candidate, branch }) // the candidate becomes a revision on a branch
 *   await lab.mergeBranch({ from, into })                         // changes applied again on the target and re-simulated
 *
 * Every number comes from PoB2 (engine.applyChanges / engine.snapshot). The lab never estimates: a candidate PoB2
 * could not load or measure is reported as failed or unsupported, not as zero. Results carry the evidence status of
 * the vision document: simulated, hypothesis, unsupported.
 * Experiments live in <dataDir>/copilot/experiments/<id>.json, with the changed build of each simulated candidate in
 * experiments/<id>/<candidate>.xml. Pure Node.js (no Electron).
 */
const crypto = require('node:crypto');
const { CopilotError, CODES, isCopilotError } = require('../errors.cjs');
const { requirementWarnings, defenseChange, maxHitChange, objectiveScore, change, OBJECTIVES } = require('../optimize/common.cjs');
const { rankCandidates } = require('./decision.cjs');
const fullDps = require('../engine/full-dps.cjs');
const skillGroups = require('../engine/skill-groups.cjs');
const changeRows = require('../engine/change-rows.cjs');
const groupMatch = require('../engine/group-match.cjs');

const CHANGE_TYPES = [
  'allocate_passive',
  'deallocate_passive',
  'set_gem',
  'remove_gem',
  'add_skill_group',
  'remove_skill_group',
  'equip_item',
  'unequip_item',
  'set_config',
  'set_level',
  'set_main_skill',
  'set_ascendancy',
  'custom_modifiers',
  'set_full_dps',
];
const MAX_MODIFIER_LINES = 20;
const MAX_GROUP_GEMS = 8;
const ATTRIBUTES = ['str', 'dex', 'int'];
const MAX_CANDIDATES = 24;
const MAX_CHANGES = 40;
const EXPERIMENT_ID_RE = /^exp-[a-z0-9]{6,20}$/;
const NON_ENGLISH_ITEM = /^(?:Classe do Item|Raridade|Classe d'objet|Raret[ée]|Gegenstandsklasse|Seltenheit|Clase de objeto|Rareza|Класс предмета|Редкость|アイテムクラス|아이템 종류)\s*:/mu;
// A change smaller than this (percent) on both axes is "no measured effect".
const EFFECT_EPS_PCT = 0.05;
const NO_EFFECT_NOTE =
  'PoB2 shows no change for this candidate. Either the interaction has no effect under this simulation config, or PoB2 does not model it: the hypothesis is not confirmed and not refuted.';

const round = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10 ** d) / 10 ** d);
const clip = (s, n) => String(s ?? '').slice(0, n);

function createLab({ engine, store, decision = null, log = () => {}, now = () => new Date() } = {}) {
  // An optional decision provider (lab/jev.cjs): it judges simulated candidates and orders them. It never measures.
  const judging = () => !!decision && typeof decision.judge === 'function' && decision.active?.() === true;
  if (!engine || !store) throw new CopilotError(CODES.INVALID_ARGS, 'createLab needs the engine and the store.');
  const iso = () => now().toISOString();
  const m = engine.helpers.metrics;
  const running = new Map(); // id -> { cancel: boolean, done: Promise }
  const listeners = new Set();

  const emit = (event) => {
    for (const fn of listeners) {
      try {
        fn(event);
      } catch (err) {
        log('lab: listener failed', { error: String(err?.message || err) });
      }
    }
  };

  // ---- changes -> engine ops -------------------------------------------------------------------------------------------
  /**
   * Tool-level changes to the ops copilot_bridge.lua applies. Passive names are resolved to node ids on the base
   * revision; an item without a slot goes to the first slot PoB2 accepts for it. What cannot be resolved is returned
   * in `unresolved` (the change set is then not the one asked for, so callers treat it as invalid). `positions[k]` is
   * the number of ops[k] in the list asked for (1-based): an unresolved change has no op, so the two can differ.
   */
  async function toOps(changes, { build, revision } = {}) {
    if (!Array.isArray(changes) || !changes.length) throw new CopilotError(CODES.INVALID_ARGS, 'No changes given.');
    if (changes.length > MAX_CHANGES) throw new CopilotError(CODES.INVALID_ARGS, `At most ${MAX_CHANGES} changes in one set.`);
    const ops = [];
    const unresolved = [];
    const positions = [];
    const where = { build, revision };
    const names = [];
    for (const c of changes) {
      if ((c.type === 'allocate_passive' || c.type === 'deallocate_passive') && typeof c.node === 'string' && !/^\d+$/.test(c.node.trim())) names.push(c.node.trim());
    }
    // A change's group is a number from list_skills (PoB2's own numbering, engine/skill-groups.cjs). A `file:N`
    // reference names a group of the build file PoB2 does not calculate: the change is unresolved (GROUP_NOT_LOADED)
    // and never sent to another group. The skill groups of the base revision are read once, only when one shows up.
    let groupPic;
    const groupOf = async (c, at) => {
      const ref = skillGroups.parseRef(c.group);
      if (ref?.index) return ref.index;
      if (!ref) throw new CopilotError(CODES.INVALID_ARGS, `Change ${at}: ${c.type} needs group (a skill group number from list_skills).`);
      if (groupPic === undefined) groupPic = (await engine.snapshot(build, { revision }).catch(() => null))?.skill_groups || null;
      const why = skillGroups.refusal(c.group, groupPic);
      unresolved.push({ index: at, type: c.type, group: why.group, reason: why.reason, ...(why.not_loaded ? { not_loaded: why.not_loaded } : {}), ...(why.use ? { use: why.use } : {}), detail: why.message });
      return null;
    };
    const byName = new Map();
    if (names.length) {
      const found = (await engine.lua('find_nodes', { queries: [...new Set(names)] }, where)).result.results || [];
      for (const r of found) byName.set(String(r.query).toLowerCase(), r.matches || []);
    }
    for (let i = 0; i < changes.length; i++) {
      const c = changes[i] || {};
      const at = i + 1;
      const opsBefore = ops.length;
      switch (c.type) {
        case 'allocate_passive':
        case 'deallocate_passive': {
          const wantAllocated = c.type === 'deallocate_passive';
          let id = typeof c.node === 'number' ? c.node : /^\d+$/.test(String(c.node || '').trim()) ? Number(String(c.node).trim()) : null;
          let name = null;
          if (id === null) {
            const matches = byName.get(String(c.node || '').trim().toLowerCase()) || [];
            const pool = matches.filter((n) => n.allocated === wantAllocated);
            if (!pool.length) {
              unresolved.push({ index: at, type: c.type, node: c.node, reason: matches.length ? (wantAllocated ? 'NOT_ALLOCATED' : 'ALREADY_ALLOCATED') : 'NODE_NOT_FOUND' });
              continue;
            }
            id = pool[0].id;
            name = pool[0].name || null;
          }
          const attribute = !wantAllocated && ATTRIBUTES.includes(String(c.attribute || '').toLowerCase()) ? String(c.attribute).toLowerCase() : null;
          ops.push({ op: wantAllocated ? 'deallocate' : 'allocate', node: id, ...(name ? { name } : {}), ...(attribute ? { attribute } : {}) });
          break;
        }
        case 'set_gem': {
          if (!skillGroups.parseRef(c.group) || !c.gem) throw new CopilotError(CODES.INVALID_ARGS, `Change ${at}: set_gem needs group and gem.`);
          const group = await groupOf(c, at);
          if (group === null) continue;
          ops.push({ op: 'set_gem', group, ...(Number.isInteger(c.gem_index) ? { gem_index: c.gem_index } : {}), gem: String(c.gem), ...(c.level ? { level: c.level } : {}), ...(c.quality !== undefined ? { quality: c.quality } : {}) });
          break;
        }
        case 'remove_gem': {
          if (!skillGroups.parseRef(c.group) || !Number.isInteger(c.gem_index)) throw new CopilotError(CODES.INVALID_ARGS, `Change ${at}: remove_gem needs group and gem_index.`);
          const group = await groupOf(c, at);
          if (group === null) continue;
          ops.push({ op: 'remove_gem', group, gem_index: c.gem_index });
          break;
        }
        case 'equip_item': {
          const text = String(c.item_text || '').replace(/\r\n/g, '\n').trim();
          if (!text) throw new CopilotError(CODES.INVALID_ARGS, `Change ${at}: equip_item needs item_text.`);
          if (NON_ENGLISH_ITEM.test(text)) {
            unresolved.push({ index: at, type: c.type, reason: 'UNSUPPORTED_GAME_LANGUAGE' });
            continue;
          }
          let slot = c.slot ? String(c.slot) : '';
          if (!slot) {
            try {
              const parsed = await engine.bridge('parse_item', { item_raw: text }, where);
              slot = (parsed.compatible_slots || [])[0] || '';
            } catch (err) {
              unresolved.push({ index: at, type: c.type, reason: 'ITEM_PARSE_FAILED', detail: clip(err?.message, 200) });
              continue;
            }
          }
          if (!slot) {
            unresolved.push({ index: at, type: c.type, reason: 'NO_COMPATIBLE_SLOT' });
            continue;
          }
          if (/^Jewel /.test(slot)) {
            unresolved.push({ index: at, type: c.type, slot, reason: 'JEWEL_SOCKETS_NOT_SUPPORTED' });
            continue;
          }
          ops.push({ op: 'equip', slot, item_raw: text });
          break;
        }
        case 'unequip_item':
          if (!c.slot) throw new CopilotError(CODES.INVALID_ARGS, `Change ${at}: unequip_item needs slot.`);
          ops.push({ op: 'unequip', slot: String(c.slot) });
          break;
        case 'set_config':
          if (!c.key) throw new CopilotError(CODES.INVALID_ARGS, `Change ${at}: set_config needs key.`);
          ops.push({ op: 'set_config', key: String(c.key), ...(c.value === null || c.value === undefined ? {} : { value: c.value }) });
          break;
        case 'set_level':
          ops.push({ op: 'set_level', level: Number(c.level) });
          break;
        case 'set_main_skill': {
          const group = await groupOf(c, at);
          if (group === null) continue;
          ops.push({ op: 'set_main_skill', group });
          break;
        }
        case 'add_skill_group': {
          const gems = (Array.isArray(c.gems) ? c.gems : [])
            .map((g) => (typeof g === 'string' ? { gem: g } : g || {}))
            .filter((g) => String(g.gem || '').trim())
            .map((g) => ({ gem: String(g.gem).trim(), ...(Number.isFinite(g.level) ? { level: g.level } : {}), ...(Number.isFinite(g.quality) ? { quality: g.quality } : {}) }));
          if (!gems.length) throw new CopilotError(CODES.INVALID_ARGS, `Change ${at}: add_skill_group needs gems (the skill gem first, then its supports).`);
          if (gems.length > MAX_GROUP_GEMS) throw new CopilotError(CODES.INVALID_ARGS, `Change ${at}: at most ${MAX_GROUP_GEMS} gems in one skill group.`);
          ops.push({ op: 'add_group', gems, ...(c.label ? { label: clip(c.label, 60) } : {}), ...(c.main ? { main: true } : {}), ...(typeof c.include_in_full_dps === 'boolean' ? { include: c.include_in_full_dps } : {}) });
          break;
        }
        case 'set_full_dps':
          // true / false: the group counts in Full DPS or not, as asked; null: back to the rule (a group Lodestar created
          // counts while it is the main skill).
          if (!skillGroups.parseRef(c.group)) throw new CopilotError(CODES.INVALID_ARGS, `Change ${at}: set_full_dps needs group.`);
          if (c.include_in_full_dps !== null && typeof c.include_in_full_dps !== 'boolean') throw new CopilotError(CODES.INVALID_ARGS, `Change ${at}: set_full_dps needs include_in_full_dps (true, false or null).`);
          {
            const group = await groupOf(c, at);
            if (group === null) continue;
            ops.push({ op: 'set_full_dps', group, mode: c.include_in_full_dps === null ? 'auto' : c.include_in_full_dps ? 'on' : 'off' });
          }
          break;
        case 'remove_skill_group': {
          if (!skillGroups.parseRef(c.group)) throw new CopilotError(CODES.INVALID_ARGS, `Change ${at}: remove_skill_group needs group.`);
          const group = await groupOf(c, at);
          if (group === null) continue;
          ops.push({ op: 'remove_group', group });
          break;
        }
        case 'set_ascendancy':
          ops.push({ op: 'set_ascendancy', name: clip(c.name ?? c.ascendancy ?? '', 60).trim() || 'None' });
          break;
        case 'custom_modifiers': {
          const mode = ['add', 'replace', 'clear'].includes(c.mode) ? c.mode : 'add';
          const lines = engine.helpers.modifierLines(c.lines).slice(0, MAX_MODIFIER_LINES);
          if (mode !== 'clear' && !lines.length) throw new CopilotError(CODES.INVALID_ARGS, `Change ${at}: custom_modifiers needs lines (modifier text in English, as the game writes it).`);
          ops.push({ op: 'custom_mods', mode, ...(mode === 'clear' ? {} : { lines }) });
          break;
        }
        default:
          throw new CopilotError(CODES.INVALID_ARGS, `Change ${at}: unknown type '${c.type}'. Use one of ${CHANGE_TYPES.join(', ')}.`);
      }
      if (ops.length > opsBefore) positions.push(at);
    }
    return { ops, unresolved, positions };
  }

  /** A change that could not be resolved, in one line: which, why and (a group not calculated by PoB2) what instead. */
  function unresolvedText(u) {
    return `#${u.index} ${u.type}${u.node ? ` '${u.node}'` : ''}${u.group !== undefined ? ` group ${u.group}` : ''} (${u.reason})${u.detail && u.group !== undefined ? `: ${u.detail}` : ''}`;
  }

  // ---- recorded changes applied on another revision ----------------------------------------------------------------------
  const GROUP_OPS = new Set(['set_gem', 'remove_gem', 'set_main_skill', 'set_full_dps', 'remove_group']);
  const GEM_OPS = new Set(['set_gem', 'remove_gem']);
  const normName = (s) => String(s ?? '').trim().toLowerCase();
  const finite = (v) => (Number.isFinite(v) ? v : null);
  /** A gem of a skill group picture, as the gem lists below follow it. */
  const gemOf = (g) => ({ name: String(g?.name ?? ''), support: !!g?.support, level: finite(g?.level), quality: finite(g?.quality), enabled: g?.enabled !== false });
  /** A gem a recorded change puts in a group: one object for the source's list and the target's, so it is the same gem in both. */
  const madeGem = (name, level, quality) => ({ name: String(name ?? ''), level: finite(level), quality: finite(quality), enabled: true, made: true });
  /** A group a recorded add_group makes: its skill (the first gem asked) and its gems, the same objects on both sides. */
  const madeGroup = (op) => ({ created: op.gems?.[0]?.gem ?? op.gems?.[0]?.name ?? '', gems: (op.gems || []).map((g) => madeGem(g?.gem ?? g?.name, g?.level, g?.quality)) });
  /** The position a recorded set_gem or remove_gem names its gem by; null for a set_gem that appends and any other change. */
  const gemIndexOf = (op) => (GEM_OPS.has(op.op) && Number.isInteger(op.gem_index) ? op.gem_index : null);

  /**
   * The source side of a recorded list: the groups of the revision it was recorded on, each with its gems, as the list's
   * changes go on to change them (followSource). `carried`: gem lists followed through an earlier step, by group number.
   */
  const sourceList = (pic, carried) => (pic?.groups || []).map((g) => ({ index: g.index, group: g, gems: carried?.get(g.index) || (g.gems || []).map(gemOf) }));

  /**
   * One recorded change on its source list, once it was read there, as copilot_bridge.lua lab_op makes it (the changes
   * of one list run in order with no calculation in between): add_group appends the group `made`, remove_group takes
   * group `o` out, set_gem puts `put` in place of the gem at its position or appends it, remove_gem takes the gem out and
   * the next ones move up. A change whose group or gem the list does not have leaves it as it is.
   */
  function followSource(origin, op, o, { put = null, made = null } = {}) {
    if (op.op === 'add_group') return void origin.push({ index: null, token: made, gems: [...made.gems] });
    if (!o) return;
    if (op.op === 'remove_group') return void origin.splice(origin.indexOf(o), 1);
    if (!GEM_OPS.has(op.op)) return;
    const k = gemIndexOf(op);
    if (k === null) put && o.gems.push(put);
    else if (!o.gems[k - 1]) return;
    else if (put) o.gems[k - 1] = put;
    else o.gems.splice(k - 1, 1);
  }

  /**
   * The gems of a group of a step's parent, when that parent is the step before it as PoB2 saved it: the same gems in
   * the same places as the list followed through that step. A gem one of its changes put there keeps its identity (the
   * object the target's list holds too), now with the fields PoB2 gave it. A list PoB2 changed when it calculated the
   * revision is read anew, and its gems are found by name.
   */
  function carryGems(followed, gems) {
    const fresh = (gems || []).map(gemOf);
    if (!followed || followed.length !== fresh.length || !followed.every((x, k) => x.made || normName(x.name) === normName(fresh[k].name))) return fresh;
    return followed.map((x, k) => (x.made ? Object.assign(x, fresh[k]) : fresh[k]));
  }

  /**
   * The gem at position `k` (1-based) of the source's list `from`, in the target's list `to` of the same group
   * (engine/group-match.cjs matchGems): { at } (0-based position in `to`) or { reason }, with the gem when it exists.
   */
  function sameGem(from, to, k) {
    const gem = from[k - 1];
    if (!gem) return { reason: 'INVALID_GEM_INDEX' };
    const m = groupMatch.matchGems(from, to);
    const pair = m.pairs.find(([i]) => i === k - 1);
    if (pair) return { at: pair[1], gem };
    const doubt = m.ambiguous.find((x) => x.a.includes(k - 1));
    return doubt ? { reason: 'GEM_AMBIGUOUS', gem, candidates: doubt.b.map((j) => j + 1) } : { reason: 'GEM_NOT_IN_TARGET', gem };
  }

  /**
   * Changes recorded on one revision (the revisions of a branch, an experiment candidate) name skill groups by that
   * revision's numbers. Applied again on `target`, every change that names a group goes to the same group there
   * (engine/group-match.cjs, the rule of the diff too), or is not applied: GROUP_NOT_IN_TARGET (the target has no such
   * group), GROUP_AMBIGUOUS (it has more than one group that could be it: `candidates`), SKILL_GROUPS_UNAVAILABLE (PoB2
   * did not list the groups of one side). Saved revisions are never rewritten: the numbers are converted here, on read.
   *
   * A set_gem or remove_gem also names its gem by the position it had in the group on that revision (`gem_index`). In
   * the group found on the target it goes to the same gem (matchGems: its name; with the name more than once, the
   * fields and then the order), wherever that gem sits there, or is not applied: GEM_NOT_IN_TARGET (the group has no
   * such gem there), GEM_AMBIGUOUS (it has more than one that could be it: `candidates`, gem positions in the target's
   * group), INVALID_GEM_INDEX (the source's group had no gem at that position). The gem a recorded position names is
   * read from the revision the change was recorded on; the gem lists of both sides are followed change by change like
   * the group lists (set_gem replaces in place or appends, remove_gem takes one out), and a gem an earlier change of the
   * list put in the group is the one it put there.
   *
   * `steps`: [{ revision, parent, ops }] in the order they are applied; `parent` is the revision the ops were first
   * applied on. The ops of one call run in order with no calculation in between (copilot_bridge.lua apply_changes):
   * add_group appends a group and remove_group takes one out, nothing else moves the list, so both lists are followed
   * op by op. A step whose parent is the step before it is followed through the source branch: its parent's groups are
   * matched with the previous step's parent's, and a group made by the previous step's add_group is the one it made.
   * Returns { ops, positions, revisions, unresolved, moved, moved_gems }: the ops to send (group numbers and gem
   * positions of the target), the number of each in the whole recorded list, the revision each was recorded in, the
   * ones that cannot go anywhere (by their number in the list), the ones whose group number changed and the ones whose
   * gem position changed.
   */
  async function resolveRecordedOps({ build, steps, target }) {
    const flat = steps.flatMap((s) => s.ops.map((op) => ({ op, step: s })));
    const named = flat.some((x) => GROUP_OPS.has(x.op.op));
    if (!named || (steps.length === 1 && steps[0].parent === target)) {
      return { ops: flat.map((x) => x.op), positions: flat.map((_, i) => i + 1), revisions: flat.map((x) => x.step.revision || null), unresolved: [], moved: [], moved_gems: [] };
    }
    const pictures = new Map();
    const pictureOf = async (rev) => {
      if (!pictures.has(rev)) pictures.set(rev, (await engine.snapshot(build, { revision: rev })).skill_groups || null);
      return pictures.get(rev);
    };
    const dstPic = await pictureOf(target);
    // The target's list as the ops change it: one token per group; add_group pushes, remove_group splices. Each token
    // holds the group's gems the same way: set_gem replaces or pushes, remove_gem splices.
    const dst = (dstPic?.groups || []).map((g) => ({ group: g, gems: (g.gems || []).map(gemOf) }));
    const dstToken = new Map(dst.map((t) => [t.group.index, t]));
    const ops = [];
    const positions = [];
    const revisions = [];
    const unresolved = [];
    const moved = [];
    const movedGems = [];
    let prev = null;
    let at = 0;
    for (const step of steps) {
      const pic = await pictureOf(step.parent);
      const token = new Map(); // group number in the step's parent -> token of the target's list
      const ambiguous = new Map(); // group number in the step's parent -> tokens it could be
      const carried = new Map(); // group number in the step's parent -> its gems, followed through the step before
      if (pic && dstPic && prev && prev.revision === step.parent && prev.pic) {
        const m = groupMatch.matchGroups(prev.pic.groups, pic.groups);
        const gemsAt = (j) => pic.groups.find((x) => x.index === j)?.gems;
        for (const p of m.pairs) {
          if (prev.token.has(p.a)) token.set(p.b, prev.token.get(p.a));
          else if (prev.ambiguous.has(p.a)) ambiguous.set(p.b, prev.ambiguous.get(p.a));
          const before = prev.origin.find((x) => x.index === p.a);
          if (before) carried.set(p.b, carryGems(before.gems, gemsAt(p.b)));
        }
        for (const am of m.ambiguous) for (const j of am.b) ambiguous.set(j, am.a.flatMap((i) => (prev.token.has(i) ? [prev.token.get(i)] : [])));
        // A group the previous step's parent did not have: one its add_group made, found by its skill. add_group makes
        // a player's group; a granted one (an item equipped there) has no token and is refused, never guessed.
        const free = [...prev.created];
        for (const j of m.added) {
          const g = pic.groups.find((x) => x.index === j);
          if (!g || g.source) continue;
          const skill = normName(groupMatch.skillOf(g));
          const same = free.filter((t) => normName(t.created) === skill);
          if (same.length === 1) {
            token.set(j, same[0]);
            free.splice(free.indexOf(same[0]), 1);
            const before = prev.origin.find((x) => x.token === same[0]);
            if (before) carried.set(j, carryGems(before.gems, g.gems));
          }
        }
      } else if (pic && dstPic) {
        const m = groupMatch.matchGroups(pic.groups, dstPic.groups);
        for (const p of m.pairs) token.set(p.a, dstToken.get(p.b));
        for (const am of m.ambiguous) for (const i of am.a) ambiguous.set(i, am.b.map((j) => dstToken.get(j)));
      }
      const origin = sourceList(pic, carried);
      const created = [];
      for (const op of step.ops) {
        at += 1;
        const keep = (sent) => {
          ops.push(sent);
          positions.push(at);
          revisions.push(step.revision || null);
        };
        if (op.op === 'add_group') {
          const t = madeGroup(op);
          followSource(origin, op, null, { made: t });
          dst.push(t);
          created.push(t);
          keep(op);
          continue;
        }
        if (!GROUP_OPS.has(op.op)) {
          keep(op);
          continue;
        }
        const n = Number(op.group);
        const o = origin[n - 1];
        const t = o ? o.token || token.get(o.index) : null;
        const pos = t ? dst.indexOf(t) : -1;
        // set_gem without gem_index adds a gem at the end of the group: no position to find.
        const k = gemIndexOf(op);
        const put = op.op === 'set_gem' ? madeGem(op.gem, op.level, op.quality) : null;
        // The source's own list changes whether or not the change finds its place on the target.
        const followOwn = () => followSource(origin, op, o, { put });
        if (pos < 0) {
          const g = o?.group || null;
          const doubt = o && !o.token && ambiguous.has(o.index);
          const candidates = doubt ? ambiguous.get(o.index).map((x) => dst.indexOf(x) + 1).filter((x) => x > 0) : [];
          const reason = !pic || !dstPic ? 'SKILL_GROUPS_UNAVAILABLE' : doubt ? 'GROUP_AMBIGUOUS' : o ? 'GROUP_NOT_IN_TARGET' : 'INVALID_GROUP';
          const what = `group ${n}${step.revision ? ` of ${step.revision}` : ''}${g ? ` ('${groupMatch.skillOf(g) || '?'}'${g.source ? `, granted by ${g.source}` : ''})` : ''}`;
          const detail =
            reason === 'GROUP_AMBIGUOUS'
              ? `${what} could be group ${candidates.join(' or ')} of the target, which cannot be told apart: it was not sent to any of them.`
              : reason === 'GROUP_NOT_IN_TARGET'
                ? `${what} is not in the target revision.`
                : reason === 'SKILL_GROUPS_UNAVAILABLE'
                  ? 'PoB2 did not list the skill groups of the source or the target revision, so the group cannot be found there.'
                  : `${what} does not exist in the revision the change was recorded on.`;
          unresolved.push({ index: at, type: op.op, group: n, revision: step.revision || null, reason, ...(g ? { skill: groupMatch.skillOf(g) || null, granted_by: g.source || null } : {}), ...(doubt ? { candidates } : {}), detail });
          followOwn();
          continue;
        }
        let gemAt = null;
        if (k !== null) {
          // The same gem in the same group: by what it is, never by the position alone.
          const found = sameGem(o.gems, t.gems, k);
          if (found.at === undefined) {
            const g = o.group || null;
            const skill = g ? groupMatch.skillOf(g) || null : t.created || null;
            const what = `gem ${k}${found.gem ? ` ('${found.gem.name}')` : ''} of group ${n}${step.revision ? ` of ${step.revision}` : ''}${skill ? ` ('${skill}')` : ''}`;
            const detail =
              found.reason === 'GEM_AMBIGUOUS'
                ? `${what} could be gem ${found.candidates.join(' or ')} of group ${pos + 1} of the target, which cannot be told apart: it was not sent to any of them.`
                : found.reason === 'GEM_NOT_IN_TARGET'
                  ? `${what} is not in that group of the target revision (group ${pos + 1}): it was not sent to another gem.`
                  : `${what} does not exist in the revision the change was recorded on.`;
            unresolved.push({ index: at, type: op.op, group: n, revision: step.revision || null, reason: found.reason, skill, granted_by: g?.source || null, gem: found.gem?.name ?? null, gem_index: k, target_group: pos + 1, ...(found.candidates ? { candidates: found.candidates } : {}), detail });
            followOwn();
            continue;
          }
          gemAt = found.at;
          if (gemAt + 1 !== k) movedGems.push({ index: at, revision: step.revision || null, op: op.op, group: pos + 1, gem: found.gem.name, gem_index_recorded: k, gem_index: gemAt + 1 });
          // PoB2 gives the new gem the level and quality of the one it replaces when the change names none.
          if (put) Object.assign(put, { level: put.level ?? t.gems[gemAt].level, quality: put.quality ?? t.gems[gemAt].quality });
        }
        followOwn();
        if (GEM_OPS.has(op.op)) {
          if (gemAt === null) put && t.gems.push(put);
          else if (put) t.gems[gemAt] = put;
          else t.gems.splice(gemAt, 1);
        }
        if (pos + 1 !== n) moved.push({ index: at, revision: step.revision || null, op: op.op, group_recorded: n, group: pos + 1 });
        keep({ ...op, group: pos + 1, ...(gemAt === null ? {} : { gem_index: gemAt + 1 }) });
        if (op.op === 'remove_group') dst.splice(pos, 1);
      }
      prev = { revision: step.revision, pic, token, ambiguous, created, origin };
    }
    return { ops, positions, revisions, unresolved, moved, moved_gems: movedGems };
  }

  // ---- recorded changes, named for the version graph --------------------------------------------------------------------
  const GRAPH_LINES = 12;
  const fileSources = new Map(); // `${build}|${revision}|${sha256}` -> skill group picture read from the revision's file

  /**
   * The skill groups of `rev` as PoB2 calculates them, to read the names its children's recorded changes do not keep.
   * A revision with recorded changes was written by PoB2 itself right after them (copilot_bridge.lua apply_changes:
   * recalculated, then SaveDB), so its file lists the groups and their gems in PoB2's order and is read without the
   * engine; a gem the file names only by its skill id (a skill an item grants) sends it to PoB2 too. Any other revision
   * (an import, a restore, a quest reward correction, an adopted merge) can number its groups otherwise in the file,
   * so PoB2 calculates it (engine.snapshot, the picture resolveRecordedOps reads). null when neither can be read.
   */
  async function sourceGroups(build, rev) {
    if (!rev) return null;
    if (Array.isArray(rev.changes) && rev.changes.length) {
      const key = `${build}|${rev.id}|${rev.sha256}`;
      if (!fileSources.has(key)) {
        if (fileSources.size >= 400) fileSources.clear();
        let pic = null;
        try {
          const sets = engine.xmlFacts(build, { revision: rev.id }).skillSets;
          const groups = ((sets.find((s) => s.active) || sets[0])?.groups || []).map((g, i) => ({ index: i + 1, label: g.label || null, source: g.source || null, slot: g.slot || null, gems: g.gems.map(gemOf) }));
          if (groups.every((g) => g.gems.every((x) => x.name))) pic = { groups };
        } catch (err) {
          log('copilot lab: revision file not read for the version graph', { build, revision: rev.id, error: String(err?.message || err) });
        }
        fileSources.set(key, pic);
      }
      if (fileSources.get(key)) return fileSources.get(key);
    }
    try {
      return (await engine.snapshot(build, { revision: rev.id })).skill_groups || null;
    } catch (err) {
      log('copilot lab: skill groups not read for the version graph', { build, revision: rev.id, error: String(err?.message || err) });
      return null;
    }
  }

  /**
   * The lines of a recorded list (describeOp), with the names the recorded changes do not keep: the skill of each group,
   * the gem a set_gem or remove_gem names by its position, the gems of a group taken out and the number of a group made.
   * They are read from `pic`, the groups of the revision the list was recorded on (never rewritten), followed change by
   * change as resolveRecordedOps follows them (followSource). The group and skill are that revision's. A gem that cannot
   * be read is never guessed: its line keeps the position, and `unread` has the change's number, its position and why:
   * INVALID_GROUP (that revision has no such group), INVALID_GEM_INDEX (its group has no gem there),
   * SKILL_GROUPS_UNAVAILABLE (its groups could not be read).
   */
  function namedChangeList(ops, pic) {
    const origin = pic ? sourceList(pic) : null;
    const lines = [];
    const unread = [];
    ops.forEach((op, i) => {
      const k = gemIndexOf(op);
      const miss = (reason) => unread.push({ index: i + 1, op: op.op, group: op.group, gem_index: k, reason });
      if (!origin) {
        if (k !== null) miss('SKILL_GROUPS_UNAVAILABLE');
        return lines.push(describeOp(op));
      }
      if (op.op === 'add_group') {
        followSource(origin, op, null, { made: madeGroup(op) });
        return lines.push(describeOp(op, { detail: { group: origin.length } }));
      }
      if (!GROUP_OPS.has(op.op)) return lines.push(describeOp(op));
      const o = origin[Number(op.group) - 1] || null;
      const detail = {};
      if (o) detail.skill = (o.group ? groupMatch.skillOf(o.group) : o.token?.created) || undefined;
      if (op.op === 'remove_group' && o) detail.gems = o.gems.map((x) => x.name);
      const gem = k !== null ? o?.gems[k - 1] : null;
      if (k !== null && !gem) miss(o ? 'INVALID_GEM_INDEX' : 'INVALID_GROUP');
      if (gem && op.op === 'remove_gem') detail.removed = { name: gem.name };
      if (gem && op.op === 'set_gem') detail.replaced = { name: gem.name };
      lines.push(describeOp(op, { detail }));
      followSource(origin, op, o, { put: op.op === 'set_gem' ? madeGem(op.gem, op.level, op.quality) : null });
    });
    return { lines, unread };
  }

  /** One line per change, for lists and the version graph. */
  function describeOp(op, row) {
    const d = row?.detail || {};
    switch (op.op) {
      case 'allocate':
        return `+ ${d.name || op.name || `node ${op.node}`}${d.cost ? ` (${d.cost} pt)` : ''}`;
      case 'deallocate':
        return `- ${d.name || op.name || `node ${op.node}`}`;
      case 'set_gem': {
        // A swap names the gem it replaced; by its position when that gem's name is not known, never as an added gem.
        const where = `(group ${op.group}${d.skill ? `, ${d.skill}` : ''})`;
        const added = d.added?.name || op.gem;
        if (d.replaced) return `${d.replaced.name} -> ${added} ${where}`;
        return Number.isInteger(op.gem_index) ? `gem ${op.gem_index} -> ${added} ${where}` : `+ ${added} ${where}`;
      }
      case 'remove_gem':
        return `- ${d.removed?.name || `gem ${op.gem_index}`} (group ${op.group}${d.skill ? `, ${d.skill}` : ''})`;
      case 'equip':
        return `${op.slot}: ${d.item || String(op.item_raw).split('\n').slice(1, 3).join(' ').trim() || 'item'}${d.replaced ? ` (was ${d.replaced})` : ''}`;
      case 'unequip':
        return `${op.slot}: empty`;
      case 'set_config':
        return `config ${op.key} = ${op.value === undefined ? 'default' : op.value}`;
      case 'set_level':
        return `level ${op.level}`;
      case 'set_main_skill':
        return `main skill = group ${op.group}${d.skill ? ` (${d.skill})` : ''}`;
      case 'add_group':
        return `+ skill group${d.group ? ` ${d.group}` : ''}: ${(d.gems || op.gems || []).map((g) => g.name || g.gem).join(' + ')}${op.include === true ? ' (in Full DPS)' : op.include === false ? ' (not in Full DPS)' : ''}`;
      case 'set_full_dps':
        return `Full DPS, group ${op.group}${d.skill ? ` (${d.skill})` : ''}: ${op.mode === 'auto' ? 'automatic' : op.mode === 'on' ? 'counted' : 'not counted'}`;
      case 'remove_group':
        return `- skill group ${op.group}${(d.gems || []).length ? ` (${d.gems.join(' + ')})` : ''}`;
      case 'set_ascendancy':
        return `ascendancy = ${d.after || op.name}`;
      case 'custom_mods':
        return op.mode === 'clear' ? 'hypothetical modifiers: none' : `hypothetical: ${(op.lines || []).join('; ')}`;
      default:
        return String(op.op);
    }
  }

  // ---- measuring -------------------------------------------------------------------------------------------------------
  function headline(info, raw) {
    const primary = m.primaryMetric(info || {}, raw || {});
    const res = m.resistances(raw || {});
    return {
      primary_dps: { field: primary.field, value: round(primary.value, 1), confidence: primary.confidence, ...(primary.sum_of ? { sum_of: primary.sum_of } : {}) },
      ehp: round(m.num(raw, 'TotalEHP'), 0),
      life: m.num(raw, 'Life'),
      energy_shield: m.num(raw, 'EnergyShield'),
      mana: m.num(raw, 'Mana'),
      spirit_unreserved: m.num(raw, 'SpiritUnreserved'),
      resists: { fire: res.fire?.value ?? null, cold: res.cold?.value ?? null, lightning: res.lightning?.value ?? null, chaos: res.chaos?.value ?? null },
      level: m.num(raw, 'CharacterLevel'),
    };
  }

  /** New problems the change creates (never the ones the build already had). */
  function newProblems(before, after) {
    const out = requirementWarnings(after, '', before);
    const rb = m.resistances(before);
    const ra = m.resistances(after);
    for (const el of ['fire', 'cold', 'lightning']) {
      const b = rb[el];
      const a = ra[el];
      if (!a || !b || a.missing_to_cap === null || b.missing_to_cap === null) continue;
      if (a.missing_to_cap > 0 && a.missing_to_cap > Math.max(0, b.missing_to_cap)) out.push(`${b.missing_to_cap > 0 ? 'RES_DEFICIT_WORSENED' : 'RES_CAP_LOST'}: ${el} ${b.value}% -> ${a.value}% (cap ${a.cap}%)`);
    }
    return out;
  }

  /** before/after of one applied change set, in the fields the lab compares. */
  function measure(info, before, after) {
    const primary = m.primaryMetric(info || {}, before);
    const dmg = change(primary.field, before, after, 1);
    const def = defenseChange(before, after);
    return {
      primary: { ...dmg, confidence: primary.confidence },
      defense: def,
      max_hit: maxHitChange(before, after),
      deltas: m.deltas(before, after, { primaryField: primary.field }),
      problems: newProblems(before, after),
      after: headline(info, after),
    };
  }

  /** Each hypothetical modifier line of a change set with what PoB2 made of it (recognized or unsupported + reason). */
  function modifierRows(rows) {
    const out = [];
    for (const r of rows || []) {
      if (r.op !== 'custom_mods') continue;
      for (const l of r.detail?.lines || []) out.push({ line: l.line, status: l.status, ...(l.reason ? { reason: l.reason } : {}), ...(l.unparsed ? { unparsed: l.unparsed } : {}), ...(l.parsed ? { parsed: l.parsed } : {}) });
    }
    return out;
  }

  /** One warning per line PoB2 did not count: it is "not verified", never "does not work". */
  function modifierWarnings(lines) {
    return (lines || [])
      .filter((l) => l.status !== 'recognized')
      .map((l) => `MODIFIER_NOT_VERIFIED: '${l.line}' (${l.reason || 'NOT_RECOGNIZED'}${l.unparsed ? `, unread part: '${l.unparsed}'` : ''}). PoB2 did not count this line, so no number here includes it. That is "not verified", not "does not work".`);
  }

  const onlyUnreadModifiers = (bad) => bad.length > 0 && bad.every((row) => row.op === 'custom_mods' && row.reason === 'NO_MODIFIER_RECOGNIZED');

  /** `positions`: the number of each op in the list asked for (toOps); without it, an op's own position. */
  function opWarnings(rows, ops, positions) {
    const out = [];
    for (const r of rows || []) {
      if (r.status === 'applied') continue;
      const d = r.detail || {};
      // What PoB2 said was wrong, when it names it: the gems it does not know, the ascendancies the class has.
      const hint = Array.isArray(d.missing) && d.missing.length ? `: PoB2 has no gem named ${d.missing.map((g) => `'${g}'`).join(', ')}` : Array.isArray(d.available) && d.available.length ? `: ${d.class || 'this class'} has ${d.available.join(', ')}` : '';
      out.push(`CHANGE_${r.status === 'skipped' ? 'SKIPPED' : 'FAILED'}: #${positions?.[r.index - 1] ?? r.index} ${describeOp(ops[r.index - 1] || { op: r.op }, r)} (${r.reason || 'unknown'}${hint})`);
    }
    return out;
  }

  /**
   * What became of each change of a list, by its number in the list asked for (D21: codes and fields; the text is the
   * reader's). `failed`: unresolved, failed in PoB2, skipped for a reason other than "the build already is like that",
   * or hypothetical lines PoB2 did not read (engine/change-rows.cjs). `would_apply`: applied. `already_as_asked`:
   * skipped because the build already is as the change asks. `revisions[k]`: the revision ops[k] was recorded in (merge).
   */
  function changeOutcomes({ changes, ops, positions, rows, unresolved = [], revisions } = {}) {
    const failed = unresolved.map((u) => ({
      index: u.index,
      type: u.type,
      text: unresolvedText(u),
      status: 'unresolved',
      reason: u.reason,
      ...(u.node !== undefined ? { node: u.node } : {}),
      ...(u.group !== undefined ? { group: u.group } : {}),
      ...(u.slot ? { slot: u.slot } : {}),
      ...(u.not_loaded ? { not_loaded: u.not_loaded } : {}),
      ...(u.use ? { use: u.use } : {}),
      // A recorded change applied on another revision (resolveRecordedOps): where it came from and what its group was.
      ...(u.revision ? { revision: u.revision } : {}),
      ...(u.skill !== undefined ? { skill: u.skill } : {}),
      ...(u.granted_by ? { granted_by: u.granted_by } : {}),
      ...(u.candidates ? { candidates: u.candidates } : {}),
      // ... and, for a change that names a gem by its position, the gem it was recorded on and the same group there.
      ...(u.gem !== undefined ? { gem: u.gem } : {}),
      ...(u.gem_index !== undefined ? { gem_index: u.gem_index } : {}),
      ...(u.target_group !== undefined ? { target_group: u.target_group } : {}),
    }));
    const wouldApply = [];
    const asAsked = [];
    (ops || []).forEach((op, i) => {
      const row = (rows || [])[i];
      const index = positions?.[i] ?? i + 1;
      const type = changes?.[index - 1]?.type;
      const one = { index, ...(type ? { type } : { op: op.op }), text: describeOp(op, row), ...(revisions?.[i] ? { revision: revisions[i] } : {}) };
      const kind = changeRows.outcome(row);
      if (kind === 'applied') return wouldApply.push(one);
      if (kind === 'as_asked') return asAsked.push({ ...one, reason: row.reason });
      const d = row?.detail || {};
      const unread = changeRows.unreadLines(row);
      failed.push({
        ...one,
        // 'partial': PoB2 applied the change but left part of it out (hypothetical lines it did not read).
        status: !row ? 'unknown' : unread.length ? 'partial' : row.status,
        reason: unread.length ? 'MODIFIER_NOT_VERIFIED' : row?.reason || 'unknown',
        ...(Array.isArray(d.missing) && d.missing.length ? { missing: d.missing } : {}),
        ...(Array.isArray(d.available) && d.available.length ? { available: d.available, ...(d.class ? { class: d.class } : {}) } : {}),
        ...(unread.length ? { lines: unread.map((l) => ({ line: l.line, reason: l.reason || 'NOT_RECOGNIZED', ...(l.unparsed ? { unparsed: l.unparsed } : {}) })) } : {}),
      });
    });
    failed.sort((a, b) => a.index - b.index);
    return { failed, would_apply: wouldApply, already_as_asked: asAsked };
  }

  /** Removes a branch made for a save that wrote nothing: only while its head is still the revision it was made at. */
  async function dropUnusedBranch(build, name, head) {
    const b = engine.listBranches(build).branches.find((x) => x.name === name);
    if (b && b.head === head) await engine.deleteBranch(build, name).catch(() => {});
  }

  /** The refusal of a save that could not take every change: nothing was written, and the fields say why. */
  function notSavedError(code, outcome, total, more = {}) {
    const list = outcome.failed.map((f) => `#${f.index}${f.revision ? ` of ${f.revision}` : ''} ${f.text} (${f.reason})`).join('; ');
    const rest = outcome.would_apply.length ? ` ${outcome.would_apply.length} other change(s) would apply (${outcome.would_apply.map((w) => `#${w.index}`).join(', ')}): fix or drop the failed ones and save again.` : '';
    return new CopilotError(code, `${outcome.failed.length} of ${total} change(s) could not be applied as asked, so nothing was saved: ${list}.${rest}`, { reason: 'changes-not-applied', ...outcome, ...more });
  }

  // ---- one change set ----------------------------------------------------------------------------------------------------
  /**
   * Applies a change set to a build revision. Without `save` nothing is written; `not_applied` lists the changes that
   * are not in the numbers. With `save` the result becomes a new revision on `branch` (created from the base revision
   * when it does not exist yet) and is loaded again from the file, and the list is saved whole or not at all: one
   * change that cannot be applied as asked refuses the save (details.reason 'changes-not-applied', with `failed`,
   * `would_apply` and `already_as_asked` by the change's number in the list) and leaves no revision and no branch.
   */
  async function applyChanges({ build, revision, branch, changes, save = false, label, hypothesis, simulation, scenario } = {}) {
    const meta = engine.getBuild(build);
    let baseRevision = revision;
    let targetBranch = branch || null;
    let createdBranch = null;
    const existing = targetBranch ? engine.listBranches(meta.id).branches.find((b) => b.name === String(targetBranch).toLowerCase()) : null;
    // Resolved on the revision the changes will sit on, before anything is created: a bad change set leaves no trace.
    const resolveAt = revision || existing?.head || undefined;
    const { ops, unresolved, positions } = await toOps(changes, { build: meta.id, revision: resolveAt });
    if (unresolved.length && !ops.length) {
      throw new CopilotError(CODES.INVALID_ARGS, `Some changes could not be resolved; nothing was applied. ${unresolved.map(unresolvedText).join(' ')}`, { unresolved, ...(save ? { reason: 'changes-not-applied' } : {}), ...changeOutcomes({ changes, unresolved }) });
    }
    if (save && unresolved.length) {
      // Refused before anything is created or written. PoB2 runs the other changes only to say which would apply.
      const dry = await engine.applyChanges({ build: meta.id, revision: resolveAt, ops, simulation });
      throw notSavedError(CODES.INVALID_ARGS, changeOutcomes({ changes, ops, positions, rows: dry.result.ops, unresolved }), changes.length, { unresolved });
    }
    if (save && targetBranch && !existing) {
      const made = await engine.createBranch(meta.id, targetBranch, { from: revision, note: clip(hypothesis?.title || label || '', 200) });
      targetBranch = made.branch.name;
      createdBranch = targetBranch;
      baseRevision = made.branch.head;
    }
    let out;
    try {
      out = await engine.applyChanges({
        build: meta.id,
        revision: baseRevision,
        branch: targetBranch || undefined,
        ops,
        save,
        label: label || clip(hypothesis?.title || '', 120) || undefined,
        extra: hypothesis ? { hypothesis: slimHypothesis(hypothesis) } : undefined,
        simulation,
      });
    } catch (err) {
      // Nothing was saved, so the branch made for this save goes too (a revision saved that PoB2 could not load back
      // keeps its branch).
      if (createdBranch) await dropUnusedBranch(meta.id, createdBranch, baseRevision);
      if (err?.details?.reason === 'changes-not-applied') throw notSavedError(CODES.CONFLICT, changeOutcomes({ changes, ops, positions, rows: err.details.ops }), changes.length);
      throw err;
    }
    const r = out.result;
    const outcome = changeOutcomes({ changes, ops, positions, rows: r.ops, unresolved });
    const measured = measure(r.build, r.before, r.after);
    const modifiers = modifierRows(r.ops);
    const scenarioMods = out.scenario?.custom_mods || [];
    const hypothetical = out.hypothetical || [];
    const warnings = [...(out.build_warnings || []), ...unresolved.map((u) => `CHANGE_UNRESOLVED: ${unresolvedText(u)}`), ...opWarnings(r.ops, ops, positions), ...modifierWarnings([...modifiers, ...scenarioMods]), ...fullDps.warnings(out.full_dps), ...measured.problems];
    if (outcome.failed.length) {
      warnings.push(`CHANGES_NOT_IN_NUMBERS: ${outcome.failed.map((f) => `#${f.index}`).join(', ')} of ${changes.length} change(s) are not (or not fully) in these numbers (not_applied says why). Saving this list as it is would be refused: nothing is saved unless every change applies.`);
    }
    if (hypothetical.length || scenarioMods.some((l) => l.status === 'recognized')) {
      warnings.push('HYPOTHETICAL: these numbers include modifiers the player does not have. Present the result as a "what if" scenario.');
    }
    const flat = (measured.primary.pct === null || Math.abs(measured.primary.pct) < EFFECT_EPS_PCT) && (measured.defense.pct === null || Math.abs(measured.defense.pct) < EFFECT_EPS_PCT) && !measured.deltas.some((d) => d.direction !== 'same');
    if (flat && modifiers.some((l) => l.status === 'recognized')) warnings.push(`NO_MEASURED_EFFECT: ${NO_EFFECT_NOTE}`);
    if ((r.unrecognized_gems || []).length) warnings.push(`UNRECOGNIZED_GEMS: ${r.unrecognized_gems.map((g) => g.name).join(', ')} count for nothing in PoB2.`);
    const data = {
      build: { id: out.meta.id, name: out.meta.name, revision: out.rev.id, branch: out.rev.branch || 'main' },
      changes: ops.map((op, i) => ({ index: positions[i], text: describeOp(op, (r.ops || [])[i]), status: (r.ops || [])[i]?.status || 'unknown', reason: (r.ops || [])[i]?.reason || null })),
      applied: r.applied || 0,
      // The changes of the list that are not (or not fully) in these numbers, by their number in the list, and why.
      not_applied: outcome.failed,
      before: headline(r.build, r.before),
      ...measured,
      points_used_after: r.points_used ?? null,
      evidence: 'simulated',
      // Hypothetical modifiers: `lines` are the ones the changed build carries, `modifiers` each line of this call
      // with PoB2's reading of it. `scenario` is the scenario the measurement ran under, when one was given.
      hypothetical: { active: hypothetical.length > 0, lines: hypothetical, modifiers },
      // Which skill groups the changed build counts in Full DPS and why (engine/full-dps.cjs, D35).
      full_dps: out.full_dps || null,
      ...(scenario || scenarioMods.length || out.scenario?.campaign ? { scenario: { ...(scenario || {}), ...(scenarioMods.length ? { modifiers: scenarioMods } : {}), ...(out.scenario?.campaign ? { campaign: out.scenario.campaign } : {}) } } : {}),
      saved: false,
      warnings,
      assumptions: out.assumptions,
      source: out.source,
      as_of: out.as_of,
    };
    if (out.saved) {
      const snap = out.saved.snapshot;
      data.saved = true;
      data.revision = { id: out.saved.revision.id, branch: out.saved.branch, parent: out.rev.id, label: out.saved.revision.label };
      data.branch_created = createdBranch;
      data.verified = headline(snap.info, snap.raw);
      const drift = driftWarning(measured.after, data.verified);
      if (drift) data.warnings.push(drift);
    }
    return data;
  }

  /** The saved file loaded again must show what the in-memory change showed; a real gap is said, never hidden. */
  function driftWarning(expected, verified) {
    const a = expected?.primary_dps?.value;
    const b = verified?.primary_dps?.value;
    if (!Number.isFinite(a) || !Number.isFinite(b) || !a) return null;
    const pct = Math.abs((b - a) / a) * 100;
    return pct > 0.5 ? `VERIFY_DRIFT: the saved revision loads with primary DPS ${b} instead of ${a} (${round(pct, 2)}% apart). Trust the saved revision's numbers.` : null;
  }

  function slimHypothesis(h) {
    if (!h || typeof h !== 'object') return null;
    return {
      title: clip(h.title, 120),
      rationale: clip(h.rationale, 600),
      mechanics: Array.isArray(h.mechanics) ? h.mechanics.slice(0, 8).map((x) => clip(x, 60)) : [],
      success_condition: clip(h.success_condition, 240),
      evidence: Array.isArray(h.evidence) ? h.evidence.slice(0, 6).map((x) => clip(x, 240)) : [],
      exotic: !!h.exotic,
    };
  }

  // ---- experiments -------------------------------------------------------------------------------------------------------
  const expRel = (id) => `experiments/${id}.json`;
  const candRel = (id, cid) => `experiments/${id}/${cid}.xml`;

  function readExperiment(id) {
    if (!EXPERIMENT_ID_RE.test(String(id || ''))) throw new CopilotError(CODES.INVALID_ARGS, `Invalid experiment id '${id}'.`);
    const exp = store.readJson(expRel(id), null);
    if (!exp || exp.id !== id) throw new CopilotError(CODES.NOT_FOUND, `Experiment '${id}' not found.`);
    // A run that the app closed in the middle of: what was simulated stays, the rest never ran.
    if ((exp.status === 'running' || exp.status === 'queued') && !running.has(id)) {
      exp.status = 'interrupted';
      for (const c of exp.candidates) if (c.status === 'pending' || c.status === 'running') c.status = 'skipped';
    }
    return exp;
  }

  function writeExperiment(exp) {
    exp.updated_at = iso();
    store.writeJson(expRel(exp.id), exp);
    return exp;
  }

  /** Removes the experiments of a build that is being deleted (their candidates are copies of that build). */
  function removeExperimentsOf(buildId) {
    const ids = [];
    for (const name of store.list('experiments')) {
      const id = String(name).replace(/\.json$/, '');
      if (!EXPERIMENT_ID_RE.test(id) || !String(name).endsWith('.json')) continue;
      let exp;
      try {
        exp = store.readJson(expRel(id), null);
      } catch {
        continue;
      }
      if (exp?.build?.id === buildId) ids.push(id);
    }
    const busy = ids.find((id) => running.has(id));
    if (busy) throw new CopilotError(CODES.CONFLICT, `Experiment '${busy}' of this build is still running: cancel it or wait before deleting the build.`, { experiment: busy });
    for (const id of ids) {
      store.remove(expRel(id));
      store.remove(`experiments/${id}`);
    }
    return ids;
  }

  function listExperiments({ build } = {}) {
    const out = [];
    for (const name of store.list('experiments')) {
      const id = String(name).replace(/\.json$/, '');
      if (!EXPERIMENT_ID_RE.test(id) || !String(name).endsWith('.json')) continue;
      try {
        const e = readExperiment(id);
        if (build && e.build.id !== build) continue;
        out.push(brief(e));
      } catch {
        /* unreadable file: skip */
      }
    }
    out.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return out;
  }

  function brief(e) {
    const count = (s) => e.candidates.filter((c) => c.status === s).length;
    return {
      id: e.id,
      title: e.title,
      goal: e.goal,
      status: e.status,
      build: e.build,
      base: e.base,
      round: e.round,
      parent_experiment: e.parent_experiment || null,
      objective: e.objective,
      candidates: e.candidates.length,
      simulated: count('simulated'),
      invalid: count('invalid'),
      failed: count('failed') + count('unsupported'),
      finalists: e.finalists || [],
      created_at: e.created_at,
      finished_at: e.finished_at || null,
    };
  }

  /**
   * Starts a campaign. Returns as soon as it is saved; the candidates run one after the other in the background
   * (each alone on the base revision, under the same simulation config), and the file is rewritten after each.
   */
  async function startExperiment({ build, revision, branch, title, goal, objective = 'balanced', constraints = {}, candidates, parent_experiment, max_finalists = 5, time_limit_s = 240, simulation, scenario } = {}) {
    if (!OBJECTIVES.includes(objective)) throw new CopilotError(CODES.INVALID_ARGS, `objective must be one of ${OBJECTIVES.join(', ')}.`);
    if (!Array.isArray(candidates) || !candidates.length) throw new CopilotError(CODES.INVALID_ARGS, 'An experiment needs at least one candidate.');
    if (candidates.length > MAX_CANDIDATES) throw new CopilotError(CODES.INVALID_ARGS, `At most ${MAX_CANDIDATES} candidates per experiment; run another round for more.`);
    const meta = engine.getBuild(build);
    let baseRev = revision || null;
    let baseBranch = meta.current_branch || 'main';
    if (branch) {
      const b = engine.listBranches(meta.id).branches.find((x) => x.name === String(branch).toLowerCase());
      if (!b) throw new CopilotError(CODES.NOT_FOUND, `Branch '${branch}' not found.`, { branches: engine.listBranches(meta.id).branches.map((x) => x.name) });
      baseBranch = b.name;
      if (!baseRev) baseRev = b.head;
    }
    // The baseline, measured once: every candidate is compared with these numbers.
    const snap = await engine.snapshot(meta.id, { revision: baseRev || undefined, simulation });
    let parentRound = 0;
    if (parent_experiment) parentRound = readExperiment(parent_experiment).round || 1;
    const id = `exp-${crypto.randomBytes(5).toString('hex')}`;
    const exp = {
      schema: 1,
      id,
      title: clip(title || goal || 'Experiment', 120),
      goal: clip(goal || '', 600),
      objective,
      constraints: {
        min_damage_change_pct: Number.isFinite(constraints.min_damage_change_pct) ? constraints.min_damage_change_pct : null,
        min_defense_change_pct: Number.isFinite(constraints.min_defense_change_pct) ? constraints.min_defense_change_pct : null,
        allow_new_problems: constraints.allow_new_problems === true,
      },
      build: { id: snap.build.id, name: snap.build.name },
      base: { revision: snap.revision.id, branch: baseBranch, sha256: snap.revision.sha256 },
      round: parentRound + 1,
      parent_experiment: parent_experiment || null,
      simulation: snap.simulation,
      // The scenario every candidate (and the baseline) is measured under, when the experiment was given one.
      ...(simulation ? { scenario: { ...(scenario || {}), override: simulation, ...(snap.scenario?.custom_mods?.length ? { modifiers: snap.scenario.custom_mods } : {}), ...(snap.scenario?.campaign ? { campaign: snap.scenario.campaign } : {}) } } : {}),
      assumptions: snap.assumptions,
      source: snap.source,
      pob_version: snap.pob?.version || null,
      baseline: headline(snap.info, snap.raw),
      baseline_warnings: [...(snap.build_warnings || []), ...modifierWarnings(snap.scenario?.custom_mods)],
      status: 'queued',
      stop_reason: null,
      max_finalists: Math.max(1, Math.min(8, Number(max_finalists) || 5)),
      time_limit_s: Math.max(20, Math.min(900, Number(time_limit_s) || 240)),
      progress: { done: 0, total: candidates.length },
      candidates: candidates.map((c, i) => ({
        id: `c${i + 1}`,
        title: clip(c.title || `Candidate ${i + 1}`, 120),
        hypothesis: slimHypothesis({ ...c.hypothesis, title: c.title }) || {},
        changes: c.changes,
        status: 'pending',
        evidence: 'hypothesis',
      })),
      finalists: [],
      created_at: iso(),
      started_at: null,
      finished_at: null,
    };
    for (const c of exp.candidates) {
      if (!Array.isArray(c.changes) || !c.changes.length) throw new CopilotError(CODES.INVALID_ARGS, `Candidate '${c.title}' has no changes.`);
    }
    writeExperiment(exp);
    const state = { cancel: false, done: null };
    running.set(id, state);
    state.done = runExperiment(exp, state)
      .catch((err) => {
        log('lab: experiment crashed', { id, error: String(err?.message || err) });
        exp.status = 'failed';
        exp.stop_reason = clip(err?.message || err, 300);
        exp.finished_at = iso();
        writeExperiment(exp);
      })
      .finally(() => {
        running.delete(id);
        emit({ type: 'experiment', id, status: exp.status, progress: exp.progress });
      });
    emit({ type: 'experiment', id, status: exp.status, progress: exp.progress });
    return exp;
  }

  async function runCandidate(exp, c) {
    const t0 = Date.now();
    const where = { build: exp.build.id, revision: exp.base.revision };
    c.status = 'running';
    try {
      const { ops, unresolved } = await toOps(c.changes, where);
      if (unresolved.length) {
        c.status = 'invalid';
        c.reasons = unresolved.map(unresolvedText);
        return;
      }
      const out = await engine.applyChanges({ ...where, ops, keepXml: true, simulation: exp.scenario?.override });
      const r = out.result;
      c.change_list = ops.map((op, i) => ({ text: describeOp(op, (r.ops || [])[i]), status: (r.ops || [])[i]?.status || 'unknown', reason: (r.ops || [])[i]?.reason || null }));
      const bad = (r.ops || []).filter((row) => row.status !== 'applied');
      const modifiers = modifierRows(r.ops);
      if (modifiers.length) c.modifiers = modifiers;
      if ((out.hypothetical || []).length) c.hypothetical = out.hypothetical;
      const unread = modifiers.filter((l) => l.status !== 'recognized');
      if (unread.length && (!bad.length || onlyUnreadModifiers(bad))) {
        // PoB2 did not count some of the hypothetical lines: whatever it measured is not this hypothesis.
        c.status = 'unsupported';
        c.evidence = 'unsupported';
        c.reasons = modifierWarnings(unread);
        return;
      }
      if (bad.length) {
        // A change set that only partly applies is not the hypothesis: its numbers would describe another build.
        c.status = 'invalid';
        c.reasons = opWarnings(r.ops, ops);
        return;
      }
      const measured = measure(r.build, r.before, r.after);
      c.ops = ops;
      c.metrics = measured.after;
      c.primary = measured.primary;
      c.defense = measured.defense;
      c.max_hit = measured.max_hit;
      c.deltas = measured.deltas.slice(0, 24);
      c.problems = measured.problems;
      c.points_used = r.points_used ?? null;
      c.warnings = [];
      if ((r.unrecognized_gems || []).length) {
        c.status = 'unsupported';
        c.evidence = 'unsupported';
        c.reasons = [`PoB2 does not know ${r.unrecognized_gems.map((g) => `'${g.name}'`).join(', ')}: it counts for nothing, so these numbers do not test the hypothesis.`];
        return;
      }
      if (r.xml) {
        store.writeText(candRel(exp.id, c.id), r.xml);
        c.has_build = true;
        // The Full DPS marks of the candidate's skill groups go with its build when it becomes a revision.
        if ((out.full_dps_marks || []).length) c.full_dps_marks = out.full_dps_marks;
      }
      c.status = 'simulated';
      c.evidence = 'simulated';
      const dp = measured.primary.pct;
      const fp = measured.defense.pct;
      if ((dp === null || Math.abs(dp) < EFFECT_EPS_PCT) && (fp === null || Math.abs(fp) < EFFECT_EPS_PCT) && !measured.deltas.some((d) => d.direction !== 'same')) {
        c.verdict = 'no_measured_effect';
        c.evidence = 'unsupported';
        c.warnings.push(`NO_MEASURED_EFFECT: ${NO_EFFECT_NOTE}`);
      }
    } catch (err) {
      const e = isCopilotError(err) ? err : new CopilotError(CODES.ENGINE_ERROR, String(err?.message || err));
      c.status = 'failed';
      c.evidence = 'hypothesis';
      c.reasons = [`${e.code}: ${clip(e.message, 300)}`];
      if (e.code === CODES.POB_NOT_CONFIGURED) throw e; // nothing else can run either
    } finally {
      c.duration_ms = Date.now() - t0;
    }
  }

  /** Feasibility, score, Pareto frontier and finalists, from what was simulated so far. */
  function evaluate(exp) {
    const k = exp.constraints;
    const sim = exp.candidates.filter((c) => c.status === 'simulated');
    for (const c of sim) {
      const dp = c.primary?.pct ?? 0;
      const fp = c.defense?.pct ?? 0;
      c.violations = [];
      if (k.min_damage_change_pct !== null && dp < k.min_damage_change_pct) c.violations.push(`damage ${dp}% is below the limit of ${k.min_damage_change_pct}%`);
      if (k.min_defense_change_pct !== null && fp < k.min_defense_change_pct) c.violations.push(`defense ${fp}% is below the limit of ${k.min_defense_change_pct}%`);
      if (!k.allow_new_problems && (c.problems || []).length) c.violations.push(...c.problems);
      c.feasible = !c.violations.length;
      c.score = round(objectiveScore(exp.objective, dp, fp), 2);
      if (c.verdict !== 'no_measured_effect') c.verdict = dp >= EFFECT_EPS_PCT && fp >= -EFFECT_EPS_PCT ? 'improves' : fp >= EFFECT_EPS_PCT && dp >= -EFFECT_EPS_PCT ? 'improves' : dp > 0 || fp > 0 ? 'tradeoff' : 'worse';
    }
    // Pareto over (damage %, defense %) among feasible candidates, with the baseline itself as the point (0, 0):
    // keeping the build as it is costs nothing, so a candidate worse on both axes is dominated by it.
    const points = sim.filter((c) => c.feasible && c.verdict !== 'no_measured_effect').map((c) => ({ id: c.id, d: c.primary?.pct ?? 0, f: c.defense?.pct ?? 0 }));
    const all = [...points, { id: 'baseline', d: 0, f: 0 }];
    for (const c of sim) {
      c.pareto = false;
      c.dominated_by = null;
    }
    for (const p of points) {
      const dom = all.find((q) => q.id !== p.id && q.d >= p.d && q.f >= p.f && (q.d > p.d || q.f > p.f));
      const c = sim.find((x) => x.id === p.id);
      c.pareto = !dom;
      c.dominated_by = dom ? dom.id : null;
    }
    const eligible = sim.filter((c) => c.feasible && c.verdict !== 'no_measured_effect');
    // The provider's order applies only to candidates it judged; the measured score alone orders the rest.
    const ranked = sim.some((c) => c.judgment) && typeof decision?.rank === 'function' ? decision.rank(eligible, { objective: exp.objective }) : rankCandidates(eligible, { objective: exp.objective });
    const finalists = [];
    for (const c of ranked) {
      if (finalists.length >= exp.max_finalists) break;
      if (c.pareto) finalists.push(c.id);
    }
    // Originality: the best exotic candidate that beats the baseline on some axis stays among the finalists even when
    // a conventional one dominates it (vision document, 9.3).
    const exotic = ranked.find((c) => c.hypothesis?.exotic && !finalists.includes(c.id) && c.dominated_by !== 'baseline');
    if (exotic) {
      if (finalists.length >= exp.max_finalists) finalists.pop();
      finalists.push(exotic.id);
      exotic.kept_as = 'exotic';
    }
    exp.finalists = finalists;
    exp.frontier = points.filter((p) => sim.find((c) => c.id === p.id)?.pareto).map((p) => p.id);
  }

  async function runExperiment(exp, state) {
    exp.status = 'running';
    exp.started_at = iso();
    writeExperiment(exp);
    const deadline = Date.now() + exp.time_limit_s * 1000;
    for (const c of exp.candidates) {
      if (state.cancel) {
        exp.stop_reason = 'cancelled';
        break;
      }
      if (Date.now() > deadline) {
        exp.stop_reason = 'time_limit';
        break;
      }
      try {
        await runCandidate(exp, c);
      } catch (err) {
        exp.stop_reason = `${err?.code || 'ENGINE_ERROR'}: ${clip(err?.message, 240)}`;
        break;
      }
      exp.progress.done += 1;
      evaluate(exp);
      writeExperiment(exp);
      emit({ type: 'candidate', id: exp.id, candidate: c.id, status: c.status, progress: exp.progress });
    }
    for (const c of exp.candidates) if (c.status === 'pending' || c.status === 'running') c.status = 'skipped';
    evaluate(exp);
    if (judging() && !state.cancel) {
      // After every number is in: one judgment per simulated candidate. A failure here never fails the experiment.
      try {
        await decision.judge(exp);
      } catch (err) {
        exp.decision = { provider: decision.id || 'external', judged: 0, failed: 0, error: { code: 'PROVIDER_ERROR', error: clip(err?.message || err, 200) }, at: iso() };
      }
      evaluate(exp);
    }
    exp.status = exp.stop_reason === 'cancelled' ? 'cancelled' : exp.stop_reason && exp.stop_reason !== 'time_limit' ? 'failed' : 'done';
    exp.finished_at = iso();
    writeExperiment(exp);
  }

  /** Waits for a running experiment up to `ms`; resolves with the experiment as it is then. */
  async function waitExperiment(id, ms = 0) {
    const state = running.get(id);
    if (state && ms > 0) {
      let timer;
      await Promise.race([state.done, new Promise((resolve) => (timer = setTimeout(resolve, ms)))]);
      clearTimeout(timer);
    }
    return readExperiment(id);
  }

  function cancelExperiment(id) {
    const exp = readExperiment(id);
    const state = running.get(id);
    if (!state) return { experiment: exp, cancelled: false };
    state.cancel = true;
    return { experiment: exp, cancelled: true };
  }

  /**
   * A simulated candidate becomes a revision on a branch (created from the experiment's base revision when new).
   * When the branch still points at the base revision the candidate's saved build is used as it is; when the branch
   * moved on, the candidate's changes are applied again on its head, so nothing there is lost. Applied again, they are
   * saved all or none (applyChanges): a change the head no longer takes refuses the promotion with the fields.
   */
  async function promoteCandidate({ experiment, candidate, branch, label } = {}) {
    const exp = readExperiment(experiment);
    const c = exp.candidates.find((x) => x.id === candidate);
    if (!c) throw new CopilotError(CODES.NOT_FOUND, `Candidate '${candidate}' not found in ${exp.id}.`, { candidates: exp.candidates.map((x) => x.id) });
    if (c.status !== 'simulated' || !c.ops) throw new CopilotError(CODES.CONFLICT, `Candidate '${candidate}' was not simulated (${c.status}); it cannot become a revision.`);
    const wanted = branch || `lab-${exp.id.slice(4, 10)}-${c.id}`;
    const branches = engine.listBranches(exp.build.id).branches;
    let target = branches.find((b) => b.name === String(wanted).toLowerCase());
    let created = false;
    if (!target) {
      target = (await engine.createBranch(exp.build.id, wanted, { from: exp.base.revision, note: clip(`${exp.title}: ${c.title}`, 200) })).branch;
      created = true;
    }
    const extra = { experiment: exp.id, candidate: c.id, hypothesis: c.hypothesis };
    const text = label || c.title;
    let revision;
    let verified;
    let sent = null;
    try {
      if (target.head === exp.base.revision && c.has_build) {
        const xml = store.readText(candRel(exp.id, c.id), null);
        if (!xml) throw new CopilotError(CODES.NOT_FOUND, 'The saved build of this candidate is missing; run the experiment again.');
        const out = await engine.addLabRevision({ build: exp.build.id, branch: target.name, xml, parents: [exp.base.revision], label: text, reason: 'experiment', changes: c.ops, extra: fullDps.withMarks(extra, c.full_dps_marks) });
        revision = out.revision;
        verified = out.snapshot ? headline(out.snapshot.info, out.snapshot.raw) : null;
      } else {
        // The candidate's changes name the skill groups of the experiment's base, and the gems by their position there;
        // the head may number the groups otherwise and hold the gems at other positions.
        sent = await resolveRecordedOps({ build: exp.build.id, steps: [{ revision: null, parent: exp.base.revision, ops: c.ops }], target: target.head });
        if (sent.unresolved.length) {
          const dry = sent.ops.length ? await engine.applyChanges({ build: exp.build.id, revision: target.head, ops: sent.ops }) : null;
          throw notSavedError(CODES.CONFLICT, changeOutcomes({ ops: sent.ops, positions: sent.positions, rows: dry?.result.ops, unresolved: sent.unresolved }), c.ops.length, { branch: target.name, head: target.head });
        }
        const out = await engine.applyChanges({ build: exp.build.id, branch: target.name, ops: sent.ops, save: true, label: text, extra });
        revision = out.saved.revision;
        verified = headline(out.saved.snapshot.info, out.saved.snapshot.raw);
      }
    } catch (err) {
      // Nothing was saved, so a branch made for this promotion goes too (one with a revision saved stays).
      if (created) await dropUnusedBranch(exp.build.id, target.name, target.head);
      // PoB2's refusal (details.ops: its row per change), told by the change's number in the candidate's list.
      if (err?.details?.reason === 'changes-not-applied' && Array.isArray(err.details.ops)) {
        throw notSavedError(CODES.CONFLICT, changeOutcomes({ ops: sent?.ops || c.ops, positions: sent?.positions, rows: err.details.ops }), c.ops.length, { branch: target.name, head: target.head });
      }
      throw err;
    }
    c.promoted = { branch: target.name, revision: revision.id, at: iso() };
    writeExperiment(exp);
    const warnings = [];
    const drift = target.head === exp.base.revision ? driftWarning(c.metrics, verified) : null;
    if (drift) warnings.push(drift);
    return {
      build: exp.build,
      experiment: exp.id,
      candidate: { id: c.id, title: c.title },
      branch: target.name,
      branch_created: created,
      revision: { id: revision.id, parent: revision.parent, label: revision.label },
      verified,
      expected: c.metrics,
      // Changes whose skill group has another number on the branch's head than on the experiment's base, and the ones
      // whose gem sits at another position of its group there.
      ...(sent?.moved?.length ? { converted_groups: sent.moved } : {}),
      ...(sent?.moved_gems?.length ? { converted_gems: sent.moved_gems } : {}),
      warnings,
      note: `The build's current branch did not change. switch_build_branch('${target.name}') makes this the working version; merge_build_branch brings it into another branch.`,
      source: exp.source,
      as_of: iso(),
    };
  }

  // ---- branches: graph, diff, merge ---------------------------------------------------------------------------------------
  /**
   * The branches and revisions of a build. Each revision's recorded changes are written one line each (describeOp), with
   * the group, skill and gem names read from the revision they were recorded on (its parent: namedChangeList); a gem
   * whose name could not be read keeps its position in the line and is listed in `gem_names_unread`.
   */
  async function versionGraph(build) {
    const out = engine.listBranches(build);
    const byId = new Map(out.revisions.map((r) => [r.id, r]));
    const revisions = [];
    for (const r of out.revisions) {
      const ops = Array.isArray(r.changes) ? r.changes.slice(0, GRAPH_LINES) : [];
      // Only a list that names a skill group needs the groups of the revision it was recorded on.
      const named = ops.some((op) => GROUP_OPS.has(op.op)) ? namedChangeList(ops, await sourceGroups(out.build.id, byId.get(r.parent))) : { lines: ops.map((op) => describeOp(op)), unread: [] };
      revisions.push({
        id: r.id,
        branch: r.branch || 'main',
        parents: r.parents || (r.parent ? [r.parent] : []),
        label: r.label,
        reason: r.reason,
        created_at: r.created_at,
        changes: Array.isArray(r.changes) ? r.changes.length : 0,
        change_list: named.lines,
        ...(named.unread.length ? { gem_names_unread: named.unread } : {}),
        experiment: r.extra?.experiment || null,
        hypothesis: r.extra?.hypothesis?.title || null,
        // Hypothetical modifier lines saved in the revision: its numbers include effects the player does not have.
        hypothetical: Array.isArray(r.extra?.hypothetical?.lines) ? r.extra.hypothetical.lines : [],
      });
    }
    return {
      build: { id: out.build.id, name: out.build.name },
      current_branch: out.current,
      current_revision: out.build.current_revision,
      branches: out.branches,
      revisions,
      as_of: iso(),
      source: 'copilot build store',
    };
  }

  const canonical = new Map();

  /**
   * What changed between two revisions: tree nodes, items and config read from their files as PoB2 writes them, skill
   * groups as PoB2 calculates them (the same group matched on both sides), plus PoB2's numbers.
   * `build_b` puts another build on side b (D43: the character against the reference); `withFacts` also returns the
   * two files as PoB2 writes them and the two snapshots, for a caller that builds on the difference.
   */
  async function diffRevisions({ build, a, b, build_b, withFacts = false } = {}) {
    const meta = engine.getBuild(build);
    const metaB = build_b ? engine.getBuild(build_b) : meta;
    const cmp = await engine.compare({ a: { build: meta.id, revision: a }, b: { build: metaB.id, revision: b } });
    if (metaB.id === meta.id && cmp.a.revision.id === cmp.b.revision.id) throw new CopilotError(CODES.INVALID_ARGS, 'a and b are the same revision.');
    // Both sides as PoB2 writes them: a raw import against a saved revision would show reordered groups as changes.
    const facts = async (owner, rev) => {
      const key = `${owner.id}:${rev.sha256 || rev.id}`;
      if (!canonical.has(key)) {
        if (canonical.size > 40) canonical.clear();
        canonical.set(key, await engine.canonicalFacts({ build: owner.id, revision: rev.id }));
      }
      return canonical.get(key);
    };
    const fa = await facts(meta, cmp.a.revision);
    const fb = await facts(metaB, cmp.b.revision);
    const activeSpec = (f) => f.treeSpecs.find((s) => s.active) || f.treeSpecs[0] || { nodes: [] };
    const na = new Set(activeSpec(fa).nodes);
    const nb = new Set(activeSpec(fb).nodes);
    const addedIds = [...nb].filter((n) => !na.has(n));
    const removedIds = [...na].filter((n) => !nb.has(n));
    let names = new Map();
    if (addedIds.length + removedIds.length && addedIds.length + removedIds.length <= 120) {
      try {
        const found = (await engine.lua('find_nodes', { queries: [...addedIds, ...removedIds].map(Number) }, { build: metaB.id, revision: cmp.b.revision.id })).result.results || [];
        names = new Map(found.map((r) => [Number(r.query), r.matches?.[0] || null]));
      } catch {
        /* names are a nicety: ids still tell the difference */
      }
    }
    const nodeRow = (id) => {
      const n = names.get(Number(id));
      return { id: Number(id), name: n?.name || null, type: n?.type || null };
    };
    // Skill groups: the same group on both sides (engine/group-match.cjs), never the same position. Each keeps the number
    // PoB2 gives it in its own revision (D35); a group whose number changed is a field (`renumbered`), not a change.
    const activeSkills = (f) => (f.skillSets.find((s) => s.active) || f.skillSets[0] || { groups: [] }).groups;
    const groupsOf = (snap, f) =>
      snap.skill_groups
        ? { groups: snap.skill_groups.groups, main: snap.skill_groups.main, full_dps: snap.full_dps }
        : // The file PoB2 wrote lists the groups in the order it calculates them (SaveDB), without main or Full DPS.
          { groups: activeSkills(f).map((g, i) => ({ ...g, index: i + 1 })), main: null, full_dps: null };
    const groupDiff = groupMatch.diffGroups(groupsOf(cmp.a, fa), groupsOf(cmp.b, fb));
    const warnings = cmp.a.skill_groups && cmp.b.skill_groups ? [] : ['SKILL_GROUPS_FROM_FILE: PoB2 did not list the skill groups of one side; they were read from the build files PoB2 wrote, without the main skill and Full DPS.'];
    const slotsOf = (f) => {
      const set = f.items.sets.find((s) => s.active) || f.items.sets[0] || { slots: {} };
      const out = {};
      for (const [slot, id] of Object.entries(set.slots)) {
        const it = f.items.byId.get(id);
        if (it) out[slot] = it;
      }
      return out;
    };
    const sa = slotsOf(fa);
    const sb = slotsOf(fb);
    const items = [];
    for (const slot of new Set([...Object.keys(sa), ...Object.keys(sb)])) {
      const x = sa[slot];
      const y = sb[slot];
      const same = x && y && x.name === y.name && x.base === y.base && JSON.stringify(x.mods) === JSON.stringify(y.mods);
      if (!same) items.push({ slot, before: x ? { name: x.name, base: x.base, rarity: x.rarity } : null, after: y ? { name: y.name, base: y.base, rarity: y.rarity } : null });
    }
    const config = [];
    for (const key of new Set([...Object.keys(fa.config), ...Object.keys(fb.config)])) {
      if (fa.config[key] !== fb.config[key]) config.push({ key, before: fa.config[key] ?? null, after: fb.config[key] ?? null });
    }
    const primary = m.primaryMetric(cmp.a.info, cmp.a.raw);
    return {
      build: { id: meta.id, name: meta.name },
      ...(metaB.id !== meta.id ? { build_b: { id: metaB.id, name: metaB.name } } : {}),
      ...(withFacts ? { facts: { a: fa, b: fb }, snapshots: { a: cmp.a, b: cmp.b } } : {}),
      a: { revision: cmp.a.revision.id, branch: cmp.a.revision.branch || 'main', label: cmp.a.revision.label, summary: headline(cmp.a.info, cmp.a.raw), hypothetical: cmp.a.hypothetical || [] },
      b: { revision: cmp.b.revision.id, branch: cmp.b.revision.branch || 'main', label: cmp.b.revision.label, summary: headline(cmp.b.info, cmp.b.raw), hypothetical: cmp.b.hypothetical || [] },
      primary: change(primary.field, cmp.a.raw, cmp.b.raw, 1),
      defense: defenseChange(cmp.a.raw, cmp.b.raw),
      deltas: m.deltas(cmp.a.raw, cmp.b.raw, { primaryField: primary.field }),
      passives: { added: addedIds.map(nodeRow), removed: removedIds.map(nodeRow) },
      gems: groupDiff.gems,
      renumbered: groupDiff.renumbered,
      items,
      config,
      level: m.num(cmp.a.raw, 'CharacterLevel') !== m.num(cmp.b.raw, 'CharacterLevel') ? { before: m.num(cmp.a.raw, 'CharacterLevel'), after: m.num(cmp.b.raw, 'CharacterLevel') } : null,
      evidence: 'simulated',
      warnings,
      assumptions: cmp.a.assumptions,
      source: cmp.a.source,
      as_of: cmp.b.as_of,
    };
  }

  /** The revisions of `branch` since it left its base, oldest first. */
  function branchOwnRevisions(graph, branchName) {
    const branch = graph.branches.find((b) => b.name === branchName);
    const byId = new Map(graph.revisions.map((r) => [r.id, r]));
    const out = [];
    let cur = byId.get(branch.head);
    while (cur && cur.id !== branch.base && (cur.branch || 'main') === branchName) {
      out.unshift(cur);
      cur = byId.get(cur.parent);
    }
    return out;
  }

  /**
   * Brings a branch into another. A merge never adds up deltas: 'reapply' applies the branch's recorded changes again
   * on the target's head (optionally only some revisions) and PoB2 recalculates the combined build; 'adopt' takes the
   * branch's build as it is. Either way the result is a new revision on the target with both parents. A reapply is
   * saved all or none: a change the target does not take refuses the merge, each failed change with its revision. A
   * change that names a skill group goes to the same group on the target, whatever number it has there
   * (resolveRecordedOps); one whose group the target does not have, or cannot tell apart, refuses the merge too. The
   * same holds one level down for the gem a set_gem or remove_gem was recorded on: the same gem of that group, wherever
   * it sits on the target, or the merge is refused.
   */
  async function mergeBranch({ build, from, into, mode = 'reapply', revisions, label } = {}) {
    const meta = engine.getBuild(build);
    const graph = engine.listBranches(meta.id);
    const find = (name) => graph.branches.find((b) => b.name === String(name || '').trim().toLowerCase());
    const src = find(from);
    const dst = find(into || graph.current);
    if (!src) throw new CopilotError(CODES.NOT_FOUND, `Branch '${from}' not found.`, { branches: graph.branches.map((b) => b.name) });
    if (!dst) throw new CopilotError(CODES.NOT_FOUND, `Branch '${into}' not found.`, { branches: graph.branches.map((b) => b.name) });
    if (src.name === dst.name) throw new CopilotError(CODES.INVALID_ARGS, 'from and into are the same branch.');
    if (src.head === dst.head) throw new CopilotError(CODES.CONFLICT, `'${src.name}' and '${dst.name}' already point at the same revision.`);
    const before = await engine.snapshot(meta.id, { revision: dst.head });
    const text = label || `merge ${src.name} into ${dst.name}`;
    let revision;
    let after;
    let applied = null;
    let sent = null;
    const warnings = [];
    if (mode === 'adopt') {
      const xml = engine.exportBuild(meta.id, { revision: src.head }).xml;
      const srcRev = graph.revisions.find((r) => r.id === src.head);
      const out = await engine.addLabRevision({ build: meta.id, branch: dst.name, xml, parents: [dst.head, src.head], label: text, reason: 'merge', extra: fullDps.withMarks({ merge: { from: src.name, mode } }, fullDps.marksOf(srcRev)) });
      revision = out.revision;
      after = out.snapshot;
      warnings.push(`ADOPTED: '${dst.name}' now holds the build of '${src.name}' as it is; changes made only on '${dst.name}' since the branches split are not in this revision (they stay in the history).`);
    } else {
      const own = branchOwnRevisions({ branches: graph.branches, revisions: graph.revisions }, src.name);
      const picked = Array.isArray(revisions) && revisions.length ? own.filter((r) => revisions.includes(r.id)) : own;
      if (Array.isArray(revisions) && revisions.length && picked.length !== revisions.length) {
        throw new CopilotError(CODES.INVALID_ARGS, `Some revisions are not part of branch '${src.name}'.`, { branch_revisions: own.map((r) => r.id) });
      }
      const without = picked.filter((r) => !Array.isArray(r.changes) || !r.changes.length);
      if (!picked.length || without.length) {
        throw new CopilotError(CODES.CONFLICT, `Branch '${src.name}' has revisions without recorded changes (${without.map((r) => r.id).join(', ') || 'none at all'}), so they cannot be applied again. Use mode 'adopt' to take the branch as it is.`, {
          revisions: own.map((r) => ({ id: r.id, reason: r.reason, changes: (r.changes || []).length })),
        });
      }
      const total = picked.reduce((n, r) => n + r.changes.length, 0);
      // Each change names the skill groups of the revision it was recorded on; on the target it goes to the same group,
      // or the merge is refused before anything is written (resolveRecordedOps).
      sent = await resolveRecordedOps({ build: meta.id, steps: picked.map((r) => ({ revision: r.id, parent: r.parent, ops: r.changes })), target: dst.head });
      const { ops, positions, revisions: origin } = sent;
      if (sent.unresolved.length) {
        const dry = ops.length ? await engine.applyChanges({ build: meta.id, revision: dst.head, ops }) : null;
        throw notSavedError(CODES.CONFLICT, changeOutcomes({ ops, positions, rows: dry?.result.ops, unresolved: sent.unresolved, revisions: origin }), total, { from: src.name, into: dst.name });
      }
      let out;
      try {
        out = await engine.applyChanges({ build: meta.id, branch: dst.name, ops, save: true, label: text, mergeParents: [src.head], extra: { merge: { from: src.name, mode: 'reapply', revisions: picked.map((r) => r.id) } } });
      } catch (err) {
        if (err?.details?.reason === 'changes-not-applied') throw notSavedError(CODES.CONFLICT, changeOutcomes({ ops, positions, rows: err.details.ops, revisions: origin }), total, { from: src.name, into: dst.name });
        throw err;
      }
      revision = out.saved.revision;
      after = out.saved.snapshot;
      applied = ops.map((op, i) => ({ index: positions[i], revision: origin[i], text: describeOp(op, (out.result.ops || [])[i]), status: (out.result.ops || [])[i]?.status || 'unknown', reason: (out.result.ops || [])[i]?.reason || null }));
      warnings.push(...opWarnings(out.result.ops, ops, positions));
    }
    const primary = m.primaryMetric(before.info, before.raw);
    warnings.push(...newProblems(before.raw, after.raw));
    return {
      build: { id: meta.id, name: meta.name },
      merged: { from: src.name, into: dst.name, mode },
      revision: { id: revision.id, branch: dst.name, parents: revision.parents || [revision.parent], label: revision.label },
      applied,
      // Changes whose skill group has another number on the target than on the revision they were recorded on, and the
      // ones whose gem sits at another position of its group there.
      ...(sent?.moved?.length ? { converted_groups: sent.moved } : {}),
      ...(sent?.moved_gems?.length ? { converted_gems: sent.moved_gems } : {}),
      before: headline(before.info, before.raw),
      after: headline(after.info, after.raw),
      primary: change(primary.field, before.raw, after.raw, 1),
      defense: defenseChange(before.raw, after.raw),
      deltas: m.deltas(before.raw, after.raw, { primaryField: primary.field }),
      evidence: 'simulated',
      warnings,
      assumptions: after.assumptions,
      source: after.source,
      as_of: after.as_of,
    };
  }

  async function shutdown() {
    for (const state of running.values()) state.cancel = true;
    await Promise.allSettled([...running.values()].map((s) => s.done));
  }

  return {
    CHANGE_TYPES,
    MAX_CANDIDATES,
    applyChanges,
    toOps,
    resolveRecordedOps,
    describeOp,
    headline,
    measure,
    modifierRows,
    modifierWarnings,
    opWarnings,
    startExperiment,
    waitExperiment,
    getExperiment: readExperiment,
    listExperiments,
    removeExperimentsOf,
    cancelExperiment,
    promoteCandidate,
    versionGraph,
    diffRevisions,
    mergeBranch,
    onEvent(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    isRunning: (id) => running.has(id),
    shutdown,
  };
}

module.exports = { createLab, CHANGE_TYPES, MAX_CANDIDATES };
