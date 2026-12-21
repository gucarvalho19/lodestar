'use strict';
/**
 * The same skill group in two revisions (D35, 2026-12-21). One function for the diff of two revisions
 * (lab.diffRevisions) and for changes recorded on one revision and applied again on another (merge reapply, a
 * candidate promoted onto a branch that moved on, experiment candidates measured on another base).
 *
 * A group's number is its position in the list PoB2 calculates (engine/skill-groups.cjs), and that position moves when
 * a group before it leaves or comes in. So two groups are the same group by what they are, never by their number:
 *   1. Identity. A group an item, a passive or a weapon's default attack grants (it has a source) is identified as PoB2
 *      itself identifies it: source, slot and skill (Classes/SkillsTab.lua keys removedSocketGroupList by
 *      "source\0slot\0skillId"; Modules/CalcSetup.lua finds a granted skill's group again by that source). A group the
 *      player socketed is identified by its skill: the first gem that is not a support. Groups with different
 *      identities are never the same group.
 *   2. Gems. When one side has more than one group with the same identity (two groups of one skill), the pairing that
 *      keeps the most gems in common, and leaves the fewest gems on one side only, wins.
 *   3. Order. When that still ties and both sides have as many groups of that identity, they pair in the order of the
 *      list: PoB2 never reorders groups (it appends new ones and removes old ones). Groups tied that way have the same
 *      gems, so the pairing cannot change what the diff shows or which gems a change finds.
 *   4. Otherwise the groups are ambiguous: none of them is paired (the diff shows them removed and added, a change
 *      aimed at one of them is refused). The pairing is never guessed.
 *
 * The same gem inside the same group (matchGems, 2026-12-21). A recorded set_gem or remove_gem names its gem by the
 * position it had in the group, and that position moves when a gem before it leaves the group. So, once the group is
 * found, the gem is found by what it is, with the same four rules one level down:
 *   1. Identity. A gem is identified by its name, the one PoB2 gives it and the build file stores (PoB2 keeps no id for
 *      a gem of a group: Classes/SkillsTab.lua LoadSkill and Save read and write the gems in list order, by name, gem id
 *      and skill id; Modules/CalcSetup.lua socketGroupHasGem tells "the group already has this gem" by those). Gems
 *      with different names are never the same gem.
 *   2. Fields. When a group has the same name more than once, the pairing that keeps the most fields equal (support or
 *      not, level, quality, on or off) wins.
 *   3. Order. When that still ties and both sides have as many gems of that name, they pair in the order of the group:
 *      PoB2 never reorders the gems of a group (it appends, replaces in place and removes; nothing sorts the list).
 *   4. Otherwise the gems are ambiguous: none of them is paired and a change aimed at one of them is refused.
 *
 * Pure Node.js: every number here is a group number, a gem position or a gem field PoB2 returned.
 */

const MAX_BUCKET = 6; // groups of one identity on one side tried pairing by pairing (6! = 720 pairings at most)

const norm = (s) => String(s ?? '').trim().toLowerCase();

/** The skill of a group: its first gem that is not a support (the label when it has none). */
function skillOf(g) {
  const active = (g?.gems || []).find((x) => !x.support && norm(x.name));
  return active ? String(active.name) : String(g?.label || '');
}

/** Identity of a group (rule 1): granted groups by source, slot and skill; the player's by skill. */
function groupKey(g) {
  const skill = norm(skillOf(g));
  return g?.source ? `granted\u0000${norm(g.source)}\u0000${norm(g.slot)}\u0000${skill}` : `player\u0000${skill}`;
}

function gemNames(g) {
  return (g?.gems || []).map((x) => norm(x.name)).filter(Boolean);
}

/** Gems in common (as a multiset) and on one side only. */
function overlap(a, b) {
  const left = new Map();
  for (const n of gemNames(a)) left.set(n, (left.get(n) || 0) + 1);
  let common = 0;
  let onlyB = 0;
  for (const n of gemNames(b)) {
    const k = left.get(n) || 0;
    if (k > 0) {
      left.set(n, k - 1);
      common += 1;
    } else onlyB += 1;
  }
  let onlyA = 0;
  for (const k of left.values()) onlyA += k;
  return { common, onlyA, onlyB };
}

/** How alike two groups of the same identity are (rule 2): integer, higher is closer. */
function likeness(a, b) {
  const o = overlap(a, b);
  let score = 20 * o.common - 10 * (o.onlyA + o.onlyB);
  if (norm(a.label) && norm(a.label) === norm(b.label)) score += 2;
  if ((a.enabled !== false) === (b.enabled !== false)) score += 1;
  if (o.onlyA === 0 && o.onlyB === 0 && sameGemFields(a, b)) score += 1;
  return score;
}

