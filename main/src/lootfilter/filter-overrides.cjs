'use strict';
// The game uses the first rule that fits; only area and stack rules are reported, other conditions pick special items.
const SITUATIONS = new Set(['AreaLevel', 'StackSize']);
const ALLOWED = new Set(['BaseType', 'Class', ...SITUATIONS]);

// Lists that exclude (`!=`) name items the rule does not take.
const valuesOf = (block, key) => block.conditions.filter((c) => c.key === key && c.op !== '!=').flatMap((c) => c.values);

const numberConditions = (block, key) =>
  block.conditions.filter((c) => c.key === key && /^\d+$/.test(c.values[0] || '')).map((c) => ({ key, op: c.op || '=', value: Number(c.values[0]) }));

function rangeOf(conditions) {
  let min = 0;
  let max = Infinity;
  for (const { op, value } of conditions) {
    if (op === '>=') min = Math.max(min, value);
    else if (op === '>') min = Math.max(min, value + 1);
    else if (op === '<=') max = Math.min(max, value);
    else if (op === '<') max = Math.min(max, value - 1);
    else if (op === '=' || op === '==') [min, max] = [Math.max(min, value), Math.min(max, value)];
  }
  return [min, max];
}

function canMeet(a, b) {
  return [...SITUATIONS].every((key) => {
    const [min, max] = rangeOf([...numberConditions(a, key), ...numberConditions(b, key)]);
    return min <= max;
  });
}

function sameClass(a, b) {
  const x = valuesOf(a, 'Class');
  const y = valuesOf(b, 'Class');
  return !x.length || !y.length || x.some((v) => y.some((w) => v.includes(w) || w.includes(v)));
}

// A rule with only these conditions takes every drop of its items in its situations.
const isPlain = (block) => block.enabled && !block.hasContinue && block.conditions.every((c) => ALLOWED.has(c.key));

const isSituational = (block) => !!block.tag && block.conditions.some((c) => SITUATIONS.has(c.key));

// Prepared once per rule: every tier is compared with every earlier rule, on each change the player makes.
function ruleOf(block, position) {
  const lists = block.conditions.filter((c) => c.key === 'BaseType' && c.op !== '!=');
  const exact = new Set(lists.filter((c) => c.op === '==').flatMap((c) => c.values));
  const partial = lists.filter((c) => c.op !== '==').flatMap((c) => c.values);
  return {
    block,
    position,
    takes: (base) => exact.has(base) || partial.some((v) => base.includes(v)),
    when: [...SITUATIONS].flatMap((key) => numberConditions(block, key)),
  };
}

// True when an even earlier rule takes this item in every situation where `rule` could have taken it from the tier.
function neverReached(plain, rule, tier, base) {
  const classes = [...valuesOf(rule.block, 'Class'), ...valuesOf(tier, 'Class')];
  return plain.slice(0, rule.position).some((first) => {
    if (!first.takes(base)) return false;
    const own = valuesOf(first.block, 'Class');
    if (own.length && !own.some((v) => classes.some((w) => v.includes(w) || w.includes(v)))) return false;
    return [...SITUATIONS].every((key) => {
      const [low, high] = rangeOf(numberConditions(first.block, key));
      const [min, max] = rangeOf([...numberConditions(rule.block, key), ...numberConditions(tier, key)]);
      return low <= min && high >= max;
    });
  });
}

// For each block (by its position), the earlier rules that get some of its items first.
function overridesFor(blocks) {
  const plain = [];
  const earlier = [];
  return blocks.map((block) => {
    const bases = [...new Set(valuesOf(block, 'BaseType'))];
    const found = [];
    for (const rule of bases.length ? earlier : []) {
      const { type, tier } = rule.block.tag;
      // Same `$type`: a ladder the player sees side by side (gold piles), not a surprise.
      if (type === block.tag?.type) continue;
      const matching = bases.filter(rule.takes);
      if (!matching.length || !sameClass(rule.block, block) || !canMeet(rule.block, block)) continue;
      const taken = matching.filter((base) => !neverReached(plain, rule, block, base));
      if (taken.length) found.push({ type, tier, visibility: rule.block.visibility, bases: taken, when: rule.when });
    }
    if (isPlain(block)) {
      const rule = ruleOf(block, plain.length);
      plain.push(rule);
      if (isSituational(block)) earlier.push(rule);
    }
    return found;
  });
}

Object.assign(exports, { overridesFor });
