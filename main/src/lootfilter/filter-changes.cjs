'use strict';
// The player's list of changes: how a new one joins it.
const { serializeFilter } = require('./filter-parser.cjs');
const { applyIntents } = require('./filter-intents.cjs');

// Same tier and setting replaces the older change, so toggling does not pile up.
function intentKey(i) {
  const at = `${i.target.type}|${i.target.tier}`;
  switch (i.type) {
    case 'move-base':
      return `move|${i.target.type}|${i.base}`;
    case 'add-base':
    case 'remove-base':
      return `${i.type}|${at}|${i.base}`;
    case 'set-threshold':
      return `threshold|${at}|${i.condition}`;
    case 'set-action':
      return `action|${at}|${i.action}`;
    case 'set-sound':
      return `sound|${at}`;
    default:
      return `${i.type}|${at}`;
  }
}

// A change that leaves the online filter as it is just undoes the older one.
function mergeIntents(base, current, incoming, original = serializeFilter(base)) {
  return incoming.reduce((list, intent) => {
    const key = intentKey(intent);
    const kept = list.filter((i) => intentKey(i) !== key);
    const { filter, unresolved } = applyIntents(base, [intent]);
    const noChange = unresolved.length === 0 && serializeFilter(filter) === original;
    return noChange ? kept : [...kept, intent];
  }, current);
}

const LOOK_TYPES = new Set(['set-action', 'set-sound']);

const withoutLook = (list, target) =>
  list.filter((i) => !(LOOK_TYPES.has(i.type) && i.target.type === target.type && i.target.tier === target.tier));

Object.assign(exports, { mergeIntents, withoutLook });