/** Each gem name of a paired with the same name in b, in order: [gemA, gemB]. */
function gemPairs(a, b) {
  const pool = new Map();
  for (const x of b?.gems || []) {
    const n = norm(x.name);
    if (!pool.has(n)) pool.set(n, []);
    pool.get(n).push(x);
  }
  const out = [];
  for (const x of a?.gems || []) {
    const y = pool.get(norm(x.name))?.shift();
    if (y) out.push([x, y]);
  }
  return out;
}

const levelOf = (x) => (Number.isFinite(x?.level) ? x.level : null);
const qualityOf = (x) => (Number.isFinite(x?.quality) ? x.quality : 0);
const enabledOf = (x) => x?.enabled !== false;

function sameGemFields(a, b) {
  return gemPairs(a, b).every(([x, y]) => levelOf(x) === levelOf(y) && qualityOf(x) === qualityOf(y) && enabledOf(x) === enabledOf(y));
}

/** Every injective pairing of the smaller list into the larger, as [[i, j]...] (i into a, j into b). */
function pairings(na, nb) {
  const out = [];
  const small = Math.min(na, nb);
  const big = Math.max(na, nb);
  const used = new Array(big).fill(false);
  const cur = [];
  const walk = (i) => {
    if (i === small) {
      out.push(cur.map((j, k) => (na <= nb ? [k, j] : [j, k])));
      return;
    }
    for (let j = 0; j < big; j++) {
      if (used[j]) continue;
      used[j] = true;
      cur.push(j);
      walk(i + 1);
      cur.pop();
      used[j] = false;
    }
  };
  walk(0);
  return out;
}

const inOrder = (p) => p.every(([i, j], k) => k === 0 || (i > p[k - 1][0] && j > p[k - 1][1]));

/**
 * Rules 2-4 inside one identity: { pairs: [[i, j]], ambiguousA: [i], ambiguousB: [j] } over the bucket's own lists.
 * `score` says how alike two entries of the bucket are (groups: likeness; gems: gemLikeness).
 */
function pairBucket(A, B, score = likeness) {
  if (!A.length || !B.length) return { pairs: [], ambiguousA: [], ambiguousB: [] };
  if (A.length === 1 && B.length === 1) return { pairs: [[0, 0]], ambiguousA: [], ambiguousB: [] };
  if (A.length > MAX_BUCKET || B.length > MAX_BUCKET) return { pairs: [], ambiguousA: A.map((_, i) => i), ambiguousB: B.map((_, j) => j) };
  let best = -Infinity;
  let tied = [];
  for (const p of pairings(A.length, B.length)) {
    const total = p.reduce((s, [i, j]) => s + score(A[i], B[j]), 0);
    if (total > best) {
      best = total;
      tied = [p];
    } else if (total === best) tied.push(p);
  }
  if (tied.length === 1) return { pairs: tied[0], ambiguousA: [], ambiguousB: [] };
  if (A.length === B.length) {
    const ordered = tied.find(inOrder);
    if (ordered) return { pairs: ordered, ambiguousA: [], ambiguousB: [] };
  }
  // The pairs every best pairing agrees on stand; every other group of the bucket is ambiguous.
  const sig = (p) => new Set(p.map(([i, j]) => `${i}:${j}`));
  const sets = tied.map(sig);
  const pairs = tied[0].filter(([i, j]) => sets.every((s) => s.has(`${i}:${j}`)));
  const pa = new Set(pairs.map(([i]) => i));
  const pb = new Set(pairs.map(([, j]) => j));
  return { pairs, ambiguousA: A.map((_, i) => i).filter((i) => !pa.has(i)), ambiguousB: B.map((_, j) => j).filter((j) => !pb.has(j)) };
}

/**
 * The same groups in two lists. `a` and `b` are lists of groups as engine/skill-groups.cjs `picture` gives them
 * ({ index, label, enabled, source, slot, gems: [{ name, support, level, quality, enabled }] }).
 * Returns, by group number (`index`):
 *   pairs: [{ a, b }]       the same group on both sides (it may have another number on each)
 *   removed: [a]            only in a
 *   added: [b]              only in b
 *   ambiguous: [{ skill, granted_by, a: [..], b: [..] }]  groups of one identity that could not be told apart
 */
