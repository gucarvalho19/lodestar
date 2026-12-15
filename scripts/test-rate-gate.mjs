// Usage: npm run test:rate-gate
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { TradeClient, TradeError, RateGate } = require('../main/src/trade/trade.cjs');

let errors = 0;
let checked = 0;
const realNow = Date.now;
let clock = 1_000_000;
Date.now = () => clock;
const test = async (name, fn) => {
  checked++;
  clock = 1_000_000;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
};

const fill = (gate, n) => {
  for (let i = 0; i < n; i++) gate.record();
};

function fakeClient() {
  const c = Object.create(TradeClient.prototype);
  c.log = () => {};
  c.cache = new Map();
  c.gates = {
    search: new RateGate([{ max: 5, period: 10 }, { max: 15, period: 60 }]),
    fetch: new RateGate([{ max: 12, period: 4 }, { max: 16, period: 12 }]),
    exchange: new RateGate([{ max: 5, period: 15 }, { max: 10, period: 90 }]),
  };
  c.calls = [];
  c.httpOrAnonymous = async (url, init) => {
    c.calls.push(init.gate);
    c.gates[init.gate].record();
    return { id: 'q', result: [], total: 0 };
  };
  return c;
}

await test('livre: não espera', () => {
  const g = new RateGate([{ max: 5, period: 10 }]);
  fill(g, 4);
  assert.equal(g.waitMs(), 0);
});

await test('cheio: espera até o pedido mais antigo sair da janela', () => {
  const g = new RateGate([{ max: 2, period: 10 }]);
  g.record();
  clock += 3000;
  g.record();
  assert.equal(g.waitMs(), 7000);
  clock += 7000;
  assert.equal(g.waitMs(), 0);
});

await test('peekMs dá a mesma resposta e não muda as listas', () => {
  const g = new RateGate([{ max: 2, period: 10 }, { max: 3, period: 60 }]);
  fill(g, 2);
  clock += 11_000;
  const before = g.rules.map((r) => r.hits.length);
  assert.equal(g.peekMs(), 0);
  assert.deepEqual(g.rules.map((r) => r.hits.length), before);
  g.record();
  assert.equal(g.peekMs(), 49_000);
  assert.equal(g.peekMs(), g.waitMs());
});

await test('sync: troca as regras pelas do site e soma os pedidos que ele contou', () => {
  const g = new RateGate([{ max: 99, period: 99 }]);
  g.sync(new Headers({ 'x-rate-limit-rules': 'Ip', 'x-rate-limit-ip': '3:10:60,10:60:300', 'x-rate-limit-ip-state': '3:10:0,1:60:0' }));
  assert.deepEqual(g.rules.map((r) => [r.max, r.period, r.hits.length]), [[3, 11, 3], [10, 61, 1]]);
  assert.equal(g.waitMs(), 11_000);
});

await test('sync: o mesmo limite guarda os pedidos já anotados', () => {
  const g = new RateGate([]);
  const h = new Headers({ 'x-rate-limit-rules': 'Ip', 'x-rate-limit-ip': '5:10:60', 'x-rate-limit-ip-state': '1:10:0' });
  g.sync(h);
  g.record();
  g.record();
  g.sync(h);
  assert.equal(g.rules[0].hits.length, 3);
});

await test('sync: restrito bloqueia pelo tempo pedido', () => {
  const g = new RateGate([{ max: 5, period: 10 }]);
  g.sync(new Headers({ 'x-rate-limit-rules': 'Ip,Account', 'x-rate-limit-ip': '5:10:60', 'x-rate-limit-ip-state': '6:10:60', 'x-rate-limit-account': '8:10:60', 'x-rate-limit-account-state': '1:10:0' }));
  assert.equal(g.rules.length, 2);
  assert.equal(g.waitMs(), 60_000);
  assert.equal(g.peekMs(), 60_000);
});

await test('sync sem cabeçalhos não muda nada', () => {
  const g = new RateGate([{ max: 5, period: 10 }]);
  g.sync(new Headers({}));
  assert.equal(g.rules[0].max, 5);
});

await test('busca: anúncios sem vaga recusam antes de gastar a busca', async () => {
  const c = fakeClient();
  fill(c.gates.fetch, 12);
  await assert.rejects(c.search('Standard', { q: 1 }), (err) => err instanceof TradeError && err.retry === 4);
  assert.equal(c.calls.length, 0);
  assert.equal(c.gates.search.rules[0].hits.length, 0, 'nenhuma vaga de busca usada');
});

await test('busca: limite de buscas cheio recusa na hora', async () => {
  const c = fakeClient();
  fill(c.gates.search, 5);
  await assert.rejects(c.search('Standard', { q: 1 }), (err) => err.retry === 10);
  assert.equal(c.calls.length, 0);
});

await test('busca: espera curta (< 1,5 s) segue normalmente', async () => {
  const c = fakeClient();
  fill(c.gates.fetch, 12);
  clock += 3000; // fetch window frees in 1 s
  await c.search('Standard', { q: 1 });
  assert.deepEqual(c.calls, ['search']);
});

await test('busca do upgrader não usa a checagem (espera própria)', async () => {
  const c = fakeClient();
  fill(c.gates.fetch, 12);
  await c.search('Standard', { q: 2 }, { maxWaitMs: 15_000 });
  assert.deepEqual(c.calls, ['search']);
});

await test('busca em cache não é recusada', async () => {
  const c = fakeClient();
  await c.search('Standard', { q: 3 });
  fill(c.gates.fetch, 12);
  await c.search('Standard', { q: 3 });
  assert.equal(c.calls.length, 1);
});

await test('troca: só olha o limite da troca', async () => {
  const c = fakeClient();
  fill(c.gates.fetch, 12);
  await c.exchange('Standard', { e: 1 });
  fill(c.gates.exchange, 4);
  await assert.rejects(c.exchange('Standard', { e: 2 }), (err) => err.retry === 15);
  assert.deepEqual(c.calls, ['exchange']);
});

await test('janela de verificação: só a página da checagem e as do Cloudflare', async () => {
  const { isSiteUrl } = require('../main/src/trade/trade-check-window.cjs');
  const ok = ['https://www.pathofexile.com/api/trade2/data/leagues', 'https://br.pathofexile.com/api/trade2/data/leagues?x=1', 'https://www.pathofexile.com/cdn-cgi/challenge-platform/h/b', 'https://challenges.cloudflare.com/turnstile/v0/x'];
  const no = ['http://www.pathofexile.com/api/trade2/data/leagues', 'https://www.pathofexile.com/login', 'https://www.pathofexile.com/trade2/search/poe2/Standard', 'https://pathofexile.com.attacker.io/api/trade2/data/leagues', 'https://evilpathofexile.com/api/trade2/data/leagues', 'not a url'];
  for (const u of ok) assert.equal(isSiteUrl(u), true, u);
  for (const u of no) assert.equal(isSiteUrl(u), false, u);
});

Date.now = realNow;
console.log(`${checked - errors}/${checked} ok`);
if (errors) process.exit(1);
