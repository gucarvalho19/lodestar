'use strict';
// PoB2 build XML → followed build. Stages are the build's skill sets, trees and item sets matched by title.
const pobData = require('../pob/pob-build-data.cjs');
const model = require('./follow-model.cjs');
const { MAX_STAGES } = require('./follow-payloads.cjs');

// The PoB XML a build came from (not saved in the build file): with it the build is also the Upgrader's.
const pobXmls = new WeakMap();
function withPobXml(build, xml) {
  if (build && xml) pobXmls.set(build, xml);
  return build;
}
const pobXmlOf = (build) => (build && pobXmls.get(build)) || '';

function key(title) {
  return model.fold(model.cleanTitle(title)).replace(/[^a-z0-9]+/g, ' ').trim();
}

function groupsOf(skillSet) {
  return (skillSet?.groups || [])
    .filter((g) => !g.source)
    .map((g) => ({
      label: g.label,
      enabled: g.enabled,
      gems: g.gems.filter((x) => x.name).map((x) => ({ name: x.name, support: x.support, level: x.level, gameId: x.gemId || '' })),
    }))
    .filter((g) => g.gems.length);
}

function treeOf(spec) {
  if (!spec) return null;
  return { version: spec.treeVersion, classId: spec.classId, ascendClassId: spec.ascendClassId, nodes: spec.nodes, ...model.treeSets(spec) };
}

function itemsOf(set, byId) {
  if (!set) return [];
  const out = [];
  for (const [slotName, itemId] of Object.entries(set.slots)) {
    const slot = model.slotOf(slotName);
    const item = byId.get(itemId);
    if (slot && item) out.push({ slot, ...item });
  }
  return out;
}

// One list drives the stages (the longest); the others join by title, then by position when the counts match.
// A list with a single entry is shared by every stage.
function pairStages(skillSets, specs, itemSets) {
  const lists = [
    { kind: 'skills', rows: skillSets },
    { kind: 'tree', rows: specs },
    { kind: 'items', rows: itemSets },
  ];
  const lead = lists.reduce((a, b) => (b.rows.length > a.rows.length ? b : a));
  const pick = (rows, row, index) => {
    if (!rows.length) return null;
    if (rows.length === 1) return rows[0];
    const byTitle = rows.find((r) => key(r.title) && key(r.title) === key(row.title));
    if (byTitle) return byTitle;
    return rows.length === lead.rows.length ? rows[index] : null;
  };
  return lead.rows.map((row, index) => ({
    title: row.title,
    skills: lead.kind === 'skills' ? row : pick(skillSets, row, index),
    spec: lead.kind === 'tree' ? row : pick(specs, row, index),
    itemSet: lead.kind === 'items' ? row : pick(itemSets, row, index),
  }));
}

function buildFromPobXml(xml, opts = {}) {
  if (!pobData.isPobXml(xml)) throw new Error('Not a Path of Building build');
  const data = pobData.parseBuildData(xml);
  const items = pobData.parseItems(xml);
  const pairs = pairStages(data.skillSets, data.treeSpecs, items.sets).slice(0, MAX_STAGES);
  const stages = pairs.map((p, i) =>
    model.makeStage({
      id: String(i + 1),
      title: p.title,
      groups: groupsOf(p.skills),
      tree: treeOf(p.spec),
      items: itemsOf(p.itemSet, items.byId),
    }),
  );
  const build = model.makeBuild({
    id: opts.id,
    name: opts.name || data.meta.ascendClassName || data.meta.className,
    className: data.meta.className,
    ascendancy: data.meta.ascendClassName,
    sourceKind: opts.sourceKind || 'pob',
    sourceUrl: opts.sourceUrl,
    importedAt: opts.importedAt,
    notes: pobData.parseNotes(xml),
    stages,
  });
  return withPobXml(build, xml);
}

Object.assign(exports, { buildFromPobXml, pairStages, withPobXml, pobXmlOf });
