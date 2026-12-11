'use strict';
const { THRESHOLD_KEYS } = require('./filter-intents.cjs');
const { overridesFor } = require('./filter-overrides.cjs');

const numbers = (values) => values.map(Number).filter((n) => Number.isFinite(n));

function styleOf(block) {
  const style = {};
  for (const a of block.actions) {
    const v = a.values;
    if (a.key === 'SetTextColor') style.text = numbers(v);
    else if (a.key === 'SetBorderColor') style.border = numbers(v);
    else if (a.key === 'SetBackgroundColor') style.background = numbers(v);
    else if (a.key === 'SetFontSize') style.fontSize = Number(v[0]);
    else if (a.key === 'PlayAlertSound' || a.key === 'PlayAlertSoundPositional')
      style.sound = { id: Number(v[0]), volume: v[1] === undefined ? null : Number(v[1]) };
    else if (a.key === 'CustomAlertSound' || a.key === 'CustomAlertSoundOptional')
      style.customSound = {
        file: String(v[0] || ''),
        volume: v[1] === undefined ? null : Number(v[1]),
        ...(a.key === 'CustomAlertSoundOptional' ? { optional: true } : {}),
      };
    else if (a.key === 'PlayEffect' && v[0] !== 'None') style.effect = { color: v[0], temp: v[1] === 'Temp' };
    else if (a.key === 'MinimapIcon' && v[0] !== '-1') style.minimap = { size: Number(v[0]), color: v[1], shape: v[2] };
  }
  return style;
}

function tierOf(block, order, overrides) {
  return {
    ...(overrides.length ? { overrides } : {}),
    order,
    type: block.tag.type,
    tier: block.tag.tier,
    visibility: block.visibility,
    enabled: block.enabled,
    editable: !block.fragile,
    bases: [...new Set(block.conditions.filter((c) => c.key === 'BaseType').flatMap((c) => c.values))],
    exactBases: block.conditions.some((c) => c.key === 'BaseType' && c.op === '=='),
    classes: block.conditions.filter((c) => c.key === 'Class').flatMap((c) => c.values),
    thresholds: block.conditions
      .filter((c) => THRESHOLD_KEYS.has(c.key) && c.values.length === 1 && /^\d+$/.test(c.values[0]))
      .map((c) => ({ key: c.key, op: c.op || '=', value: Number(c.values[0]) })),
    style: styleOf(block),
    hasContinue: block.hasContinue,
  };
}

function buildView(filter) {
  const byId = new Map();
  let untagged = 0;
  const overrides = overridesFor(filter.blocks);
  filter.blocks.forEach((block, order) => {
    if (!block.tag) {
      untagged++;
      return;
    }
    const id = block.tag.type.split('->')[0];
    if (!byId.has(id)) byId.set(id, { id, tiers: [] });
    byId.get(id).tiers.push(tierOf(block, order, overrides[order]));
  });
  return { categories: [...byId.values()], untagged };
}

Object.assign(exports, { buildView });
