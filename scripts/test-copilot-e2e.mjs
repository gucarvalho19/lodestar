// End-to-end test of the copilot as the app runs it: createCopilotHost -> real toolbox (PoB2 engine) -> agent with the
// claude-code provider (the player's own `claude` CLI) -> answer. Checks that the model called the engine tools and that
// every big number in its answer is a number the tools returned.
//
//   LODESTAR_POB_PATH=<PoB2 folder> node --no-warnings scripts/test-copilot-e2e.mjs
//
// Skipped (exit 0, with a warning) without a PoB2 folder or without the claude CLI. Uses the player's Claude Code quota
// (two short turns; model from LODESTAR_E2E_MODEL, default haiku). Nothing else leaves the machine: the questions do not
// touch the market tools.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'scripts', 'fixtures', 'copilot');
const { createCopilotHost } = require('../main/src/copilot/app-host.cjs');
const { validatePobPath } = require('../main/src/pob/pob-discovery.cjs');

function skip(why) {
  console.log(`AVISO: test:copilot-e2e pulado. ${why}`);
  process.exit(0);
}

const pob = String(process.env.LODESTAR_POB_PATH || '').trim();
if (!pob) skip('Defina LODESTAR_POB_PATH com a pasta do Path of Building 2 (PoE2).');
if (!validatePobPath(pob).valid) skip(`LODESTAR_POB_PATH não é uma pasta do PoB2: ${pob}`);