function matchGroups(a, b) {
  const buckets = new Map();
  const bucket = (k) => {
    if (!buckets.has(k)) buckets.set(k, { A: [], B: [] });
    return buckets.get(k);
  };
  for (const g of a || []) bucket(groupKey(g)).A.push(g);
  for (const g of b || []) bucket(groupKey(g)).B.push(g);
  const pairs = [];
  const removed = [];
  const added = [];
  const ambiguous = [];
  for (const { A, B } of buckets.values()) {
    const r = pairBucket(A, B);
    for (const [i, j] of r.pairs) pairs.push({ a: A[i].index, b: B[j].index });
    const pa = new Set(r.pairs.map(([i]) => i));
    const pb = new Set(r.pairs.map(([, j]) => j));
    const amA = new Set(r.ambiguousA);
    const amB = new Set(r.ambiguousB);
    A.forEach((g, i) => !pa.has(i) && !amA.has(i) && removed.push(g.index));
    B.forEach((g, j) => !pb.has(j) && !amB.has(j) && added.push(g.index));
    if (amA.size || amB.size) {
      const any = A[r.ambiguousA[0]] || B[r.ambiguousB[0]];
      ambiguous.push({ skill: skillOf(any) || null, granted_by: any.source || null, a: r.ambiguousA.map((i) => A[i].index), b: r.ambiguousB.map((j) => B[j].index) });
    }
  }
  const byNum = (x, y) => x - y;
  pairs.sort((x, y) => x.a - y.a);
  return { pairs, removed: removed.sort(byNum), added: added.sort(byNum), ambiguous };
}

/** How alike two gems of the same name are (rule 2 for gems): the fields that are equal. */
function gemLikeness(x, y) {
  return (!!x?.support === !!y?.support ? 1 : 0) + (levelOf(x) === levelOf(y) ? 1 : 0) + (qualityOf(x) === qualityOf(y) ? 1 : 0) + (enabledOf(x) === enabledOf(y) ? 1 : 0);
}

/**
 * The same gems in the gem lists of one group on two sides. `a` and `b` are the gems in the group's order
 * ({ name, support, level, quality, enabled }). An entry that is the same object in both lists is the same gem (a gem
 * a change put in both: lab.resolveRecordedOps); the others are matched by the rules above.
 * Returns, by position in each list (0-based):
 *   pairs: [[i, j]]                       the same gem on both sides (it may sit at another position on each)
 *   removed: [i]                          only in a
 *   added: [j]                            only in b
 *   ambiguous: [{ name, a: [i], b: [j] }] gems of one name that could not be told apart
 */
function matchGems(a, b) {
  const la = a || [];
  const lb = b || [];
  const pairs = [];
  const takenA = new Set();
  const takenB = new Set();
  la.forEach((x, i) => {
    const j = x && typeof x === 'object' ? lb.indexOf(x) : -1;
    if (j >= 0 && !takenB.has(j)) {
      pairs.push([i, j]);
      takenA.add(i);
      takenB.add(j);
    }
  });
  const buckets = new Map();
  const bucket = (k) => {
    if (!buckets.has(k)) buckets.set(k, { A: [], B: [] });
    return buckets.get(k);
  };
  la.forEach((x, i) => !takenA.has(i) && bucket(norm(x?.name)).A.push(i));
  lb.forEach((x, j) => !takenB.has(j) && bucket(norm(x?.name)).B.push(j));
  const removed = [];
  const added = [];
  const ambiguous = [];
  for (const { A, B } of buckets.values()) {
    const r = pairBucket(A.map((i) => la[i]), B.map((j) => lb[j]), gemLikeness);
    for (const [i, j] of r.pairs) pairs.push([A[i], B[j]]);
    const pa = new Set(r.pairs.map(([i]) => i));
    const pb = new Set(r.pairs.map(([, j]) => j));
    const amA = new Set(r.ambiguousA);
    const amB = new Set(r.ambiguousB);
    A.forEach((i, k) => !pa.has(k) && !amA.has(k) && removed.push(i));
    B.forEach((j, k) => !pb.has(k) && !amB.has(k) && added.push(j));
    if (amA.size || amB.size) ambiguous.push({ name: String((la[A[r.ambiguousA[0]]] || lb[B[r.ambiguousB[0]]])?.name ?? ''), a: r.ambiguousA.map((k) => A[k]), b: r.ambiguousB.map((k) => B[k]) });
  }
  const byNum = (x, y) => x - y;
  pairs.sort((x, y) => x[0] - y[0]);
  return { pairs, removed: removed.sort(byNum), added: added.sort(byNum), ambiguous };
}

const changeOf = (before, after) => (before === after ? null : { before, after });

