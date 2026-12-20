// The build fixtures (scripts/fixtures/copilot/builds) were saved by PoB2 before 0.27.0, when the campaign quest
// rewards were options of the Configuration tab. A PoB2 that has them as passive tree nodes does not count them for
// these files (docs/decisoes.md D36), so the suites that compare numbers across PoB2 versions load the fixture with the
// app's own correction applied (main/src/copilot/engine/quest-rewards.cjs): the same character in every version.
// The raw file is still what the quest reward cases of test-copilot-engine.mjs import.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const quest = require('../main/src/copilot/engine/quest-rewards.cjs');
const { validatePobPath } = require('../main/src/pob/pob-discovery.cjs');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const BUILDS = path.join(ROOT, 'scripts', 'fixtures', 'copilot', 'builds');

/** The quest reward model of a PoB2 folder: { catalog, newModel } (newModel: rewards are tree nodes). */
export function questModel(pobPath) {
  const v = validatePobPath(pobPath);
  const catalog = quest.questCatalog(v.programPath || pobPath);
  return { catalog, newModel: !!catalog && !catalog.has_config && catalog.quest_trees.length > 0 };
}

export function rawFixtureBuild(name) {
  return fs.readFileSync(path.join(BUILDS, `${name}.xml`), 'utf8');
}

/** The fixture as the suites import it: untouched for a PoB2 of the old model, corrected for one of the new model. */
export function fixtureBuild(name, pobPath) {
  const xml = rawFixtureBuild(name);
  const { catalog, newModel } = questModel(pobPath);
  return newModel ? quest.correct(xml, catalog).xml : xml;
}
