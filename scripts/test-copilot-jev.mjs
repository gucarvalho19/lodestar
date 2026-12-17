// Jev as the lab's decision provider (main/src/copilot/lab/jev.cjs), over a network that does not exist: what is sent,
// how the answers become a judgment, how the order changes, and what a failure leaves behind.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createJev, QUESTIONS, ROUTES, factorOf, stateFor } = require('../main/src/copilot/lab/jev.cjs');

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

const json = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body });
const answers = (fit, risk, mech) => ({
  model: 'jev-test',
  answers: {
    goal_fit: { type: 'score', score: fit, confidence: 0.8, probabilities: {} },
    upkeep_risk: { type: 'noul', noul: risk },
    mechanism_explains: { type: 'noul', noul: mech },
  },
  usage: { input_tokens: 400, output_tokens: 20 },
});
const experiment = () => ({
  id: 'exp-test000001',
  title: 'Mais dano',
  goal: 'mais dano sem perder defesa',
  objective: 'balanced',
  constraints: { min_damage_change_pct: null, min_defense_change_pct: null, allow_new_problems: false },
  baseline: { primary_dps: { value: 1000 }, ehp: 5000 },
  candidates: [
    { id: 'c1', title: 'Seguro', status: 'simulated', score: 10, primary: { pct: 20 }, defense: { pct: 0 }, hypothesis: { rationale: 'penetração' }, change_list: [{ text: 'Fork -> Elemental Penetration' }], deltas: [{ label: 'DPS', before: 1000, after: 1200, pct: 20, direction: 'better' }] },
    { id: 'c2', title: 'Arriscado', status: 'simulated', score: 14, primary: { pct: 28 }, defense: { pct: 0 }, hypothesis: { rationale: 'exige Glory' }, change_list: [{ text: 'Fork -> Suporte que gasta Glory' }], deltas: [] },
    { id: 'c3', title: 'Inválido', status: 'invalid', reasons: ['nó não existe'] },
  ],
});

await test('desligado ou sem chave: não chama a rede e não julga', async () => {
  let calls = 0;
  const fetchImpl = async () => (calls++, json(200, answers(3, 0, 1)));
  const off = createJev({ enabled: false, getKey: () => 'k', fetchImpl });
  assert.equal(off.active(), false);
  assert.equal(await off.judge(experiment()), null);
  const nokey = createJev({ enabled: true, getKey: () => '', fetchImpl });
  assert.equal(nokey.active(), false);
  assert.equal(nokey.status().reason, 'NO_KEY');
  assert.equal(await nokey.judge(experiment()), null);
  assert.equal(calls, 0);
});

await test('pedido: endereço e modelo de cada origem, chave só no cabeçalho, perguntas tipadas e estado sem arquivo de build', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => (seen.push({ url, init }), json(200, answers(3, 0.1, 0.9)));
  let route = 'typesafe';
  const jev = createJev({ enabled: true, getKey: () => 'segredo-123', settings: () => ({ route }), fetchImpl });
  const exp = experiment();
  const out = await jev.judge(exp);
  assert.equal(out.judged, 2, 'só os simulados');
  assert.equal(seen.length, 2);
  assert.equal(seen[0].url, 'https://api.typesafe.ai/v1/systemone');
  assert.equal(seen[0].init.headers.authorization, 'Bearer segredo-123');
  const body = JSON.parse(seen[0].init.body);
  assert.equal(body.model, ROUTES.typesafe.model);
  assert.deepEqual(Object.keys(body.questions), Object.keys(QUESTIONS));
  assert.equal(body.questions.goal_fit.type, 'score');
  assert.equal(body.questions.upkeep_risk.type, 'noul');
  assert.ok(!seen[0].init.body.includes('segredo-123'), 'a chave não vai no corpo');
  assert.ok(!/<PathOfBuilding|<\?xml/.test(seen[0].init.body), 'nenhum XML de build');
  assert.equal(body.state.goal, 'mais dano sem perder defesa');
  assert.equal(body.state.measured.damage_change_pct, 20);
  route = 'vercel';
  seen.length = 0;
  await jev.judge({ ...experiment() });
  assert.equal(seen[0].url, 'https://ai-gateway.vercel.sh/typesafe/v1/systemone');
  assert.equal(JSON.parse(seen[0].init.body).model, 'typesafe-ai/jev');
});

