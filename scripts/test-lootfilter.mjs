// Checks the loot filter editor core (main/src/lootfilter/): reading and writing a filter without changing a byte,
// the player's changes (intents) and replaying them on a newer version of the online filter.
// Usage: npm run test:lootfilter
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseFilter, serializeFilter, stripOnlineHeader, findTier } = require('../main/src/lootfilter/filter-parser.cjs');
const { applyIntents, validateIntent } = require('../main/src/lootfilter/filter-intents.cjs');
const { buildView } = require('../main/src/lootfilter/filter-view.cjs');
const { readHeader, listOnlineFilters } = require('../main/src/lootfilter/filter-paths.cjs');

let errors = 0;
let checked = 0;
const test = (name, fn) => {
  checked++;
  try {
    fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
};

const root = path.resolve(import.meta.dirname, '..');
const SAMPLE = fs.readFileSync(path.join(root, 'scripts/fixtures/lootfilter-sample.filter'), 'utf8');
const sample = () => parseFilter(SAMPLE);
const blockText = (filter, type, tier) => {
  const i = findTier(filter, type, tier);
  assert.ok(i >= 0, `tier ${type}/${tier} not found`);
  return filter.chunks[i].lines.map((l) => l.text).join('\n');
};
/** Lines that differ between two texts (same line count expected). */
const changedLines = (a, b) => {
  const x = a.split('\n');
  const y = b.split('\n');
  return x.filter((line, i) => line !== y[i]);
};
const intent = (raw) => {
  const v = validateIntent(raw);
  assert.ok(v, `intent rejected: ${JSON.stringify(raw)}`);
  return v;
};

/* ---------- reading and writing ---------- */

test('sample is written back byte for byte', () => {
  assert.equal(serializeFilter(sample()), SAMPLE);
});

test('CRLF and mixed line endings are kept', () => {
  const crlf = SAMPLE.replace(/\n/g, '\r\n');
  assert.equal(serializeFilter(parseFilter(crlf)), crlf);
  const mixed = SAMPLE.split('\n').map((l, i) => l + (i % 3 ? '\r\n' : '\n')).join('');
  assert.equal(serializeFilter(parseFilter(mixed)), mixed);
  const noFinalBreak = SAMPLE.trimEnd();
  assert.equal(serializeFilter(parseFilter(noFinalBreak)), noFinalBreak);
});

test('real filters on this computer are written back byte for byte (skipped when absent)', () => {
  // Reference clone: only *.filter files; the game's OnlineFilters folder: every file (they have no extension).
  const dirs = [
    [path.resolve(root, '../_referencia/neversink-poe2'), (name) => name.endsWith('.filter')],
    [path.join(os.homedir(), 'Documents/My Games/Path of Exile 2/OnlineFilters'), () => true],
  ];
  for (const [dir, wanted] of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (!fs.statSync(file).isFile() || !wanted(name)) continue;
      const text = fs.readFileSync(file, 'utf8');
      const parsed = parseFilter(text);
      assert.equal(serializeFilter(parsed), text, `changed: ${name}`);
      assert.ok(parsed.blocks.length > 100, `few blocks in ${name}`);
    }
  }
});

test('blocks, tags, disabled blocks and visibility are read', () => {
  const f = sample();
  const tagged = f.blocks.filter((b) => b.tag);
  assert.equal(tagged.length, 9);
  assert.equal(f.blocks.length, 10);
  const large = f.chunks[findTier(f, 'decorators->rare', 'large')];
  assert.equal(large.enabled, false);
  assert.equal(large.visibility, 'Show');
  assert.equal(f.chunks[findTier(f, 'currency', 'trash')].visibility, 'Hide');
  const t1 = f.chunks[findTier(f, 'currency', 't1')];
  const bt = t1.conditions.find((c) => c.key === 'BaseType');
  assert.deepEqual(bt, { key: 'BaseType', op: '==', values: ['Divine Orb', 'Mirror of Kalandra'], line: bt.line });
  assert.ok(t1.actions.some((a) => a.key === 'MinimapIcon' && a.values.join(' ') === '0 Red Star'));
});