const MODEL = process.env.LODESTAR_E2E_MODEL || 'haiku';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-e2e-'));
const host = createCopilotHost({
  userDataDir: TMP,
  safeStorage: null, // claude-code needs no key
  log: () => {},
  env: process.env,
  copilotOptions: { engineOptions: { discover: false } },
});
host.config.set({ provider: 'claude-code', enabled: true, claudeCode: { model: MODEL } });
const cc = (await host.agent.providers()).find((p) => p.id === 'claude-code');
if (!cc?.ready) {
  await host.shutdown();
  fs.rmSync(TMP, { recursive: true, force: true });
  skip(`O provedor claude-code não está pronto: ${cc?.reason || 'CLI não encontrado'}.`);
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    passed++;
    console.log(`ok  ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  } catch (err) {
    failed++;
    console.error(`FALHOU: ${name}\n  ${err?.stack || err}`);
  }
}

/** Every number in a JSON text, plus its integer roundings, as plain digit strings. */
function numbersOf(text) {
  const out = new Set();
  for (const m of String(text).matchAll(/-?\d+(?:\.\d+)?/g)) {
    const v = Math.abs(Number(m[0]));
    if (!Number.isFinite(v)) continue;
    out.add(String(Math.round(v)));
    out.add(String(Math.floor(v)));
    out.add(String(Math.ceil(v)));
  }
  return out;
}

/** Numbers with 4+ digits written in the answer ("48.037", "48,037", "2 529 885", "1677"), as plain digit strings. */
function bigNumbersOf(answer) {
  const out = [];
  for (const m of String(answer).matchAll(/(?<![\d.,])\d{1,3}(?:[.,   ]\d{3})+(?![\d])|(?<![\d.,])\d{4,}(?![\d])/g)) {
    out.push(m[0].replace(/[.,   ]/g, ''));
  }
  return out;
}

async function turn(text) {
  const events = [];
  for await (const ev of host.agent.send({ text })) events.push(ev);
  const last = events.at(-1);
  assert.equal(last?.type, 'done', `turn ended with ${JSON.stringify(last)}`);
  const calls = events.filter((e) => e.type === 'tool_call');
  // tool_result events carry the full data the tool returned (the model saw the same JSON).
  const results = events.filter((e) => e.type === 'tool_result').map((e) => ({ ...e, result: JSON.stringify(e.data ?? null) }));
  return { events, answer: last.message.text, calls, results, message: last.message };
}

function checkNumbers(answer, results) {
  const known = new Set();
  for (const r of results) for (const n of numbersOf(r.result || '')) known.add(n);
  const invented = bigNumbersOf(answer).filter((n) => !known.has(n));
  assert.deepEqual(invented, [], `numbers in the answer that no tool returned: ${invented.join(', ')}\n--- answer ---\n${answer}`);
}

// One build, the same for both turns; ground truth straight from the engine.
const xml = fs.readFileSync(path.join(FIX, 'builds', 'ranger-deadeye.xml'), 'utf8');
const imp = await host.toolbox.call('import_build', { input: xml, activate: true });
assert.ok(imp.ok, JSON.stringify(imp));
const defenses = await host.toolbox.call('get_defenses', {});
assert.ok(defenses.ok, JSON.stringify(defenses));
const truth = defenses.data;
console.log(`build: ${imp.data.build?.name || imp.data.build?.id} · modelo ${MODEL}`);

await test('(a) "quais são os pontos fracos de defesa desta build?" uses the engine and quotes its numbers', async () => {
  const { answer, calls, results } = await turn('Quais são os pontos fracos de defesa desta build?');
  const names = calls.map((c) => c.name);
  assert.ok(names.some((n) => ['get_defenses', 'calc_stats', 'get_character_state', 'get_build_summary'].includes(n)), `engine tools called: ${names.join(', ')}`);
  assert.ok(results.every((r) => r.ok), `a tool failed: ${JSON.stringify(results.filter((r) => !r.ok))}`);
  checkNumbers(answer, results);
  // The answer names at least one of the real weak points with the engine's number.
  const text = answer.replace(/[.,   ](?=\d{3}\b)/g, '');
  const life = String(Math.round(truth.defenses?.pools?.life ?? truth.defenses?.life ?? truth.life ?? 0));
  const hit = JSON.stringify(truth).match(/"physical"?[^}]*?(\d{3,})/)?.[1];
  assert.ok(text.includes(life) || (hit && text.includes(hit)) || /\b35\s?%/.test(answer), `answer quotes neither life ${life}, physical max hit ${hit} nor the 35% chaos resistance:\n${answer}`);
  console.log(`    ferramentas: ${names.join(', ')}\n    resposta: ${answer.split('\n').filter(Boolean).slice(0, 3).join(' / ').slice(0, 300)}`);
});

await test('(b) pasted item: "vale trocar?" runs simulate_item and reports the engine delta', async () => {
  const item = fs.readFileSync(path.join(FIX, 'items', 'anel-vida-resist.txt'), 'utf8');
  const { answer, calls, results } = await turn(`Achei este item. Vale trocar pelo que estou usando?\n\n${item}`);
  const sim = calls.find((c) => c.name === 'simulate_item');
  assert.ok(sim, `simulate_item not called: ${calls.map((c) => c.name).join(', ')}`);
  assert.match(String(sim.args?.item_text || ''), /Storm Coil/, 'the pasted text went to the engine');
  const simResult = results.find((r) => r.name === 'simulate_item');
  assert.ok(simResult?.ok, JSON.stringify(simResult));
  checkNumbers(answer, results);
  // The engine says it is a downgrade in both ring slots (-13.8% / -27.6% DPS): the answer must not recommend the swap
  // and must quote one of those percentages.
  const data = simResult.data;
  const pcts = data.results.map((r) => Math.abs(r.primary?.pct ?? 0)).filter(Boolean);
  // Rounded to 0-2 decimals, with a decimal point or a comma (pt-BR): -13.8%, -13,78%, -14%.
  const quoted = pcts.some((p) => [0, 1, 2].some((d) => [p.toFixed(d), p.toFixed(d).replace('.', ',')].some((t) => answer.includes(t))));
  assert.ok(quoted, `answer quotes none of the engine DPS changes ${pcts.join(', ')}:\n${answer}`);
  assert.ok(!/\b(vale (muito )?a pena trocar|recomendo trocar|troque)\b/i.test(answer) || /n[ãa]o vale/i.test(answer), `answer recommends the downgrade:\n${answer}`);
  console.log(`    simulate_item: ${data.results.map((r) => `${r.slot} ${r.verdict} ${r.primary?.pct}%`).join(' | ')}\n    resposta: ${answer.split('\n').filter(Boolean)[0].slice(0, 200)}`);
});

await host.shutdown();
fs.rmSync(TMP, { recursive: true, force: true });
if (failed) {
  console.error(`\n${failed} teste(s) falharam, ${passed} OK`);
  process.exit(1);
}
console.log(`copiloto de ponta a ponta: ${passed} testes OK`);