await test('julgamento: campos, marcado como opinião, e o fator que ele aplica', async () => {
  const byTitle = { Seguro: answers(3, 0.05, 0.9), Arriscado: answers(2, 0.9, 0.8) };
  const fetchImpl = async (_url, init) => json(200, byTitle[JSON.parse(init.body).state.candidate.title]);
  const jev = createJev({ enabled: true, getKey: () => 'k', fetchImpl });
  const exp = experiment();
  await jev.judge(exp);
  const [c1, c2, c3] = exp.candidates;
  assert.equal(c1.judgment.evidence, 'judgment');
  assert.equal(c1.judgment.provider, 'jev');
  assert.deepEqual(c1.judgment.goal_fit, { score: 3, max: 3, confidence: 0.8 });
  assert.equal(c2.judgment.upkeep_risk, 0.9);
  assert.equal(c3.judgment, undefined, 'inválido não é julgado');
  assert.ok(c1.judgment.factor > 0.95 && c2.judgment.factor < 0.6);
  // The measured score put c2 first (14 against 10); the judgment about upkeep turns the order around.
  assert.deepEqual(jev.rank([c1, c2]).map((c) => c.id), ['c1', 'c2']);
  // The numbers PoB2 measured are untouched.
  assert.equal(c2.score, 14);
  assert.equal(c2.primary.pct, 28);
  assert.equal(exp.decision.judged, 2);
  assert.equal(exp.decision.error, null);
  assert.equal(factorOf(null), 1, 'sem julgamento a ordem medida não muda');
});

await test('falha: chave recusada para na primeira, nada é inventado, e o erro fica registrado', async () => {
  let calls = 0;
  const fetchImpl = async () => (calls++, json(401, { message: 'Authentication failed', error_type: 'authentication_error' }));
  const jev = createJev({ enabled: true, getKey: () => 'ruim', fetchImpl, concurrency: 1 });
  const exp = experiment();
  const out = await jev.judge(exp);
  assert.equal(calls, 1);
  assert.equal(out.judged, 0);
  assert.equal(out.error.code, 'UNAUTHORIZED');
  assert.ok(exp.candidates.every((c) => !c.judgment));
  assert.equal(jev.status().last.ok, false);
  assert.deepEqual(jev.rank(exp.candidates.slice(0, 2)).map((c) => c.id), ['c2', 'c1'], 'sem julgamento vale a ordem medida');
});

await test('limite de requisições: tenta de novo e segue; erro no formato da Vercel é lido', async () => {
  let n = 0;
  const fetchImpl = async () => (++n === 1 ? json(429, {}, { 'retry-after': '0' }) : json(200, answers(2, 0.2, 0.7)));
  const jev = createJev({ enabled: true, getKey: () => 'k', fetchImpl, concurrency: 1 });
  const exp = experiment();
  exp.candidates = exp.candidates.slice(0, 1);
  const out = await jev.judge(exp);
  assert.equal(out.judged, 1);
  const vercel = createJev({ enabled: true, getKey: () => 'k', fetchImpl: async () => json(402, { error: { message: 'Insufficient credits', type: 'insufficient_funds' } }) });
  const t = await vercel.testKey();
  assert.deepEqual([t.ok, t.code], [false, 'NO_CREDITS']);
  assert.match(t.error, /Insufficient credits/);
});

await test('teste de chave e estado: uma pergunta mínima; a chave nunca aparece no estado', async () => {
  const seen = [];
  const jev = createJev({ enabled: true, getKey: () => 'salva', fetchImpl: async (url, init) => (seen.push(init), json(200, { model: 'jev-1.16.0', answers: { ping: { type: 'noul', noul: 0.9 } }, usage: { input_tokens: 90 } })) });
  assert.deepEqual(await jev.testKey({ key: 'digitada' }), { ok: true, model: 'jev-1.16.0' });
  assert.equal(seen[0].headers.authorization, 'Bearer digitada');
  const s = jev.status();
  assert.equal(s.enabled, true);
  assert.ok(!JSON.stringify(s).includes('salva'));
  assert.equal(s.usage.requests, 1);
  assert.equal(stateFor(experiment(), experiment().candidates[0]).candidate.changes[0], 'Fork -> Elemental Penetration');
});

console.log(`\n${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