// The game refuses /itemfilter for a local file that still carries the online header (#Online Item Filter, #hash...),
// although its options menu loads it (confirmed in the game on 05/12/2026). The local copy goes without it.
test('the local copy loses the online filter header and nothing else', () => {
  const out = serializeFilter(stripOnlineHeader(sample()));
  assert.equal(out, SAMPLE.split('\n').slice(4).join('\n'));
  assert.ok(out.startsWith('#=====') && !/^#(name|realm|version):/m.test(out));
});

test('online header removal keeps a byte order mark and leaves other filters alone', () => {
  const bom = '﻿#Online Item Filter\n#name:Old\n#hash:abc\n# my filter\nShow\n\tSetFontSize 30\n';
  assert.equal(serializeFilter(stripOnlineHeader(parseFilter(bom))), '﻿# my filter\nShow\n\tSetFontSize 30\n');
  const plain = '# my filter\nShow\n\tSetFontSize 30\n';
  assert.equal(serializeFilter(stripOnlineHeader(parseFilter(plain))), plain);
  const onlyHeader = '#name:Old\nShow\n\tSetFontSize 30\n';
  assert.equal(serializeFilter(stripOnlineHeader(parseFilter(onlyHeader))), 'Show\n\tSetFontSize 30\n');
});

/* ---------- intents ---------- */

test('hiding a tier changes only its first line', () => {
  const { filter, unresolved } = applyIntents(sample(), [intent({ type: 'set-visibility', target: { type: 'currency', tier: 't3' }, visibility: 'Hide' })]);
  assert.equal(unresolved.length, 0);
  const out = serializeFilter(filter);
  assert.deepEqual(changedLines(out, SAMPLE), ['Hide # $type->currency $tier->t3 !currency_t3']);
});

test('the original filter is never changed', () => {
  const f = sample();
  applyIntents(f, [intent({ type: 'set-visibility', target: { type: 'currency', tier: 't1' }, visibility: 'Hide' })]);
  assert.equal(serializeFilter(f), SAMPLE);
});

test('moving a base between tiers', () => {
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 't2', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.match(blockText(filter, 'currency', 't2'), /\tBaseType == "Exalted Orb"$/m);
  assert.match(blockText(filter, 'currency', 't1'), /\tBaseType == "Divine Orb" "Mirror of Kalandra" "Chaos Orb"$/m);
});

test('moving a base that the new version already put in another tier', () => {
  // The online filter moved Chaos Orb from t2 to t3; the player wanted it in t1.
  const moved = SAMPLE.replace('"Exalted Orb" "Chaos Orb"', '"Exalted Orb"').replace('"Regal Orb"', '"Regal Orb" "Chaos Orb"');
  const { filter, unresolved } = applyIntents(parseFilter(moved), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 't2', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.doesNotMatch(blockText(filter, 'currency', 't3'), /Chaos Orb/);
  assert.match(blockText(filter, 'currency', 't1'), /"Chaos Orb"/);
});

test('moving a base never duplicates it', () => {
  const { filter } = applyIntents(sample(), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 't2', base: 'Divine Orb' }),
  ]);
  assert.equal((blockText(filter, 'currency', 't1').match(/Divine Orb/g) || []).length, 1);
});

test('removing the last base switches the block off instead of leaving it empty', () => {
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'remove-base', target: { type: 'currency', tier: 'trash' }, base: 'Scroll of Wisdom' }),
  ]);
  assert.equal(unresolved.length, 0);
  const block = filter.chunks[findTier(filter, 'currency', 'trash')];
  assert.equal(block.enabled, false);
  assert.ok(block.lines.every((l) => l.text.startsWith('#')));
  // The base leaves the line too; an empty BaseType line that is active would catch every item.
  assert.doesNotMatch(blockText(filter, 'currency', 'trash'), /Scroll of Wisdom/);
  assert.doesNotMatch(serializeFilter(filter), /^[ \t]*BaseType ==\s*$/m);
  // A block with an empty base list is never switched back on.
  const on = applyIntents(filter, [intent({ type: 'set-enabled', target: { type: 'currency', tier: 'trash' }, enabled: true })]);
  assert.equal(on.unresolved[0].reason, 'unsafe-block');
});

test('a base moved back to a tier that was emptied switches it on again', () => {
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't3' }, from: 'trash', base: 'Scroll of Wisdom' }),
    intent({ type: 'move-base', target: { type: 'currency', tier: 'trash' }, from: 't3', base: 'Scroll of Wisdom' }),
  ]);
  assert.equal(unresolved.length, 0);
  const trash = filter.chunks[findTier(filter, 'currency', 'trash')];
  assert.equal(trash.enabled, true);
  assert.match(blockText(filter, 'currency', 'trash'), /^\tBaseType == "Scroll of Wisdom"$/m);
  assert.doesNotMatch(blockText(filter, 'currency', 't3'), /Scroll of Wisdom/);
});