/**
 * What changed between two revisions in their skill groups (D21: fields; the screen writes the text). `a` and `b` are
 * { groups, main, full_dps } of each revision: the skill group picture (PoB2's numbering) and the Full DPS picture.
 * Returns { gems, renumbered, ambiguous }:
 *   gems: one row per group that is removed, added or changed; `group` is the number the row is shown with (b's, or a's
 *         for a removed group), `group_a` / `group_b` its number in each revision. A changed row has the gems added and
 *         removed, `gems_changed` (level, quality, on/off of a gem on both sides) and, when they changed, `enabled`,
 *         `main` and `full_dps` as { before, after }. `ambiguous: true` marks a group shown removed or added because
 *         it could not be told apart from another of the same skill.
 *   renumbered: the same group under another number ({ group_a, group_b, skill }), changed or not: a field, never a
 *         change of content.
 */
function diffGroups(a, b) {
  const ga = a?.groups || [];
  const gb = b?.groups || [];
  const byA = new Map(ga.map((g) => [g.index, g]));
  const byB = new Map(gb.map((g) => [g.index, g]));
  const fdA = new Map((a?.full_dps?.groups || []).map((r) => [r.group, !!r.included]));
  const fdB = new Map((b?.full_dps?.groups || []).map((r) => [r.group, !!r.included]));
  const m = matchGroups(ga, gb);
  const names = (g) => (g?.gems || []).map((x) => String(x.name));
  const base = (g, side) => ({ label: g.label || skillOf(g) || '', skill: skillOf(g) || null, granted_by: g.source || null, ...side });
  const rows = [];
  const renumbered = [];
  for (const p of m.pairs) {
    const x = byA.get(p.a);
    const y = byB.get(p.b);
    if (p.a !== p.b) renumbered.push({ group_a: p.a, group_b: p.b, skill: skillOf(y) || null });
    const o = overlap(x, y);
    const pool = names(x).map(norm);
    const added = [];
    for (const n of names(y)) {
      const k = pool.indexOf(norm(n));
      if (k >= 0) pool.splice(k, 1);
      else added.push(n);
    }
    const keep = names(y).map(norm);
    const removed = [];
    for (const n of names(x)) {
      const k = keep.indexOf(norm(n));
      if (k >= 0) keep.splice(k, 1);
      else removed.push(n);
    }
    const gemsChanged = [];
    for (const [g1, g2] of gemPairs(x, y)) {
      const level = changeOf(levelOf(g1), levelOf(g2));
      const quality = changeOf(qualityOf(g1), qualityOf(g2));
      const enabled = changeOf(enabledOf(g1), enabledOf(g2));
      if (level || quality || enabled) gemsChanged.push({ name: String(g2.name), ...(level ? { level } : {}), ...(quality ? { quality } : {}), ...(enabled ? { enabled } : {}) });
    }
    const enabled = changeOf(x.enabled !== false, y.enabled !== false);
    const main = changeOf(a?.main === p.a, b?.main === p.b);
    const fd = fdA.has(p.a) && fdB.has(p.b) ? changeOf(fdA.get(p.a), fdB.get(p.b)) : null;
    if (!(o.onlyA || o.onlyB || gemsChanged.length || enabled || main || fd)) continue;
    rows.push({
      change: 'changed',
      group: p.b,
      group_a: p.a,
      group_b: p.b,
      ...base(y),
      added,
      removed,
      gems_changed: gemsChanged,
      ...(enabled ? { enabled } : {}),
      ...(main ? { main } : {}),
      ...(fd ? { full_dps: fd } : {}),
    });
  }
  const amA = new Set(m.ambiguous.flatMap((x) => x.a));
  const amB = new Set(m.ambiguous.flatMap((x) => x.b));
  for (const i of [...m.removed, ...amA]) {
    const g = byA.get(i);
    rows.push({ change: 'removed', group: i, group_a: i, group_b: null, ...base(g), added: [], removed: names(g), gems_changed: [], ...(a?.main === i ? { main: { before: true, after: false } } : {}), ...(amA.has(i) ? { ambiguous: true } : {}) });
  }
  for (const j of [...m.added, ...amB]) {
    const g = byB.get(j);
    rows.push({ change: 'added', group: j, group_a: null, group_b: j, ...base(g), added: names(g), removed: [], gems_changed: [], ...(b?.main === j ? { main: { before: false, after: true } } : {}), ...(amB.has(j) ? { ambiguous: true } : {}) });
  }
  // Removed groups by their place in a, the others by their place in b; a removed group goes before the group that
  // took its place.
  const place = (r) => (r.change === 'removed' ? r.group_a - 0.5 : r.group_b);
  rows.sort((x, y) => place(x) - place(y));
  return { gems: rows, renumbered, ambiguous: m.ambiguous };
}

module.exports = { skillOf, groupKey, likeness, matchGroups, gemLikeness, matchGems, diffGroups };
