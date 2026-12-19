// Copilot over the real PoB2 headless (the PoC gate): import the fixture builds, compute stats, simulate a real item
// swap, check the numbers repeat across two separate engine processes, check the BUILD context against PoB2's own
// numbers, and drive the MCP server over stdio. Needs LODESTAR_POB_PATH (the PoB2 folder); skips with a warning without it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const POB = String(process.env.LODESTAR_POB_PATH || '').trim();
const { validatePobPath } = require('../main/src/pob/pob-discovery.cjs');

if (!POB || !validatePobPath(POB).valid) {
  console.warn(`AVISO: test:copilot-engine pulado. Defina LODESTAR_POB_PATH com a pasta do Path of Building 2 (PoE2)${POB ? ` (inválida: ${validatePobPath(POB).message})` : ''}.`);
  process.exit(0);
}

const { createCopilot } = require('../main/src/copilot/index.cjs');
const { CODES } = require('../main/src/copilot/errors.cjs');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    passed++;
    console.log(`ok  ${name} (${Date.now() - t0} ms)`);
  } catch (err) {
    failed++;
    console.error(`FALHOU: ${name}\n  ${err?.stack || err}`);
  }
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-engine-'));
const FIX = path.join(ROOT, 'scripts', 'fixtures', 'copilot');
const BUILDS = ['sorceress-stormweaver', 'ranger-deadeye', 'mercenary-witchhunter', 'witch-minions', 'warrior-titan'];
// PoB2 version -> what that version computes for scripts/fixtures/copilot/builds/ranger-deadeye.xml (MAP preset).
const KNOWN_DEADEYE = {
  '0.25.0': { life: 1677, energy_shield: 1918, ehp: 48037, dps: 2529885 },
  '0.26.0': { life: 1677, energy_shield: 1895, ehp: 47701, dps: 974002 },
};
const ITEM = (name) => fs.readFileSync(path.join(FIX, 'items', name), 'utf8');
const newCopilot = (dataDir) => createCopilot({ dataDir, pobPath: POB, engineOptions: { discover: false } });
const ok = (res) => {
  assert.ok(res.ok, `${res.code}: ${res.error} ${JSON.stringify(res.details || '')}`);
  return res.data;
};
const pick = (sim) => ({
  compatible: sim.compatible_slots,
  results: sim.results.map((r) => ({ slot: r.slot, verdict: r.verdict, primary: r.primary, deltas: r.deltas.map((d) => [d.field, d.before, d.after]) })),
});

const dataDir = path.join(TMP, 'data');
let copilot = newCopilot(dataDir);
const ids = {};
const firstRun = {};
const timings = { import: [], calc: [], simulate: [] };