test('switched-off tiers do not count as where a base is', () => {
  // t2 switched off still lists Chaos Orb: the move takes it from t3 (the active one).
  const text = SAMPLE.replace('"Regal Orb"', '"Regal Orb" "Chaos Orb"');
  const { filter, unresolved } = applyIntents(parseFilter(text), [
    intent({ type: 'set-enabled', target: { type: 'currency', tier: 't2' }, enabled: false }),
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 'missing', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.doesNotMatch(blockText(filter, 'currency', 't3'), /Chaos Orb/);
});

test('an item listed in two tiers after an update leaves the first one (the one the game uses)', () => {
  // Like NeverSink's "exhide": a hiding tier at the end repeats items of the tiers above. The online filter moved
  // Chaos Orb from t2 to t3, so the player's "from t2" no longer holds it: t3 (first in the file) is where it is.
  const text = SAMPLE.replace('"Exalted Orb" "Chaos Orb"', '"Exalted Orb"')
    .replace('"Regal Orb"', '"Regal Orb" "Chaos Orb"')
    .replace('BaseType == "Scroll of Wisdom"', 'BaseType == "Scroll of Wisdom" "Chaos Orb"');
  const { filter, unresolved } = applyIntents(parseFilter(text), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 't2', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.match(blockText(filter, 'currency', 't1'), /"Chaos Orb"/);
  assert.doesNotMatch(blockText(filter, 'currency', 't3'), /Chaos Orb/);
  // The later hiding tier keeps it (t1 comes first in the file, so it wins in the game).
  assert.match(blockText(filter, 'currency', 'trash'), /"Chaos Orb"/);
});

test('moving an item back to its own tier changes nothing, even with a copy in a hiding tier', () => {
  // Chaos Orb is in t2 and repeated in the hiding tier at the end. Moved to t1 and back: the change replaces the first.
  const base = parseFilter(SAMPLE.replace('BaseType == "Scroll of Wisdom"', 'BaseType == "Scroll of Wisdom" "Chaos Orb"'));
  const { filter, unresolved } = applyIntents(base, [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't2' }, from: 't1', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.equal(serializeFilter(filter), serializeFilter(base));
});

test('an item in two tiers with different conditions is not guessed', () => {
  // Same base in a low area tier and in another tier: removing it from the first one would change other drops.
  const text = [
    'Show # $type->cur $tier->low',
    '\tAreaLevel <= 30',
    '\tBaseType == "Orb A" "Orb B"',
    '',
    'Show # $type->cur $tier->high',
    '\tBaseType == "Orb A" "Orb C"',
    '',
    'Show # $type->cur $tier->top',
    '\tBaseType == "Orb D"',
    '',
  ].join('\n');
  const r = applyIntents(parseFilter(text), [intent({ type: 'move-base', target: { type: 'cur', tier: 'top' }, from: 'gone', base: 'Orb A' })]);
  assert.equal(r.unresolved.length, 1);
  assert.equal(r.unresolved[0].reason, 'ambiguous');
});

test('blocks broken by a comment or blank line in the middle are never edited', () => {
  const broken = [
    'Show # $type->a $tier->t1',
    '\tClass "X"',
    '#\tBaseType "Y"',
    '\tSetFontSize 40',
    '',
    'Show # $type->a $tier->t2',
    '\tBaseType == "Z"',
    '',
    '\tSetFontSize 30',
    '',
    'Show # $type->a $tier->t3',
    '\tBaseType == "W"',
    '',
  ].join('\n');
  const f = parseFilter(broken);
  assert.equal(serializeFilter(f), broken);
  for (const tier of ['t1', 't2']) {
    const r = applyIntents(f, [intent({ type: 'set-enabled', target: { type: 'a', tier }, enabled: false })]);
    assert.equal(r.unresolved[0].reason, 'unsafe-block', tier);
  }
  const fine = applyIntents(f, [intent({ type: 'set-visibility', target: { type: 'a', tier: 't3' }, visibility: 'Hide' })]);
  assert.equal(fine.unresolved.length, 0);
});

test('a tag used by two blocks is never edited (only one of them would change)', () => {
  const twice = 'Show # $type->a $tier->t1\n\tBaseType == "X"\n\nShow # $type->a $tier->t1\n\tBaseType == "Y"\n';
  const r = applyIntents(parseFilter(twice), [intent({ type: 'set-visibility', target: { type: 'a', tier: 't1' }, visibility: 'Hide' })]);
  assert.equal(r.unresolved[0].reason, 'unsafe-block');
});

test('base lists that exclude (!=) are not edited', () => {
  const text = 'Show # $type->a $tier->t1\n\tBaseType != "X"\n\tSetFontSize 30\n';
  const r = applyIntents(parseFilter(text), [intent({ type: 'add-base', target: { type: 'a', tier: 't1' }, base: 'Y' })]);
  assert.equal(r.unresolved[0].reason, 'no-base-list');
});

test('adding a base only where the block already lists bases', () => {
  const ok = applyIntents(sample(), [intent({ type: 'add-base', target: { type: 'currency', tier: 't3' }, base: 'Vaal Orb' })]);
  assert.equal(ok.unresolved.length, 0);
  assert.match(blockText(ok.filter, 'currency', 't3'), /"Regal Orb" "Vaal Orb"$/m);
  const bad = applyIntents(sample(), [intent({ type: 'add-base', target: { type: 'decorators->rare', tier: 'border' }, base: 'Vaal Orb' })]);
  assert.equal(bad.unresolved.length, 1);
  assert.equal(bad.unresolved[0].reason, 'no-base-list');
});

test('changing a threshold that exists, refusing one that does not', () => {
  const ok = applyIntents(sample(), [
    intent({ type: 'set-threshold', target: { type: 'gold', tier: 'stack2' }, condition: 'StackSize', operator: '>=', value: 1000 }),
  ]);
  assert.deepEqual(changedLines(serializeFilter(ok.filter), SAMPLE), ['\tStackSize >= 1000']);
  const bad = applyIntents(sample(), [
    intent({ type: 'set-threshold', target: { type: 'gold', tier: 'any' }, condition: 'StackSize', operator: '>=', value: 1000 }),
  ]);
  assert.equal(bad.unresolved[0].reason, 'no-condition');
});

test('style actions: replace, add before Continue, remove', () => {
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'set-action', target: { type: 'currency', tier: 't3' }, action: 'SetFontSize', values: ['44'] }),
    intent({ type: 'set-action', target: { type: 'currency', tier: 't3' }, action: 'PlayEffect', values: ['Blue'] }),
    intent({ type: 'set-action', target: { type: 'decorators->rare', tier: 'border' }, action: 'SetBackgroundColor', values: ['10', '10', '10', '255'] }),
    intent({ type: 'set-action', target: { type: 'currency', tier: 't2' }, action: 'PlayAlertSound', values: [] }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.match(blockText(filter, 'currency', 't3'), /\tSetFontSize 44\n\tSetTextColor 190 178 135\n\tPlayEffect Blue$/);
  assert.match(blockText(filter, 'decorators->rare', 'border'), /\tSetBackgroundColor 10 10 10 255\n\tContinue$/);
  assert.doesNotMatch(blockText(filter, 'currency', 't2'), /PlayAlertSound/);
});

test('switching a disabled block on and off', () => {
  const on = applyIntents(sample(), [intent({ type: 'set-enabled', target: { type: 'decorators->rare', tier: 'large' }, enabled: true })]);
  const block = on.filter.chunks[findTier(on.filter, 'decorators->rare', 'large')];
  assert.equal(block.enabled, true);
  assert.equal(block.lines[0].text, 'Show  # $type->decorators->rare $tier->large !gear_unstyled');
  assert.equal(block.lines[1].text, '\tWidth >= 2');
  const off = applyIntents(on.filter, [intent({ type: 'set-enabled', target: { type: 'decorators->rare', tier: 'large' }, enabled: false })]);
  assert.equal(serializeFilter(off.filter), SAMPLE);
});

test('replaying on a newer version lists what no longer fits and applies the rest', () => {
  const withoutT2 = SAMPLE.replace(/Show # %D6 \$type->currency \$tier->t2[\s\S]*?\n\n/, '');
  const intents = [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't2' }, from: 't3', base: 'Regal Orb' }),
    intent({ type: 'set-visibility', target: { type: 'gold', tier: 'any' }, visibility: 'Hide' }),
  ];
  const { filter, unresolved } = applyIntents(parseFilter(withoutT2), intents);
  assert.equal(unresolved.length, 1);
  assert.equal(unresolved[0].index, 0);
  assert.equal(unresolved[0].reason, 'tier-missing');
  assert.equal(filter.chunks[findTier(filter, 'gold', 'any')].visibility, 'Hide');
  // A move that cannot land keeps the base where it was (never lost).
  assert.match(blockText(filter, 'currency', 't3'), /Regal Orb/);
});

test('invalid intents are refused', () => {
  const target = { type: 'currency', tier: 't1' };
  assert.equal(validateIntent(null), null);
  assert.equal(validateIntent({ type: 'delete-everything', target }), null);
  assert.equal(validateIntent({ type: 'set-visibility', target: { type: ['currency'], tier: 't1' }, visibility: 'Hide' }), null);
  assert.equal(validateIntent({ type: 'move-base', target, from: ['t2'], base: 'X' }), null);
  assert.equal(validateIntent({ type: 'add-base', target, base: 'Bad "quote"' }), null);
  assert.equal(validateIntent({ type: 'add-base', target, base: 'Two\nlines' }), null);
  assert.equal(validateIntent({ type: 'add-base', target, base: '' }), null);
  // Inherited object keys are not actions (they would let any value into the filter file).
  assert.equal(validateIntent({ type: 'set-action', target, action: 'constructor', values: ['x\nShow'] }), null);
  assert.equal(validateIntent({ type: 'set-action', target, action: '__proto__', values: ['1'] }), null);
  assert.equal(validateIntent({ type: 'set-visibility', target, visibility: 'Maybe' }), null);
  assert.equal(validateIntent({ type: 'set-threshold', target, condition: 'StackSize', operator: '>=', value: 'lots' }), null);
  assert.equal(validateIntent({ type: 'set-threshold', target, condition: 'Rarity', operator: '>=', value: 1 }), null);
  assert.equal(validateIntent({ type: 'set-action', target, action: 'RunProgram', values: ['x'] }), null);
  assert.equal(validateIntent({ type: 'set-action', target, action: 'SetTextColor', values: ['1;2'] }), null);
  assert.equal(validateIntent({ type: 'set-visibility', target: { type: 'a b', tier: 't1' }, visibility: 'Hide' }), null);
  // Extra fields are dropped.
  const clean = validateIntent({ type: 'set-visibility', target, visibility: 'Hide', evil: 1 });
  assert.equal(clean.evil, undefined);
});

/* ---------- view for the tab ---------- */

test('view groups tiers by category with their look', () => {
  const view = buildView(sample());
  assert.deepEqual(view.categories.map((c) => c.id), ['gold', 'decorators', 'currency', 'uniques']);
  const currency = view.categories.find((c) => c.id === 'currency');
  assert.deepEqual(currency.tiers.map((t) => t.tier), ['t1', 't2', 't3', 'trash']);
  const t1 = currency.tiers[0];
  assert.deepEqual(t1.bases, ['Divine Orb', 'Mirror of Kalandra']);
  assert.equal(t1.style.fontSize, 45);
  assert.deepEqual(t1.style.text, [255, 0, 0, 255]);
  assert.deepEqual(t1.style.minimap, { size: 0, color: 'Red', shape: 'Star' });
  assert.equal(currency.tiers[3].visibility, 'Hide');
  const decorators = view.categories.find((c) => c.id === 'decorators');
  assert.deepEqual(decorators.tiers.map((t) => [t.type, t.enabled]), [['decorators->rare', true], ['decorators->rare', false]]);
});

/* ---------- game folder ---------- */

test('online filter header', () => {
  assert.deepEqual(readHeader(SAMPLE), { name: 'Sample Filter', realm: 'poe2', version: '0.1' });
  assert.deepEqual(readHeader('Show\n\tSetFontSize 30\n'), { name: '', realm: '', version: '' });
});

test('only PoE2 online filters are listed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-lootfilter-'));
  try {
    const online = path.join(dir, 'OnlineFilters');
    fs.mkdirSync(online);
    fs.writeFileSync(path.join(online, 'abc123'), SAMPLE);
    fs.writeFileSync(path.join(online, 'poe1file'), SAMPLE.replace('#realm:poe2', '#realm:pc').replace('Sample Filter', 'Old'));
    fs.mkdirSync(path.join(online, 'folder'));
    const list = listOnlineFilters(dir);
    assert.deepEqual(list.map((f) => [f.file, f.name, f.version]), [['abc123', 'Sample Filter', '0.1']]);
    assert.equal(typeof list[0].hash, 'string');
    assert.ok(list[0].mtimeMs > 0);
    assert.deepEqual(listOnlineFilters(path.join(dir, 'missing')), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a tier with an indented header can be switched off and on again', () => {
  const text = '  Show # $type->currency $tier->t1\n\tBaseType == "Divine Orb"\n\tSetFontSize 45\n\n';
  const target = { type: 'currency', tier: 't1' };
  const off = applyIntents(parseFilter(text), [{ type: 'set-enabled', target, enabled: false }]);
  assert.deepEqual(off.unresolved, []);
  assert.equal(serializeFilter(off.filter), '  #Show # $type->currency $tier->t1\n#\tBaseType == "Divine Orb"\n#\tSetFontSize 45\n\n');
  // Read again from disk, it is still one switched-off tier, and switching it on gives back the original text.
  const reread = parseFilter(serializeFilter(off.filter));
  assert.equal(reread.chunks[findTier(reread, 'currency', 't1')].enabled, false);
  const on = applyIntents(off.filter, [{ type: 'set-enabled', target, enabled: true }]);
  assert.equal(serializeFilter(on.filter), text);
  // Taking out the last base switches it off the same way (no error).
  const emptied = applyIntents(parseFilter(text), [{ type: 'remove-base', target, base: 'Divine Orb' }]);
  assert.deepEqual(emptied.unresolved, []);
  assert.match(serializeFilter(emptied.filter), /^ {2}#Show/);
});

test('the changes follow the filter when its name or file changes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-lootfilter-'));
  try {
    const store = require('../main/src/lootfilter/filter-store.cjs');
    store.initStore(dir, () => {});
    const intent = { type: 'set-visibility', target: { type: 'currency', tier: 't1' }, visibility: 'Hide' };
    store.setActive({ file: 'abc123', name: 'Old' });
    store.setIntents('Old', [intent]);
    store.markApplied('Old', 'h1', 'c1');
    store.followActive('abc123', 'New');
    assert.deepEqual(store.getData().active, { file: 'abc123', name: 'New' });
    assert.deepEqual(store.intentsFor('New'), [intent]);
    assert.deepEqual(store.intentsFor('Old'), []);
    assert.equal(store.getData().applied.New.hash, 'h1');
    store.followActive('xyz789', 'New');
    assert.deepEqual(store.getData().active, { file: 'xyz789', name: 'New' });
    assert.deepEqual(store.intentsFor('New'), [intent]);
    // Saved on disk too.
    store.initStore(dir, () => {});
    assert.deepEqual(store.intentsFor('New'), [intent]);
    // Changes left under the new name by a filter followed before are not inherited.
    store.setActive({ file: 'f2', name: 'Plain' });
    store.followActive('f2', 'New');
    assert.deepEqual(store.intentsFor('New'), []);
    assert.equal(store.getData().applied.New, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('two backups in the same second do not overwrite each other', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-lootfilter-'));
  try {
    const store = require('../main/src/lootfilter/filter-store.cjs');
    store.initStore(dir, () => {});
    const local = path.join(dir, 'Lodestar.filter');
    fs.writeFileSync(local, 'one');
    store.backupLocal(local);
    // Same second, a couple of milliseconds later (two Applies are never closer than that).
    for (const until = Date.now() + 2; Date.now() < until; );
    fs.writeFileSync(local, 'two');
    store.backupLocal(local);
    const kept = fs.readdirSync(path.join(dir, 'lootfilter-backups')).map((f) => fs.readFileSync(path.join(dir, 'lootfilter-backups', f), 'utf8'));
    assert.deepEqual(kept.sort(), ['one', 'two']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('repeated Applies with the same text keep the older backups', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-lootfilter-'));
  try {
    const store = require('../main/src/lootfilter/filter-store.cjs');
    store.initStore(dir, () => {});
    const local = path.join(dir, 'Lodestar.filter');
    fs.writeFileSync(local, 'player own filter');
    store.backupLocal(local);
    fs.writeFileSync(local, 'app output');
    for (let i = 0; i < 8; i++) {
      for (const until = Date.now() + 2; Date.now() < until; );
      store.backupLocal(local);
    }
    const backups = path.join(dir, 'lootfilter-backups');
    const kept = fs.readdirSync(backups).map((f) => fs.readFileSync(path.join(backups, f), 'utf8'));
    assert.deepEqual(kept.sort(), ['app output', 'player own filter']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `Filtro de itens: ${checked} testes ok.`);
process.exit(errors ? 1 : 0);
