// The copilot over the Upgrader's builds (docs/decisoes.md D13): the build source adapter (upgrader-source.cjs), the
// engine with a source (engine/build-source.cjs), the one-time migration of the copilot's old own builds and what
// happens to a build deleted in the Upgrader; and the app's site importer (site-importer.cjs) for the links only the
// app reads. Plain Node: a fake PoB worker, a fake app config, the real follow store
// and the real Upgrader import code (pob-import.cjs). No Electron, no PoB2, no network.
//   node --no-warnings scripts/test-copilot-upgrader.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { CODES } = require('../main/src/copilot/errors.cjs');
const { createCopilot } = require('../main/src/copilot/index.cjs');
const { createCopilotHost } = require('../main/src/copilot/app-host.cjs');
const { createUpgraderBuildSource } = require('../main/src/copilot/upgrader-source.cjs');
const { copilotIdOf, MIGRATION_FILE } = require('../main/src/copilot/engine/build-source.cjs');
const xmlUtil = require('../main/src/copilot/engine/xml.cjs');
const { importPobCode } = require('../main/src/pob/pob-import.cjs');
const followStore = require('../main/src/follow/follow-store.cjs');
const followPob = require('../main/src/follow/follow-pob.cjs');
const followImport = require('../main/src/follow/follow-import.cjs');
const { FollowError } = require('../main/src/follow/follow-errors.cjs');
const { createSiteImporter } = require('../main/src/copilot/site-importer.cjs');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok  ${name}`);
  } catch (err) {
    failed++;
    console.error(`FALHOU: ${name}\n  ${err?.stack || err}`);
  }
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-upgrader-'));
const fixture = (name) => fs.readFileSync(path.join(ROOT, 'scripts', 'fixtures', 'copilot', name), 'utf8');
const TITAN = fixture('builds/warrior-titan.xml');
const DEADEYE = fixture('builds/ranger-deadeye.xml');
const RING = fixture('items/anel-vida-resist.txt');

const FAKE_POB = path.join(TMP, 'pob');
for (const rel of ['Launch.lua', 'Modules/Main.lua', 'Modules/Build.lua', 'Data/ModItem.lua', 'lua51.dll', 'lua/xml.lua']) {
  fs.mkdirSync(path.dirname(path.join(FAKE_POB, rel)), { recursive: true });
  fs.writeFileSync(path.join(FAKE_POB, rel), '');
}

// Canned PoB answers; records the build file of every session. `reject` makes PoB2 refuse to load a build.
function fakeWorker({ reject = false } = {}) {
  const sessions = [];
  const raw = { CharacterLevel: 90, CombinedDPS: 1000, TotalDPS: 900, Life: 2000, LifeUnreserved: 2000, TotalEHP: 20000 };
  const info = { class: 'Warrior', ascendancy: 'Titan', level: 90, main_socket_group: 1, main_skill_identity: { display_label: 'Tempest Flurry' }, primary_metric: 'CombinedDPS' };
  const equipment = [
    { slot: 'Ring 1', equipped: true, base_name: 'Ruby Ring', name: 'Old Loop, Ruby Ring' },
    { slot: 'Ring 2', equipped: false },
  ];
  return {
    sessions,
    getStatus: () => ({ state: 'fake', running: true }),
    async shutdown() {},
    async request(method, params) {
      const file = params.session?.build_path || '';
      if (method === 'copilot_session') {
        if (reject) return { ok: false, code: 'BUILD_PARSE_FAILED', error: 'cannot load' };
        sessions.push(file);
        const eq = /pending-/.test(file) ? equipment.map((e) => (e.slot === 'Ring 2' ? { slot: 'Ring 2', equipped: true, base_name: 'Sapphire Ring', name: 'Storm Coil' } : e)) : equipment;
        return { ok: true, data: { build: info, metrics: { ...raw }, equipment: eq, slots: eq.map((e) => e.slot), presets: {}, host_ms: 1 } };
      }
      if (method === 'copilot_bridge' && params.method === 'parse_item') return { ok: true, data: { result: { compatible_slots: ['Ring 1', 'Ring 2'], item: { base_name: 'Sapphire Ring' } } } };
      if (method === 'copilot_lua' && params.method === 'normalize_item') return { ok: true, data: { result: { raw: 'Rarity: RARE\nStorm Coil\nSapphire Ring\n+89 to maximum Life', name: 'Storm Coil', base_name: 'Sapphire Ring', rarity: 'RARE' } } };
      return { ok: true, data: { result: {} } };
    },
  };
}

// The parts of the app the adapter talks to: settings, the Upgrader builds folder, its import and the followed build.
function fakeApp() {
  const dir = fs.mkdtempSync(path.join(TMP, 'app-'));
  const buildsDir = path.join(dir, 'pob-builds');
  const app = { dir, buildsDir, config: {}, ready: true, configWrites: 0, imports: 0 };
  followStore.initFollowStore(path.join(dir, 'follow'));
  const profiles = () => app.config.pob?.profiles || [];
  app.profiles = profiles;
  app.source = createUpgraderBuildSource({
    getConfig: () => app.config,
    setConfig: (next) => {
      app.config = next;
      app.configWrites++;
    },
    isReady: () => app.ready,
    buildsDir,
    // PobWorker.importCode without the process around it: the same importPobCode and the same file name.
    importCode: async (input, profileId) => {
      app.imports++;
      try {
        return { ok: true, data: await importPobCode(input, path.join(buildsDir, `${profileId}.xml`)) };
      } catch (err) {
        return { ok: false, error: String(err.message), code: 'IMPORT_FAILED' };
      }
    },
    activeProfileId: () => followStore.loadBuild(String(app.config.follow?.activeId || ''))?.pob?.profileId || '',
    // follow-ipc.cjs followProfile without Electron: a followed build for the profile, and it becomes the active one.
    followProfile: (profileId) => {
      const profile = profiles().find((p) => p.id === profileId);
      const xml = fs.readFileSync(profile.xmlPath, 'utf8');
      const build = followPob.fromProfile(profile, xml, { id: followStore.newId(), importedAt: Date.now(), mtimeMs: fs.statSync(profile.xmlPath).mtimeMs });
      assert.ok(followStore.saveBuild(build), 'followed build saved');
      app.config = { ...app.config, follow: { ...(app.config.follow || {}), activeId: build.id } };
    },
  });
  // What the player does in Upgrader › Minhas builds.
  app.addOwnFile = (id, name, xml) => {
    const file = path.join(dir, 'meus-arquivos', `${id}.xml`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, xml);
    const pob = app.config.pob || {};
    app.config = { ...app.config, pob: { ...pob, profiles: [...(pob.profiles || []), { id, name, sourceKind: 'xml', xmlPath: file, context: 'MAP', updatedAt: Date.now() }] } };
    return file;
  };
  app.deleteProfile = (id) => {
    const pob = app.config.pob || {};
    app.config = { ...app.config, pob: { ...pob, profiles: (pob.profiles || []).filter((p) => p.id !== id) } };
  };
  app.stopFollowing = () => {
    app.config = { ...app.config, follow: { ...(app.config.follow || {}), activeId: '' } };
  };
  return app;
}

function newCopilot(app, { worker = fakeWorker(), dataDir = app.dir, source = app.source } = {}) {
  const copilot = createCopilot({ dataDir, pobPath: FAKE_POB, knowledge: false, market: false, engineOptions: { worker, env: {}, discover: false, ...(source ? { buildSource: source } : {}) } });
  const call = async (name, args = {}) => copilot.toolbox.call(name, args);
  return { copilot, engine: copilot.engine, call, worker };
}

const buildsFolder = (dir) => path.join(dir, 'copilot', 'builds');
const tree = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).sort() : []);

// =====================================================================================================================
await test('fonte: list_builds mostra as builds do Upgrader e a ativa é a do Upgrader', async () => {
  const app = fakeApp();
  const { call, engine } = newCopilot(app);
  let r = await call('list_builds');
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.builds, []);
  assert.equal(r.data.active, null);

  app.addOwnFile('pob-1', 'Titan do Upgrader', TITAN);
  app.addOwnFile('pob-2', 'Deadeye do Upgrader', DEADEYE);
  r = await call('list_builds');
  assert.deepEqual(r.data.builds.map((b) => b.id).sort(), ['pob-1', 'pob-2'], 'imported in the Upgrader: listed with no extra step');
  const titan = r.data.builds.find((b) => b.id === 'pob-1');
  assert.equal(titan.name, 'Titan do Upgrader');
  assert.equal(titan.class, 'Warrior');
  assert.equal(titan.current_revision, 'r1');
  assert.equal(titan.revision_count, 1);
  assert.equal(r.data.active, null, 'nothing followed in the Upgrader: no active build');
  assert.equal((await call('calc_stats')).code, CODES.NO_BUILD_LOADED);

  // Picking a build in the Upgrader makes it the copilot's active build.
  await app.source.setActive('pob-2');
  r = await call('list_builds');
  assert.equal(r.data.active, 'pob-2');
  assert.equal(engine.activeBuild().id, 'pob-2');
  assert.equal((await engine.status()).active.build_id, 'pob-2');
  assert.equal((await engine.status()).build_source, 'upgrader');

  // And load_build changes the Upgrader's active build.
  r = await call('load_build', { build: 'Titan do Upgrader' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(app.source.activeId(), 'pob-1');
  assert.equal(followStore.loadBuild(app.config.follow.activeId).pob.profileId, 'pob-1');
  assert.equal((await call('list_builds')).data.active, 'pob-1');

  // The Upgrader's name is the name; a rename there shows here.
  app.config.pob.profiles[0].name = 'Titan renomeado';
  assert.equal((await call('list_builds')).data.builds.find((b) => b.id === 'pob-1').name, 'Titan renomeado');

  // Not following any build any more: no active build here either.
  app.stopFollowing();
  assert.equal((await call('list_builds')).data.active, null);
  await assert.rejects(() => engine.removeBuild('pob-1'), (e) => e.code === CODES.UNAVAILABLE, 'builds are only deleted in the Upgrader');
  assert.equal(app.profiles().length, 2);
});

await test('fonte: import_build cria a build no Upgrader pelo import do Upgrader', async () => {
  const app = fakeApp();
  const { call, engine } = newCopilot(app);
  const r = await call('import_build', { input: xmlUtil.encodePobCode(TITAN) });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(app.imports, 1, "went through the Upgrader's import");
  assert.equal(app.profiles().length, 1);
  const profile = app.profiles()[0];
  assert.match(profile.id, /^pob-\d+$/);
  assert.equal(profile.name, 'Titan Lv 90 · Tempest Flurry');
  assert.equal(profile.sourceKind, 'code', "never 'xml': the Upgrader deletes the file with the build");
  assert.equal(path.dirname(profile.xmlPath), path.resolve(app.buildsDir));
  assert.equal(app.config.pob.enabled, true, 'first build turns the comparison on, as in the Upgrader');
  assert.equal(fs.readFileSync(profile.xmlPath, 'utf8').trim(), TITAN.trim());
  assert.equal(r.data.imported.id, profile.id);
  assert.equal(r.data.imported.current_revision, 'r1');
  assert.equal(app.source.activeId(), profile.id, 'activate (default) follows it in the Upgrader');
  assert.equal(engine.listBuilds().length, 1);
  assert.deepEqual(fs.readdirSync(buildsFolder(app.dir)), [profile.id], 'one copilot folder, with the id of the Upgrader build');
  assert.ok(!fs.existsSync(path.join(app.dir, 'copilot', 'pending')) || !fs.readdirSync(path.join(app.dir, 'copilot', 'pending')).length, 'pending file removed');

  const second = await call('import_build', { input: DEADEYE, name: 'Minha Deadeye', activate: false });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(app.profiles().length, 2);
  assert.equal(app.profiles()[1].name, 'Minha Deadeye');
  assert.notEqual(app.profiles()[1].id, profile.id);
  assert.equal(app.source.activeId(), profile.id, 'activate:false keeps the active build');

  // A build PoB2 refuses is not added to the Upgrader.
  const bad = newCopilot(fakeApp(), { worker: fakeWorker({ reject: true }) });
  const refused = await bad.call('import_build', { input: TITAN });
  assert.equal(refused.code, CODES.IMPORT_FAILED);
  assert.equal(bad.engine.listBuilds().length, 0);
  assert.equal((await bad.call('import_build', { input: 'isto não é uma build' })).code, CODES.IMPORT_FAILED);
});

await test('fonte: o arquivo da build nunca é alterado; as escritas viram revisões do Copiloto', async () => {
  const app = fakeApp();
  const file = app.addOwnFile('pob-1', 'Titan', TITAN);
  const before = fs.readFileSync(file);
  const mtime = fs.statSync(file).mtimeMs;
  const { call, engine, worker } = newCopilot(app);
  await app.source.setActive('pob-1');

  assert.equal((await call('calc_stats')).ok, true);
  assert.ok(worker.sessions.every((f) => path.resolve(f).startsWith(path.resolve(buildsFolder(app.dir)))), 'PoB2 loads the copilot copies, not the player file');
  const equip = await engine.equipItem({ itemText: RING, slot: 'Ring 2' });
  assert.equal(equip.revision.id, 'r2');
  const saved = await engine.saveRevision(undefined, { label: 'ponto de controle' });
  assert.equal(saved.revision.id, 'r3');
  const restored = await engine.restoreRevision('pob-1', 'r1');
  assert.equal(restored.revision.id, 'r4');
  assert.match(engine.exportBuild('pob-1', { revision: 'r2' }).xml, /Storm Coil\nSapphire Ring/);

  assert.ok(fs.readFileSync(file).equals(before), 'player file untouched');
  assert.equal(fs.statSync(file).mtimeMs, mtime);
  assert.equal(engine.listBuilds()[0].current_revision, 'r4', 'the copilot edits did not look like an Upgrader change');
});

await test('fonte: XML atualizado no Upgrader vira revisão nova e corrente; as antigas ficam', async () => {
  const app = fakeApp();
  const file = app.addOwnFile('pob-1', 'Titan', TITAN);
  const { call, engine, worker } = newCopilot(app);
  await app.source.setActive('pob-1');
  await engine.equipItem({ itemText: RING, slot: 'Ring 2' }); // r2, a copilot working copy
  assert.equal((await call('calc_stats')).ok, true);

  // The player saves the build again in PoB2 (or imports it again): level 92.
  const edited = TITAN.replace('level="90"', 'level="92"');
  assert.notEqual(edited, TITAN);
  fs.writeFileSync(file, edited);
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));

  const list = (await call('list_builds')).data.builds;
  assert.equal(list[0].current_revision, 'r3');
  assert.equal(list[0].level, 92);
  const revs = engine.listRevisions('pob-1').revisions;
  assert.deepEqual(revs.map((r) => [r.id, r.reason]), [['r3', 'upgrader'], ['r2', 'equip_item'], ['r1', 'import']]);
  const n = worker.sessions.length;
  assert.equal((await call('calc_stats')).ok, true);
  assert.equal(worker.sessions.length, n + 1, 'new content: computed again, not from the cache');
  assert.match(worker.sessions.at(-1), /r3\.xml$/);
  assert.match(engine.exportBuild('pob-1').xml, /level="92"/);
  assert.match(engine.exportBuild('pob-1', { revision: 'r2' }).xml, /Storm Coil/, 'old revisions kept');
  assert.equal((await engine.restoreRevision('pob-1', 'r2')).revision.id, 'r4');

  // Touched but with the same content: no new revision. Half-written file: ignored until it is whole again.
  fs.utimesSync(file, new Date(), new Date(Date.now() + 10000));
  assert.equal(engine.listBuilds()[0].revision_count, 4);
  fs.writeFileSync(file, edited.slice(0, 2000));
  assert.equal(engine.listBuilds()[0].revision_count, 4);
  assert.equal(engine.listBuilds()[0].current_revision, 'r4');
});

await test('build excluída no Upgrader: some das listas, os dados ficam no disco e nada quebra', async () => {
  const app = fakeApp();
  app.addOwnFile('pob-1', 'Titan', TITAN);
  app.addOwnFile('pob-2', 'Deadeye', DEADEYE);
  const { call, engine, copilot } = newCopilot(app);
  await app.source.setActive('pob-1');
  await engine.saveRevision('pob-1', { label: 'antes' });
  const plan = (rel, buildId) => copilot.store.writeJson(`plans/${rel}.json`, { id: rel, title: rel, build: { id: buildId, name: 'x', revision: 'r1' }, objective: 'balanced', revision: 1, checkpoints: [], created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' });
  plan('plan-pob-1-1', 'pob-1');
  plan('plan-pob-2-1', 'pob-2');
  assert.equal((await call('get_progression_plan', { list: true })).data.plans.length, 2);

  // Deleted in Upgrader › Minhas builds (which also stops following it).
  app.deleteProfile('pob-1');
  app.stopFollowing();

  const list = await call('list_builds');
  assert.deepEqual(list.data.builds.map((b) => b.id), ['pob-2']);
  assert.equal(list.data.active, null);
  assert.equal(engine.activeBuild(), null);
  assert.equal(engine.hasBuild('pob-1'), false);
  assert.equal((await engine.status()).build_count, 1);
  for (const [tool, args] of [['load_build', { build: 'pob-1' }], ['calc_stats', { build: 'pob-1' }], ['list_revisions', { build: 'pob-1' }], ['export_build', { build: 'Titan' }]]) {
    const r = await call(tool, args);
    assert.equal(r.ok, false, tool);
    assert.equal(r.code, CODES.NOT_FOUND, tool);
  }
  // With no active build and a single build left, that one is used, as before.
  assert.equal((await call('calc_stats')).data.build.id, 'pob-2');

  const plans = await call('get_progression_plan', { list: true });
  assert.deepEqual(plans.data.plans.map((p) => p.id), ['plan-pob-2-1']);
  assert.equal(plans.data.orphan_plans, 1);
  assert.equal((await call('get_progression_plan', { plan: 'plan-pob-1-1' })).ok, true, 'the orphan plan can still be read by its id');

  // Nothing was deleted behind the player's back.
  assert.ok(fs.existsSync(path.join(buildsFolder(app.dir), 'pob-1', 'meta.json')));
  assert.ok(fs.existsSync(path.join(buildsFolder(app.dir), 'pob-1', 'r2.xml')));
  assert.ok(fs.existsSync(path.join(app.dir, 'copilot', 'plans', 'plan-pob-1-1.json')));

  // A followed build left pointing at a profile that is gone is not an active build.
  app.addOwnFile('pob-3', 'Outra', TITAN);
  await app.source.setActive('pob-3');
  app.deleteProfile('pob-3');
  assert.equal(app.source.activeId(), '');
  assert.equal((await call('list_builds')).data.active, null);
});

await test('migração: builds só do Copiloto vão para o Upgrader uma vez, com as revisões', async () => {
  const app = fakeApp();
  // Before the change: the copilot's own register, as the released app wrote it.
  const old = newCopilot(app, { source: null });
  const titan = (await old.engine.importBuild({ input: TITAN, name: 'Titan antiga' })).build;
  await old.engine.equipItem({ itemText: RING, slot: 'Ring 2', build: titan.id }); // r2
  const deadeye = (await old.engine.importBuild({ input: DEADEYE, name: 'Deadeye antiga', activate: false })).build;
  const twin = (await old.engine.importBuild({ input: DEADEYE, name: 'Deadeye repetida', activate: false })).build;
  old.copilot.store.writeJson('plans/plan-old-1.json', { id: 'plan-old-1', title: 'Plano', build: { id: titan.id, name: 'Titan antiga', revision: 'r1' }, revision: 1, checkpoints: [], updated_at: '2026-01-01T00:00:00.000Z' });
  // The same Deadeye is already in the Upgrader (saved by its own import: no final line break).
  await app.source.importBuild({ xml: DEADEYE, name: 'Deadeye do Upgrader', kind: 'code' });
  const upgraderDeadeye = app.profiles()[0].id;
  const oldTree = tree(path.join(buildsFolder(app.dir), titan.id));
  const oldMeta = fs.readFileSync(path.join(buildsFolder(app.dir), titan.id, 'meta.json'), 'utf8');

  // The app settings are not read yet: nothing is listed and nothing is migrated.
  app.ready = false;
  const { call, engine, copilot } = newCopilot(app);
  assert.deepEqual(engine.listBuilds(), []);
  assert.equal(app.profiles().length, 1);
  assert.equal(copilot.store.readJson(MIGRATION_FILE, null), null);
  app.ready = true;

  const list = (await call('list_builds')).data.builds;
  assert.equal(app.profiles().length, 2, 'Titan taken to the Upgrader; the Deadeye was already there');
  assert.equal(list.length, 2);
  const titanProfile = app.profiles().find((p) => p.name === 'Titan antiga');
  assert.ok(titanProfile, 'profile created with the build name');
  assert.equal(titanProfile.sourceKind, 'code');
  assert.equal(path.dirname(titanProfile.xmlPath), path.resolve(app.buildsDir));
  assert.equal(fs.readFileSync(titanProfile.xmlPath, 'utf8'), fs.readFileSync(path.join(buildsFolder(app.dir), titan.id, 'r1.xml'), 'utf8'), 'the imported build (r1) is the Upgrader file');

  const migrated = list.find((b) => b.id === titanProfile.id);
  assert.equal(migrated.revision_count, 2, 'revisions kept');
  assert.equal(migrated.current_revision, 'r2');
  assert.match(engine.exportBuild(titanProfile.id, { revision: 'r2' }).xml, /Storm Coil\nSapphire Ring/);
  assert.equal(engine.getBuild(titanProfile.id).migrated_from, titan.id);

  const linked = list.find((b) => b.id === upgraderDeadeye);
  assert.equal(linked.name, 'Deadeye do Upgrader', 'same content: the Upgrader build is reused, not duplicated');
  assert.equal(linked.revision_count, 1);
  assert.equal(engine.getBuild(upgraderDeadeye).migrated_from, deadeye.id);

  const state = copilot.store.readJson(MIGRATION_FILE, null);
  assert.ok(state.done_at);
  assert.deepEqual(state.items[titan.id], { build_id: titanProfile.id, source_id: titanProfile.id, created: true, plans: 1, at: state.items[titan.id].at });
  assert.equal(state.items[deadeye.id].created, false);
  assert.equal(state.items[twin.id].duplicate_of, upgraderDeadeye);
  assert.equal(copilot.store.readJson('plans/plan-old-1.json').build.id, titanProfile.id, 'the plan follows the build');
  assert.equal((await call('get_progression_plan', { list: true })).data.plans.length, 1);

  // The old folders are still there, untouched.
  assert.deepEqual(tree(path.join(buildsFolder(app.dir), titan.id)), oldTree);
  assert.equal(fs.readFileSync(path.join(buildsFolder(app.dir), titan.id, 'meta.json'), 'utf8'), oldMeta);
  assert.ok(fs.existsSync(path.join(buildsFolder(app.dir), twin.id, 'r1.xml')));
  assert.equal((await call('list_builds', {})).data.builds.some((b) => [titan.id, deadeye.id, twin.id].includes(b.id)), false, 'old ids are not listed');

  // Idempotent: another start (and another list) adds nothing.
  const writes = app.configWrites;
  const again = newCopilot(app);
  assert.equal(again.engine.listBuilds().length, 2);
  assert.equal(again.engine.listBuilds().length, 2);
  assert.equal(app.profiles().length, 2);
  assert.equal(app.configWrites, writes);
  assert.deepEqual(again.copilot.store.readJson(MIGRATION_FILE, null), state);

  // Outside the app (CLI, MCP) the same data folder lists each build once: the linked copies, not the old folders.
  const cli = newCopilot(app, { source: null });
  assert.deepEqual(cli.engine.listBuilds().map((b) => b.id).sort(), [titanProfile.id, upgraderDeadeye].sort());
  assert.equal((await cli.engine.status()).build_source, 'local');
});

await test('migração: uma falha não marca a migração como feita e a próxima abertura tenta de novo', async () => {
  const app = fakeApp();
  const old = newCopilot(app, { source: null });
  const titan = (await old.engine.importBuild({ input: TITAN })).build;
  const real = app.source.addBuild;
  app.source.addBuild = () => {
    throw new Error('disco cheio');
  };
  const first = newCopilot(app);
  assert.deepEqual(first.engine.listBuilds(), []);
  assert.equal(first.copilot.store.readJson(MIGRATION_FILE, null).done_at, undefined);
  assert.ok(fs.existsSync(path.join(buildsFolder(app.dir), titan.id, 'r1.xml')), 'nothing lost');

  app.source.addBuild = real;
  const second = newCopilot(app);
  assert.equal(second.engine.listBuilds().length, 1);
  assert.equal(app.profiles().length, 1);
  assert.ok(second.copilot.store.readJson(MIGRATION_FILE, null).done_at);
});

await test('adaptador: ids fora do formato do Copiloto, perfis sem arquivo e arquivos que não são do PoB', async () => {
  const app = fakeApp();
  app.addOwnFile('Build_Com.Ponto', 'Id estranho', TITAN);
  app.addOwnFile('pob-2', 'Não é PoB', '<html></html>');
  app.config.pob.profiles.push({ id: 'pob-3', name: 'Sem arquivo', sourceKind: 'xml', xmlPath: path.join(app.dir, 'nao-existe.xml') }, { id: 'pob-4', name: 'Sem caminho' }, null);
  const { engine } = newCopilot(app);
  const list = engine.listBuilds();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, copilotIdOf('Build_Com.Ponto'));
  assert.match(list[0].id, /^u-[0-9a-f]{16}$/);
  await engine.loadBuild(list[0].id);
  assert.equal(app.source.activeId(), 'Build_Com.Ponto', 'the Upgrader gets its own id back');
  assert.equal(engine.activeBuild().id, list[0].id);
  assert.equal(copilotIdOf('pob-1700000000000'), 'pob-1700000000000');
});

await test('host: createCopilotHost repassa a fonte de builds ao motor', async () => {
  const app = fakeApp();
  app.addOwnFile('pob-1', 'Titan', TITAN);
  const host = createCopilotHost({ userDataDir: app.dir, buildSource: app.source, copilotOptions: { knowledge: false, market: false, engineOptions: { worker: fakeWorker(), discover: false } }, env: {} });
  const st = await host.status();
  assert.equal(st.engine.build_source, 'upgrader');
  assert.equal(st.engine.build_count, 1);
  assert.equal((await host.toolbox.call('list_builds', {})).data.builds[0].id, 'pob-1');
  await host.shutdown();
  const plain = createCopilotHost({ userDataDir: fs.mkdtempSync(path.join(TMP, 'plain-')), copilotOptions: { knowledge: false, market: false, engineOptions: { worker: fakeWorker(), discover: false } }, env: {} });
  assert.equal((await plain.status()).engine.build_source, 'local');
  await plain.shutdown();
});

// ---- links only the app reads (Mobalytics, PoE Vault): site-importer.cjs; poe.ninja links are refused (D24) --------
const MOBA_LINK = 'https://mobalytics.gg/poe-2/builds/meu-guia';
const NINJA_LINK = 'https://poe.ninja/poe2/profile/Conta-1234/Liga%20Nova/character/MeuArqueiro';

// The host as main.cjs builds it, with the real follow readers and a fake network under them (`site` holds the calls).
function hostWithImporter(app, site = {}, importerOptions = {}) {
  const calls = { page: [], plain: [], capture: [] };
  const deps = {
    newId: () => 'teste',
    now: Date.now,
    fetchText: async (url) => {
      calls.plain.push(url);
      return site.fetchText(url);
    },
    fetchJson: async (url) => {
      calls.plain.push(url);
      return site.fetchJson(url);
    },
    pageFetch: async (siteKey, pageUrl, apiPath) => {
      calls.page.push({ siteKey, pageUrl, apiPath });
      return site.pageFetch(siteKey, pageUrl, apiPath);
    },
    pageCapture: async (siteKey, pageUrl) => {
      calls.capture.push({ siteKey, pageUrl });
      return site.pageCapture(siteKey, pageUrl);
    },
  };
  const logs = [];
  const importer = createSiteImporter({ importBuild: (input) => followImport.importBuild(input, deps), log: (msg, meta) => logs.push({ msg, meta }), ...importerOptions });
  const host = createCopilotHost({ userDataDir: app.dir, buildSource: app.source, importer, getAppConfig: () => ({ ...app.config, pob: { ...(app.config.pob || {}), pobPath: FAKE_POB } }), copilotOptions: { knowledge: false, market: false, engineOptions: { worker: fakeWorker(), discover: false } }, env: {} });
  return { host, calls, logs, call: (name, args = {}) => host.toolbox.call(name, args) };
}

// A Mobalytics guide as the page capture returns it: stages of its own and, when given, the PoB code.
const mobaDoc = (code) => ({ id: 'doc-1', data: { name: 'Guia', ...(code === undefined ? {} : { pobCode: code }), buildVariants: { values: [{ id: 'v1', skillGems: { gems: [{ activeSkill: { gemSlug: 'spark', name: 'Spark' } }] } }] } } });

await test('importador do app: guia do Mobalytics com PoB entra em Minhas builds', async () => {
  const app = fakeApp();
  const { host, calls, logs, call } = hostWithImporter(app, { pageCapture: async () => mobaDoc(xmlUtil.encodePobCode(DEADEYE)) });
  const r = await call('import_build', { input: `  ${MOBA_LINK}  ` });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(calls.capture, [{ siteKey: 'mobalytics', pageUrl: MOBA_LINK }], "one request, inside the site's page");
  assert.deepEqual(calls.plain, [], 'no plain request');
  assert.equal(app.profiles().length, 1);
  const profile = app.profiles()[0];
  assert.equal(profile.sourceRef, MOBA_LINK);
  assert.equal(profile.sourceKind, 'code');
  assert.equal(profile.meta.className, 'Ranger');
  assert.equal(fs.readFileSync(profile.xmlPath, 'utf8').trim(), DEADEYE.trim());
  assert.equal(r.data.imported.id, profile.id);
  assert.equal(app.source.activeId(), profile.id, 'active in the Upgrader too');
  assert.ok(!JSON.stringify(logs).includes('meu-guia'), 'the link never goes to the log');
  // The same guide written another way is the same link.
  const again = await call('import_build', { input: 'mobalytics.gg/poe-2/builds/meu-guia' });
  assert.equal(again.code, CODES.RATE_LIMITED, 'same guide twice in a row: asked to wait, no second request');
  assert.equal(again.details.reason, 'wait');
  assert.equal(calls.capture.length, 1);
  await host.shutdown();
});

await test('importador do app: erros dos leitores chegam como CopilotError e nada é gravado', async () => {
  const cases = [
    [{ pageCapture: async () => null }, CODES.NOT_FOUND, 'not-found'],
    [{ pageCapture: async () => { throw new FollowError('blocked', 'Bloqueado.'); } }, CODES.IMPORT_FAILED, 'blocked'],
    [{ pageCapture: async () => { throw new FollowError('network', 'Sem rede.'); } }, CODES.IMPORT_FAILED, 'network'],
    [{ pageCapture: async () => ({}) }, CODES.IMPORT_FAILED, 'invalid'],
    [{ pageCapture: async () => mobaDoc('') }, CODES.IMPORT_FAILED, 'no-pob'],
    [{ pageCapture: async () => { throw new FollowError('cancelled', 'Importação cancelada.'); } }, CODES.CANCELLED, 'cancelled'],
    [{ pageCapture: async () => { throw new TypeError('boom'); } }, CODES.IMPORT_FAILED, 'error'],
  ];
  for (const [site, code, reason] of cases) {
    const app = fakeApp();
    const { host, call } = hostWithImporter(app, site);
    const r = await call('import_build', { input: MOBA_LINK });
    assert.equal(r.ok, false, reason);
    assert.equal(r.code, code, `${reason}: ${JSON.stringify(r)}`);
    assert.equal(r.details.reason, reason);
    assert.equal(r.details.kind, 'mobalytics-build');
    assert.ok(r.error && !/undefined/.test(r.error), 'a message the player can read');
    assert.equal(app.profiles().length, 0);
    assert.equal(app.imports, 0);
    await host.shutdown();
  }
  // After a failure the importer is free again (another link goes through).
  const app = fakeApp();
  let fail = true;
  const { host, call } = hostWithImporter(app, { pageCapture: async () => (fail ? null : mobaDoc(xmlUtil.encodePobCode(TITAN))) });
  assert.equal((await call('import_build', { input: MOBA_LINK })).code, CODES.NOT_FOUND);
  fail = false;
  const ok = await call('import_build', { input: MOBA_LINK.replace('meu-guia', 'outro-guia') });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  await host.shutdown();
});

await test('importador do app: guia sem PoB, link não aceito e importação em andamento', async () => {
  const app = fakeApp();
  let release;
  const site = {
    // A Mobalytics guide with stages of its own and no PoB code.
    pageCapture: async () => mobaDoc(),
  };
  const { host, calls, call } = hostWithImporter(app, site);

  // Sites Minha build reads without a PoB: refused before any request.
  for (const link of ['https://maxroll.gg/poe2/planner/abc123', 'https://maxroll.gg/poe2/build-guides/spark-stormweaver', 'https://www.poe-vault.com/poe2/tools/build-planner?uid=abcdef123']) {
    const r = await call('import_build', { input: link });
    assert.equal(r.code, CODES.IMPORT_FAILED, link);
    assert.equal(r.details.reason, 'no-pob', link);
  }
  assert.deepEqual([calls.page, calls.plain, calls.capture], [[], [], []], 'no request for a site without PoB');

  const guide = await call('import_build', { input: 'https://mobalytics.gg/poe-2/builds/guia-sem-pob' });
  assert.equal(guide.ok, false, JSON.stringify(guide).slice(0, 300));
  assert.equal(guide.code, CODES.IMPORT_FAILED);
  assert.equal(guide.details.reason, 'no-pob', JSON.stringify(guide));
  assert.equal(calls.capture.length, 1);
  // The same guide with a PoB code is imported.
  site.pageCapture = async () => ({ id: 'doc-2', data: { name: 'Guia', pobCode: xmlUtil.encodePobCode(TITAN), buildVariants: { values: [{ id: 'v1', skillGems: { gems: [{ activeSkill: { gemSlug: 'spark', name: 'Spark' } }] } }] } } });
  const withPob = await call('import_build', { input: 'https://mobalytics.gg/poe-2/builds/guia-com-pob', activate: false });
  assert.equal(withPob.ok, true, JSON.stringify(withPob).slice(0, 300));
  assert.equal(app.profiles()[0].sourceRef, 'https://mobalytics.gg/poe-2/builds/guia-com-pob');

  // Not one of the app's sites: the importer is never reached, nothing is fetched.
  for (const link of ['https://example.com/poe2/profile/a/b/character/c', 'https://poe.ninja.evil.example/poe2/profile/a/b/character/c', 'https://poe.ninja/poe1/builds/x', 'http://user:pw@poe.ninja/poe2/profile/a/b/character/c']) {
    const r = await call('import_build', { input: link });
    assert.equal(r.code, CODES.IMPORT_FAILED, link);
    assert.match(r.error, /Unsupported build input/, link);
  }
  assert.equal(calls.page.length, 0);

  // A slow site does not break the import.
  site.pageCapture = () => new Promise((resolve) => (release = () => resolve(mobaDoc(xmlUtil.encodePobCode(DEADEYE)))));
  const first = call('import_build', { input: 'https://mobalytics.gg/poe-2/builds/guia-lento' });
  while (!release) await new Promise((r) => setTimeout(r, 5));
  release();
  assert.equal((await first).ok, true);
  assert.equal(app.profiles().length, 2);
  await host.shutdown();

  // One site import at a time (called directly: the engine's own queue would only make the second one wait).
  let open;
  const slow = createSiteImporter({ importBuild: () => new Promise((resolve) => (open = resolve)), pobXmlOf: () => DEADEYE, gapMs: 0 });
  const running = slow(MOBA_LINK);
  await assert.rejects(() => slow(MOBA_LINK.replace('meu-guia', 'outro-guia')), (e) => e.name === 'CopilotError' && e.code === CODES.CONFLICT && e.details.reason === 'busy');
  open({});
  assert.equal(await running, DEADEYE);
  // Called directly with something else, it still refuses: the list of sites is the app's.
  await assert.rejects(() => slow('https://example.com/build'), (e) => e.code === CODES.IMPORT_FAILED && e.details.reason === 'unsupported');
  await assert.rejects(() => slow('https://pobb.in/abc123'), (e) => e.details.reason === 'unsupported', 'paste sites stay with the engine');
  // poe.ninja is not one of its sites either (D24), even if something called it directly.
  for (const link of [NINJA_LINK, 'https://poe.ninja/poe2/pob/abc123']) await assert.rejects(() => slow(link), (e) => e.code === CODES.IMPORT_FAILED && e.details.reason === 'unsupported', link);
});

// poe.ninja keeps its character and Path of Building endpoints for its own site (https://poe.ninja/docs/api; D24).
const NINJA_LINKS = [
  [NINJA_LINK, 'ninja'],
  ['poe.ninja/poe2/builds/Liga%20Nova/character/Conta-1234/MeuArqueiro', 'ninja'],
  ['https://poe.ninja/poe2/pob/abc123', 'paste-ninja'],
  ['https://www.poe.ninja/poe2/pob/raw/abc123', 'paste-ninja'],
];
function assertNinjaRefused(r, link, kind) {
  assert.equal(r.ok, false, link);
  assert.equal(r.code, CODES.IMPORT_FAILED, `${link}: ${JSON.stringify(r)}`);
  assert.deepEqual([r.details.reason, r.details.kind], ['ninja-link', kind], link);
  assert.match(r.error, /PoB code/, 'tells the model what to ask for');
  assert.ok(!r.error.includes('Conta-1234') && !r.error.includes('abc123'), 'the link is not echoed');
}

await test('links do poe.ninja (personagem e PoB) são recusados antes de qualquer pedido (D24)', async () => {
  const app = fakeApp();
  const nope = async () => {
    throw new Error('no request expected');
  };
  const { host, calls, logs, call } = hostWithImporter(app, { pageFetch: nope, pageCapture: nope, fetchText: nope, fetchJson: nope }, { gapMs: 0 });
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    throw new Error('no request expected');
  };
  try {
    for (const [link, kind] of NINJA_LINKS) assertNinjaRefused(await call('import_build', { input: link }), link, kind);
    assert.deepEqual([calls.page, calls.plain, calls.capture, asked], [[], [], [], []], 'not one request');
    assert.equal(app.profiles().length, 0);
    assert.equal(app.imports, 0);
    assert.ok(!JSON.stringify(logs).includes('Conta-1234'), 'the link never goes to the log');
  } finally {
    globalThis.fetch = realFetch;
    await host.shutdown();
  }
});

// ---- the same link again updates the build it came from (docs/decisoes.md D14) -------------------------------------
const OLDER = DEADEYE.replace(/(<Build\b[^>]*\blevel=")\d+(")/, '$190$2');
const NEWER = DEADEYE.replace(/(<Build\b[^>]*\blevel=")\d+(")/, '$197$2');
const revisionsOf = async (call, id) => (await call('list_revisions', { build: id })).data.revisions;

await test('mesmo link de novo: atualiza a build (uma build, duas revisões), sem duplicar', async () => {
  assert.notEqual(OLDER, NEWER);
  const app = fakeApp();
  let onSite = OLDER;
  const { host, call } = hostWithImporter(app, { pageCapture: async () => mobaDoc(xmlUtil.encodePobCode(onSite)) }, { gapMs: 0 });
  const first = await call('import_build', { input: MOBA_LINK });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.data.import_outcome, 'created');
  const id = first.data.imported.id;
  const file = app.profiles()[0].xmlPath;
  // The player renames it in the Upgrader; the copilot edits its own working copy.
  app.config.pob.profiles[0].name = 'Meu arqueiro';
  const stamp = app.profiles()[0].updatedAt;
  await new Promise((r) => setTimeout(r, 20));

  onSite = NEWER;
  const second = await call('import_build', { input: MOBA_LINK });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.data.import_outcome, 'updated');
  assert.equal(second.data.imported.id, id, 'same build');
  assert.equal(app.profiles().length, 1, 'no second build in Minhas builds');
  const profile = app.profiles()[0];
  assert.equal(profile.id, id);
  assert.equal(profile.name, 'Meu arqueiro', "the player's name stays");
  assert.equal(profile.xmlPath, file);
  assert.equal(profile.sourceRef, MOBA_LINK);
  assert.equal(profile.meta.level, '97', 'class and level are the new ones');
  assert.ok(profile.updatedAt > stamp);
  assert.equal(fs.readFileSync(file, 'utf8').trim(), NEWER.trim(), "written by the Upgrader's import");
  assert.equal(app.imports, 2);
  assert.deepEqual(fs.readdirSync(app.buildsDir), [`${id}.xml`]);
  let revs = await revisionsOf(call, id);
  assert.deepEqual(revs.map((r) => r.id).sort(), ['r1', 'r2'], 'one new revision for one update');
  assert.equal(revs.find((r) => r.id === 'r2').reason, 'upgrader');
  assert.equal(second.data.imported.current_revision, 'r2');
  assert.equal(second.data.imported.level, 97);
  assert.equal(second.data.imported.name, 'Meu arqueiro');
  assert.equal(fs.readFileSync(path.join(buildsFolder(app.dir), id, 'r1.xml'), 'utf8').trim(), OLDER.trim(), 'the previous version is kept');
  assert.equal(app.source.activeId(), id, 'it was the active build and still is');
  // Listing again does not add a revision for the same update.
  await call('list_builds');
  await call('list_builds');
  assert.equal((await revisionsOf(call, id)).length, 2);
  assert.deepEqual(fs.readdirSync(buildsFolder(app.dir)), [id]);

  // The same guide written in other ways is the same link.
  const forms = [
    'HTTPS://WWW.MOBALYTICS.GG/poe-2/builds/meu-guia/?utm_source=discord&ref=x#top',
    'http://mobalytics.gg/pt/poe-2/builds/meu-guia/',
    'mobalytics.gg/poe-2/builds/meu-guia',
  ];
  for (const [i, form] of forms.entries()) {
    onSite = NEWER.replace(/(<Build\b[^>]*\blevel=")\d+(")/, `$1${98 + i}$2`);
    const r = await call('import_build', { input: form });
    assert.equal(r.ok, true, `${form}: ${JSON.stringify(r).slice(0, 300)}`);
    assert.equal(r.data.import_outcome, 'updated', form);
    assert.equal(r.data.imported.id, id, form);
  }
  assert.equal(app.profiles().length, 1);
  revs = await revisionsOf(call, id);
  assert.equal(revs.length, 5);
  await host.shutdown();
});

await test('mesmo link com a mesma build no site: nada é gravado e a resposta diz que já estava atualizada', async () => {
  const app = fakeApp();
  const { host, call } = hostWithImporter(app, { pageCapture: async () => mobaDoc(xmlUtil.encodePobCode(DEADEYE)) }, { gapMs: 0 });
  const first = await call('import_build', { input: MOBA_LINK });
  const id = first.data.imported.id;
  const file = app.profiles()[0].xmlPath;
  const before = { mtime: fs.statSync(file).mtimeMs, stamp: app.profiles()[0].updatedAt, writes: app.configWrites };
  await new Promise((r) => setTimeout(r, 20));
  const again = await call('import_build', { input: MOBA_LINK });
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(again.data.import_outcome, 'unchanged');
  assert.equal(again.data.imported.id, id);
  assert.equal(again.data.imported.current_revision, 'r1');
  assert.equal(again.data.validated, true, 'the numbers of the saved build still come back');
  assert.equal(app.profiles().length, 1);
  assert.equal(app.imports, 1, "the Upgrader's import did not run again");
  assert.equal(fs.statSync(file).mtimeMs, before.mtime, 'file untouched');
  assert.equal(app.profiles()[0].updatedAt, before.stamp);
  assert.equal(app.configWrites, before.writes);
  assert.equal((await revisionsOf(call, id)).length, 1, 'no new revision');
  await host.shutdown();
});

await test('mesmo link: arquivo do jogador nunca é sobrescrito; link diferente e código colado criam build nova', async () => {
  const app = fakeApp();
  let onSite = OLDER;
  const { host, call } = hostWithImporter(app, { pageCapture: async () => mobaDoc(xmlUtil.encodePobCode(onSite)) }, { gapMs: 0 });

  // The player's own file, and a file outside the Upgrader folder, both carrying the link: not the copilot's to write.
  const own = app.addOwnFile('pob-meu', 'Arquivo do jogador', TITAN);
  app.config.pob.profiles[0].sourceRef = MOBA_LINK;
  const outside = app.addOwnFile('pob-fora', 'Fora da pasta', TITAN);
  Object.assign(app.config.pob.profiles[1], { sourceKind: 'code', sourceRef: MOBA_LINK });
  const first = await call('import_build', { input: MOBA_LINK, activate: false });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.data.import_outcome, 'created', 'a new build, next to the two it may not write');
  assert.equal(app.profiles().length, 3);
  assert.equal(fs.readFileSync(own, 'utf8'), TITAN);
  assert.equal(fs.readFileSync(outside, 'utf8'), TITAN);
  const id = first.data.imported.id;
  assert.equal(app.source.activeId(), '', 'activate:false and nothing was active');

  // Now the link has a build the app wrote: that one is updated, with the same activate rule as a new import.
  onSite = NEWER;
  const second = await call('import_build', { input: MOBA_LINK, activate: false });
  assert.equal(second.data.import_outcome, 'updated', JSON.stringify(second).slice(0, 300));
  assert.equal(second.data.imported.id, id);
  assert.equal(app.profiles().length, 3);
  assert.equal(app.source.activeId(), '', 'activate:false: not made active');
  assert.equal(fs.readFileSync(own, 'utf8'), TITAN);
  assert.equal(fs.readFileSync(outside, 'utf8'), TITAN);
  onSite = OLDER;
  const third = await call('import_build', { input: MOBA_LINK });
  assert.equal(third.data.import_outcome, 'updated');
  assert.equal(app.source.activeId(), id, 'activate (default) follows the updated build');

  // Another guide is another build.
  const other = await call('import_build', { input: MOBA_LINK.replace('meu-guia', 'outro-guia'), activate: false });
  assert.equal(other.data.import_outcome, 'created', JSON.stringify(other).slice(0, 300));
  assert.notEqual(other.data.imported.id, id);
  assert.equal(app.profiles().length, 4);
  assert.equal(app.source.activeId(), id);

  // A pasted code or XML is always a new build, even with the same content.
  for (const input of [xmlUtil.encodePobCode(OLDER), OLDER, xmlUtil.encodePobCode(OLDER)]) {
    const r = await call('import_build', { input, activate: false });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
    assert.equal(r.data.import_outcome, 'created');
  }
  assert.equal(app.profiles().length, 7);
  assert.equal(new Set(app.profiles().map((p) => p.id)).size, 7);
  await host.shutdown();
});

await test('mesmo link do pobb.in (baixado pelo motor) também atualiza a build', async () => {
  const app = fakeApp();
  const { host, call } = hostWithImporter(app, {}, { gapMs: 0 });
  const realFetch = globalThis.fetch;
  const asked = [];
  let onSite = OLDER;
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    return new Response(xmlUtil.encodePobCode(onSite), { status: 200 });
  };
  try {
    const first = await call('import_build', { input: 'https://pobb.in/AbC123' });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.data.import_outcome, 'created');
    assert.equal(app.profiles()[0].sourceKind, 'pobbin');
    onSite = NEWER;
    const second = await call('import_build', { input: 'https://www.pobb.in/AbC123/raw?x=1' });
    assert.equal(second.data.import_outcome, 'updated', JSON.stringify(second).slice(0, 300));
    assert.equal(second.data.imported.id, first.data.imported.id);
    assert.equal((await call('import_build', { input: 'pobb.in/AbC123' })).data.import_outcome, 'unchanged');
    // Ids of paste sites are case sensitive: another id is another build.
    assert.equal((await call('import_build', { input: 'https://pobb.in/abc123' })).data.import_outcome, 'created');
    assert.equal(app.profiles().length, 2);
    assert.ok(asked.every((u) => /^https:\/\/pobb\.in\/[A-Za-z0-9]+\/raw$/.test(u)), asked.join(' '));
  } finally {
    globalThis.fetch = realFetch;
    await host.shutdown();
  }
});

await test('sem o importador do app (CLI, MCP), o link de site continua recusado e o do poe.ninja também', async () => {
  const app = fakeApp();
  const { call, copilot } = newCopilot(app);
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    throw new Error('no request expected');
  };
  try {
    const r = await call('import_build', { input: MOBA_LINK });
    assert.equal(r.code, CODES.UNAVAILABLE);
    assert.match(r.error, /need the app's site importer/);
    // A poe.ninja PoB link used to be downloaded by the engine itself outside the app.
    for (const [link, kind] of NINJA_LINKS) assertNinjaRefused(await call('import_build', { input: link }), link, kind);
    assert.deepEqual(asked, [], 'not one request');
    assert.equal(app.profiles().length, 0);
  } finally {
    globalThis.fetch = realFetch;
    await copilot.shutdown();
  }
});

// ---- with the real PoB2 and the real Upgrader worker (skipped without LODESTAR_POB_PATH) ---------------------------
const REAL_POB = process.env.LODESTAR_POB_PATH || '';
if (!REAL_POB) console.log('AVISO: LODESTAR_POB_PATH não definido: parte com o PoB2 real pulada.');
else {
  await test('PoB2 real: import pelo PobWorker do Upgrader, números do motor e arquivo intacto', async () => {
    const { PobWorker } = require('../main/src/pob/pob-worker.cjs');
    const app = fakeApp();
    // The app's own worker (shared.pobWorker), which the Upgrader imports with; the engine keeps its own process.
    const upgraderWorker = new PobWorker(app.dir);
    const source = createUpgraderBuildSource({
      getConfig: () => app.config,
      setConfig: (next) => {
        app.config = next;
      },
      buildsDir: app.buildsDir,
      importCode: (input, profileId) => upgraderWorker.importCode(input, profileId),
      activeProfileId: () => followStore.loadBuild(String(app.config.follow?.activeId || ''))?.pob?.profileId || '',
      followProfile: (id) => app.source.setActive(id),
    });
    const copilot = createCopilot({ dataDir: app.dir, pobPath: REAL_POB, knowledge: false, market: false, engineOptions: { env: {}, discover: false, buildSource: source } });
    try {
      const r = await copilot.toolbox.call('import_build', { input: xmlUtil.encodePobCode(DEADEYE) });
      assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
      assert.equal(r.data.validated, true);
      const profile = app.profiles()[0];
      assert.equal(profile.xmlPath, path.join(path.resolve(app.buildsDir), `${profile.id}.xml`));
      assert.equal(r.data.imported.id, profile.id);
      assert.equal(source.activeId(), profile.id);
      const bytes = fs.readFileSync(profile.xmlPath);
      const stats = await copilot.toolbox.call('calc_stats', {});
      assert.equal(stats.ok, true, JSON.stringify(stats).slice(0, 400));
      assert.equal(stats.data.build.id, profile.id);
      assert.ok(JSON.stringify(stats.data).length > 200);
      // The Upgrader loads the same build in its own process meanwhile: neither changes what the other has loaded.
      const [mine, theirs] = await Promise.all([
        copilot.engine.snapshot(undefined, { fresh: true }),
        upgraderWorker.loadBuild({ pobPath: REAL_POB, buildPath: profile.xmlPath }),
      ]);
      assert.equal(mine.build.id, profile.id);
      assert.equal(mine.timings.cached, false);
      assert.equal(theirs.ok, true, JSON.stringify(theirs).slice(0, 300));
      assert.notEqual(upgraderWorker.getStatus().pid, (await copilot.engine.status()).worker.pid, 'two PoB2 processes');
      assert.equal(path.resolve(upgraderWorker.getStatus().buildPath), path.resolve(profile.xmlPath));
      assert.ok(fs.readFileSync(profile.xmlPath).equals(bytes), 'Upgrader file untouched');
    } finally {
      await copilot.shutdown();
      await upgraderWorker.shutdown();
    }
  });
}

fs.rmSync(TMP, { recursive: true, force: true });
if (failed) {
  console.error(`\n${failed} teste(s) falharam, ${passed} OK`);
  process.exit(1);
}
console.log(`${passed} testes OK`);