try {
  await test('import_build: 5 fixture builds load in PoB2 (classes and styles)', async () => {
    for (const name of BUILDS) {
      const xml = fs.readFileSync(path.join(FIX, 'builds', `${name}.xml`), 'utf8');
      const t0 = Date.now();
      const d = ok(await copilot.toolbox.call('import_build', { input: xml }));
      timings.import.push(Date.now() - t0);
      assert.equal(d.validated, true);
      ids[name] = d.imported.id;
      assert.ok(d.summary.life > 0, `${name}: life`);
      assert.ok(d.summary.primary_dps.value > 0, `${name}: ${d.summary.primary_dps.field}`);
      assert.match(d.source, /PoB2 headless/);
    }
    assert.equal(ok(await copilot.toolbox.call('list_builds', {})).builds.length, 5);
  });

  // poe.ninja keeps its character and Path of Building endpoints for its own site (https://poe.ninja/docs/api; docs/decisoes.md D24).
  await test('import_build: poe.ninja links are refused before any request, in both forms', async () => {
    const asked = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      asked.push(String(url));
      throw new Error('no request expected');
    };
    const importer = async (input) => {
      asked.push(`importer:${input}`);
      throw new Error('no request expected');
    };
    const guarded = createCopilot({ dataDir: path.join(TMP, 'ninja'), pobPath: POB, engineOptions: { discover: false, importer } });
    try {
      const links = [
        ['https://poe.ninja/poe2/profile/Conta-1234/Liga%20Nova/character/MeuArqueiro', 'ninja'],
        ['poe.ninja/poe2/builds/Liga%20Nova/character/Conta-1234/MeuArqueiro', 'ninja'],
        ['https://poe.ninja/poe2/pob/abc123', 'paste-ninja'],
        ['https://www.poe.ninja/poe2/pob/raw/abc123', 'paste-ninja'],
      ];
      for (const [link, kind] of links) {
        for (const lab of [guarded, copilot]) {
          const r = await lab.toolbox.call('import_build', { input: `  ${link}  ` });
          assert.equal(r.ok, false, link);
          assert.equal(r.code, CODES.IMPORT_FAILED, `${link}: ${JSON.stringify(r)}`);
          assert.deepEqual([r.details.reason, r.details.kind], ['ninja-link', kind], link);
          assert.match(r.error, /PoB code/, 'tells the model what to ask for');
          assert.ok(!r.error.includes('Conta-1234') && !r.error.includes('abc123'), 'the link is not echoed');
        }
      }
      assert.deepEqual(asked, [], 'not one request');
      // The app's own importer does not list poe.ninja either, whoever calls it.
      const { createSiteImporter } = require('../main/src/copilot/site-importer.cjs');
      const site = createSiteImporter({ importBuild: async () => assert.fail('no request expected'), gapMs: 0 });
      for (const [link] of links) await assert.rejects(() => site(link), (e) => e.code === CODES.IMPORT_FAILED && e.details.reason === 'unsupported', link);
    } finally {
      globalThis.fetch = realFetch;
      await guarded.shutdown?.();
    }
  });

  await test('PoB2 version: the status and the folder validation say how it stands against the checked versions', async () => {
    const { TESTED_POB_VERSIONS, pobVersionInfo } = require('../main/src/pob/pob-versions.cjs');
    const st = ok(await copilot.toolbox.call('get_engine_status', {}));
    const expected = pobVersionInfo(st.pob.version);
    console.log(`    PoB2 ${st.pob.version}: tested=${st.pob.tested} (conferidas: ${TESTED_POB_VERSIONS.join(', ')})`);
    assert.deepEqual(
      { tested: st.pob.tested, tested_latest: st.pob.tested_latest, build_planner_export: st.pob.build_planner_export, build_planner_export_since: st.pob.build_planner_export_since },
      expected,
    );
    if (KNOWN_DEADEYE[st.pob.version]) assert.equal(st.pob.tested, 'yes', 'a version with known values in this test is a checked version');
    assert.equal(st.pob_change, null, 'the first version seen in a data dir is not a change');
    // What the "Validar" button of the settings calls (pob:validate): the PoB2 host process answers the same fields.
    const { PobWorker } = require('../main/src/pob/pob-worker.cjs');
    const worker = new PobWorker(path.join(TMP, 'validate-worker'), () => {});
    try {
      const reply = await worker.validate(POB);
      assert.ok(reply.ok && reply.data.valid, JSON.stringify(reply));
      assert.equal(reply.data.version, st.pob.version);
      for (const [k, v] of Object.entries(expected)) assert.equal(reply.data[k], v, k);
    } finally {
      await worker.shutdown();
    }
  });

  await test('calc_stats: real numbers per build (MAP context)', async () => {
    for (const name of BUILDS) {
      const t0 = Date.now();
      const d = ok(await copilot.toolbox.call('calc_stats', { build: ids[name] }));
      timings.calc.push(Date.now() - t0);
      firstRun[name] = { stats: d.stats };
      const s = d.stats;
      assert.ok(s.defense.life > 0 && s.defense.ehp > 0, name);
      assert.ok(Number.isFinite(s.defense.resists.fire), name);
      if (name === 'witch-minions') assert.ok(s.offense.minion && s.offense.minion.combined_dps > 0, 'minion DPS');
      else assert.ok(s.offense.primary.value > 0, `${name} primary`);
      assert.equal(d.assumptions.context, 'MAP');
    }
    // Known values per PoB2 version (Deadeye fixture, MAP preset). Game data changes them from one PoB2 release to
    // the next (0.26.0 brought the 1.0 gem and item data), so a version without a row only gets the checks above and
    // says so: add its row once the numbers were looked at.
    const version = String((await copilot.engine.status()).pob?.version || '');
    const want = KNOWN_DEADEYE[version];
    const got = firstRun['ranger-deadeye'].stats;
    if (want) {
      assert.equal(got.defense.life, want.life);
      assert.equal(got.defense.energy_shield, want.energy_shield);
      assert.equal(Math.round(got.defense.ehp), want.ehp);
      assert.equal(Math.round(got.offense.primary.value), want.dps);
    } else {
      console.log(`    nota: sem valores conhecidos para o PoB2 ${version}; Deadeye deu vida ${got.defense.life}, ES ${got.defense.energy_shield}, EHP ${Math.round(got.defense.ehp)}, DPS ${Math.round(got.offense.primary.value)} (acrescente em KNOWN_DEADEYE depois de conferir)`);
    }
    // Whatever the version, the Deadeye stays in the same order of magnitude (a broken load gives 0 or a default attack).
    assert.ok(got.defense.life > 1000 && got.defense.life < 3000, `life ${got.defense.life}`);
    assert.ok(got.offense.primary.value > 200_000 && got.offense.primary.value < 10_000_000, `DPS ${got.offense.primary.value}`);
    assert.deepEqual([got.defense.resists.fire, got.defense.resists.cold, got.defense.resists.lightning], [75, 75, 75]);
  });

  await test('simulate_item: real ring swap on the Deadeye, saved build unchanged', async () => {
    const before = copilot.engine.getBuild(ids['ranger-deadeye']);
    const t0 = Date.now();
    const d = ok(await copilot.toolbox.call('simulate_item', { build: ids['ranger-deadeye'], item_text: ITEM('anel-vida-resist.txt') }));
    timings.simulate.push(Date.now() - t0);
    firstRun['ranger-deadeye'].sim = pick(d);
    assert.deepEqual(d.compatible_slots, ['Ring 1', 'Ring 2']);
    const r1 = d.results.find((r) => r.slot === 'Ring 1');
    const life = r1.deltas.find((x) => x.field === 'Life');
    assert.ok(life && life.abs > 0, 'the ring adds life');
    assert.ok(r1.deltas.some((x) => x.field === 'ColdResist' && x.abs < 0), 'losing the old ring costs cold resistance');
    assert.ok(r1.warnings.some((w) => /cold/.test(w)));
    assert.ok(d.recommended_slot);
    assert.equal(d.saved_build_changed, false);
    const after = copilot.engine.getBuild(ids['ranger-deadeye']);
    assert.equal(after.current_revision, before.current_revision);
    assert.equal(after.revisions.at(-1).sha256, before.revisions.at(-1).sha256);
    // Same item on other builds: attribute and resistance warnings come from PoB2 numbers.
    const boots = ok(await copilot.toolbox.call('simulate_item', { build: ids['ranger-deadeye'], item_text: ITEM('botas-velocidade.txt') }));
    assert.ok(boots.results[0].warnings.some((w) => /ATTRIBUTE_REQUIREMENT_UNMET/.test(w)), JSON.stringify(boots.results[0].warnings));
    for (const [b, item] of [['sorceress-stormweaver', 'amuleto-feitico.txt'], ['mercenary-witchhunter', 'besta-fisica.txt'], ['warrior-titan', 'botas-velocidade.txt']]) {
      const t1 = Date.now();
      const s = ok(await copilot.toolbox.call('simulate_item', { build: ids[b], item_text: ITEM(item) }));
      timings.simulate.push(Date.now() - t1);
      assert.ok(s.results.length >= 1 && s.results.every((r) => r.verdict !== 'NOT_EVALUATED'), `${b} + ${item}`);
      firstRun[b].sim = pick(s);
    }
  });

  await test('simulate_item: errors are clear (non-English text, not an item)', async () => {
    const pt = await copilot.toolbox.call('simulate_item', { build: ids['warrior-titan'], item_text: 'Classe do Item: Botas\nRaridade: Raro\nPasso Feroz\nSapatos Escorregadios' });
    assert.equal(pt.code, CODES.ITEM_PARSE_FAILED);
    const junk = await copilot.toolbox.call('simulate_item', { build: ids['warrior-titan'], item_text: 'this is not an item at all, sorry' });
    assert.equal(junk.ok, false);
    assert.ok([CODES.ITEM_PARSE_FAILED, CODES.ENGINE_ERROR].includes(junk.code), junk.code);
  });

  await test('BUILD context reproduces the stats PoB2 itself writes for the file (same version)', async () => {
    ok(await copilot.toolbox.call('set_simulation_config', { context: 'BUILD' }));
    for (const name of BUILDS) {
      const snap = await copilot.engine.snapshot(ids[name], {});
      const pob = (await copilot.engine.lua('pristine_stats', { xml_path: copilot.engine.builds.xmlPath(ids[name]) }, { build: ids[name] })).result;
      const pairs = [...Object.entries(pob.player || {}), ...Object.entries(pob.minion || {}).map(([k, v]) => [`Minion.${k}`, v])];
      let compared = 0;
      for (const [k, v] of pairs) {
        if (typeof v !== 'number' || typeof snap.raw[k] !== 'number') continue;
        compared++;
        const tol = Math.max(1e-6, Math.abs(v) * 1e-9);
        assert.ok(Math.abs(snap.raw[k] - v) <= tol, `${name}.${k}: copilot ${snap.raw[k]} vs PoB2 ${v}`);
      }
      assert.ok(compared >= 40, `${name}: only ${compared} stats compared`);
    }
    // A mutating Lua call (pristine load) must not leak: the snapshot after it is the same.
    const again = await copilot.engine.snapshot(ids['warrior-titan'], { fresh: true });
    const prev = await copilot.engine.snapshot(ids['warrior-titan'], {});
    assert.equal(again.raw.CombinedDPS, prev.raw.CombinedDPS);
    ok(await copilot.toolbox.call('set_simulation_config', { reset: true }));
  });

  await test('simulate_passives / simulate_gem_swap: deltas without changing the build', async () => {
    const titan = ids['warrior-titan'];
    const base = await copilot.engine.snapshot(titan, { fresh: true });
    const p = ok(await copilot.toolbox.call('simulate_passives', { build: titan, deallocate: ['Last Stand'] }));
    assert.equal(p.deallocated[0].name, 'Last Stand');
    assert.ok(p.primary.abs < 0);
    const g = ok(await copilot.toolbox.call('simulate_gem_swap', { build: titan, group: 1, gem_index: 2, new_gem: 'Elemental Focus' }));
    assert.equal(g.replaced.name, 'Defy II');
    assert.ok(g.primary.abs !== 0);
    const nf = await copilot.toolbox.call('simulate_gem_swap', { build: titan, group: 1, new_gem: 'Not A Real Gem' });
    assert.equal(nf.code, CODES.NOT_FOUND);
    const after = await copilot.engine.snapshot(titan, { fresh: true });
    assert.equal(after.raw.CombinedDPS, base.raw.CombinedDPS, 'build restored after simulations');
    assert.equal(after.raw.Life, base.raw.Life);
  });

  await test('equip_item: new revision matches the simulation; restore and export round trip', async () => {
    const titan = ids['warrior-titan'];
    const sim = ok(await copilot.toolbox.call('simulate_item', { build: titan, item_text: ITEM('botas-velocidade.txt') }));
    const eq = ok(await copilot.toolbox.call('equip_item', { build: titan, item_text: ITEM('botas-velocidade.txt'), label: 'teste' }));
    assert.equal(eq.new_revision.id, 'r2');
    const simEhp = sim.results[0].deltas.find((d) => d.field === 'TotalEHP');
    const eqEhp = eq.deltas.find((d) => d.field === 'TotalEHP');
    assert.ok(Math.abs(simEhp.after - eqEhp.after) < 1e-6, `simulated ${simEhp.after} vs equipped ${eqEhp.after}`);
    const back = ok(await copilot.toolbox.call('restore_revision', { build: titan, revision: 'r1' }));
    assert.equal(back.revision.id, 'r3');
    const exp = ok(await copilot.toolbox.call('export_build', { build: titan, format: 'xml' }));
    assert.equal(exp.xml, fs.readFileSync(path.join(FIX, 'builds', 'warrior-titan.xml'), 'utf8').trim() + '\n');
  });

  await test('the numbers repeat in a second engine process', async () => {
    await copilot.shutdown();
    copilot = newCopilot(dataDir);
    for (const name of BUILDS) {
      const d = ok(await copilot.toolbox.call('calc_stats', { build: ids[name] }));
      assert.deepEqual(d.stats, firstRun[name].stats, `${name}: calc_stats differ between runs`);
      if (firstRun[name].sim) {
        const item = { 'ranger-deadeye': 'anel-vida-resist.txt', 'sorceress-stormweaver': 'amuleto-feitico.txt', 'mercenary-witchhunter': 'besta-fisica.txt', 'warrior-titan': 'botas-velocidade.txt' }[name];
        const s = ok(await copilot.toolbox.call('simulate_item', { build: ids[name], revision: 'r1', item_text: ITEM(item) }));
        assert.deepEqual(pick(s), firstRun[name].sim, `${name}: simulate_item differs between runs`);
      }
    }
  });

  await test('MCP stdio server: lists the tools and runs calc_stats', async () => {
    await copilot.shutdown();
    const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
    const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'main/src/copilot/mcp/server.cjs'), '--data-dir', dataDir, '--pob', POB], stderr: 'pipe' });
    const client = new Client({ name: 'lodestar-test', version: '0' });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      assert.ok(tools.length >= 22 && tools.some((t) => t.name === 'simulate_item'));
      const res = await client.callTool({ name: 'calc_stats', arguments: { build: ids['ranger-deadeye'] } });
      assert.ok(!res.isError, res.content?.[0]?.text);
      const data = JSON.parse(res.content[0].text);
      assert.deepEqual(data.stats, firstRun['ranger-deadeye'].stats);
      const bad = await client.callTool({ name: 'calc_stats', arguments: { build: 'nope-nothing' } });
      assert.equal(bad.isError, true);
      assert.equal(JSON.parse(bad.content[0].text).code, CODES.NOT_FOUND);
    } finally {
      await client.close();
    }
  });
} finally {
  await copilot.shutdown();
  fs.rmSync(TMP, { recursive: true, force: true });
}

const pct = (arr, p) => {
  const s = arr.slice().sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : null;
};
console.log(`tempos (ms): import p50 ${pct(timings.import, 50)} max ${Math.max(...timings.import)} | calc_stats p50 ${pct(timings.calc, 50)} | simulate_item p50 ${pct(timings.simulate, 50)} max ${Math.max(...timings.simulate)}`);
if (failed) {
  console.error(`\n${failed} teste(s) falharam, ${passed} OK`);
  process.exit(1);
}
console.log(`${passed} testes OK`);
