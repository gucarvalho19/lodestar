// Usage: npm run test:live
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { LiveSearches, parseLink, readMessage, RUN_MS, WARN_MS, RETRY_MS, MAX_RETRIES, MAX_SEARCHES, MAX_FETCH_FAILS } = require('../main/src/trade/trade-live.cjs');

let checked = 0;
let errors = 0;
async function test(name, fn) {
  checked++;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
}

const flush = () => new Promise((r) => setImmediate(r));

function fakeClock() {
  let now = 1_000_000;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => now,
    timers: {
      set: (fn, ms) => {
        const id = ++seq;
        timers.set(id, { at: now + ms, fn });
        return id;
      },
      clear: (id) => timers.delete(id),
    },
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
        await flush();
      }
      now = end;
    },
  };
}

function setup({ signed = true, fetchNew, canSign } = {}) {
  const clock = fakeClock();
  const sockets = [];
  const found = [];
  const warned = [];
  const fetches = [];
  const live = new LiveSearches({
    openSocket: async (url) => {
      const s = {
        url,
        closed: false,
        close() {
          this.closed = true;
        },
      };
      sockets.push(s);
      return s;
    },
    fetchNew:
      fetchNew ??
      (async (_search, what) => {
        fetches.push(what);
        return (what.ids ?? ['b'.repeat(32)]).map((id) => ({ id, listing: {}, item: {} }));
      }),
    canSign: canSign ?? (async () => signed),
    onFound: (id, list) => found.push({ id, list }),
    onWarn: (id) => warned.push(id),
    now: clock.now,
    timers: clock.timers,
    jitter: () => 0,
  });
  return { live, clock, sockets, found, warned, fetches };
}

const ID = 'a'.repeat(32);

await test('link do site vira liga e busca', () => {
  assert.deepEqual(parseLink('https://www.pathofexile.com/trade2/search/poe2/Fate%20of%20the%20Vaal/Ab12Cd34Ef'), { league: 'Fate of the Vaal', searchId: 'Ab12Cd34Ef' });
  assert.deepEqual(parseLink('https://www.pathofexile.com/trade2/search/poe2/Standard/Ab12Cd34Ef/live'), { league: 'Standard', searchId: 'Ab12Cd34Ef' });
  assert.equal(parseLink('https://example.com/trade2/search/poe2/Standard/Ab12Cd34Ef'), null);
  assert.equal(parseLink('https://www.pathofexile.com/trade/search/Standard/Ab12Cd34Ef'), null);
  assert.equal(parseLink(''), null);
});

await test('link com a busca comprimida (PoB) vira consulta', () => {
  const inner = { status: { option: 'securable' }, stats: [{ type: 'weight', filters: [{ id: 'explicit.stat_124131830', value: { weight: 58.9 } }], value: { min: 1 } }], filters: { trade_filters: { filters: { price: { max: 5 } } } } };
  const packed = gzipSync(JSON.stringify(inner)).toString('base64url');
  assert.ok(packed.startsWith('H4sI') && packed.length > 200);
  const p = parseLink(`https://www.pathofexile.com/trade2/search/poe2/Standard/${packed}`);
  assert.deepEqual(p, { league: 'Standard', query: { query: inner, sort: { price: 'asc' } } });
  const full = { query: inner, sort: { 'statgroup.0': 'desc' } };
  assert.deepEqual(parseLink(`https://www.pathofexile.com/trade2/search/poe2/Standard?q=${encodeURIComponent(JSON.stringify(full))}`), { league: 'Standard', query: full });
  assert.equal(parseLink('https://www.pathofexile.com/trade2/search/poe2/Standard/H4sIlixo'), null);
  assert.equal(parseLink('https://www.pathofexile.com/trade2/search/poe2/Standard?q=nada'), null);
  assert.equal(parseLink('https://www.pathofexile.com/trade2/search/poe2/Standard'), null);
});

await test('mensagens do site', () => {
  assert.deepEqual(readMessage(JSON.stringify({ new: [ID, 'x'] })), { kind: 'ids', ids: [ID] });
  assert.equal(readMessage(JSON.stringify({ result: 'aaaa.bbbbbbbbbb.cccc' })).kind, 'token');
  assert.deepEqual(readMessage('{"auth":false}'), { kind: 'login' });
  assert.equal(readMessage('{"auth":true}'), null);
  assert.equal(readMessage('não é json'), null);
});

await test('sem login a busca fica pausada', async () => {
  const { live, sockets } = setup({ signed: false });
  await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  const [s] = live.list();
  assert.equal(s.status, 'paused');
  assert.equal(s.reason, 'login');
  assert.equal(sockets.length, 0);
});

await test('conecta, avisa aos 28 min e pausa aos 30', async () => {
  const { live, clock, sockets, warned } = setup();
  const id = await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef', name: 'Cajado' });
  assert.match(sockets[0].url, /^wss:\/\/www\.pathofexile\.com\/api\/trade2\/live\/poe2\/Standard\/Ab12Cd34Ef$/);
  sockets[0].onopen();
  assert.equal(live.list()[0].status, 'live');
  assert.equal(live.list()[0].expiresAt, clock.now() + RUN_MS);
  await clock.advance(RUN_MS - WARN_MS - 1);
  assert.deepEqual(warned, []);
  await clock.advance(1);
  assert.deepEqual(warned, [id]);
  await clock.advance(WARN_MS);
  const s = live.list()[0];
  assert.equal(s.status, 'paused');
  assert.equal(s.reason, 'time');
  assert.ok(sockets[0].closed);
});

await test('renovar devolve os 30 min (rodando ou pausada)', async () => {
  const { live, clock, sockets } = setup();
  const id = await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  sockets[0].onopen();
  await clock.advance(20 * 60 * 1000);
  await live.renew(id);
  assert.equal(live.list()[0].expiresAt, clock.now() + RUN_MS);
  assert.equal(sockets.length, 1);
  await clock.advance(RUN_MS);
  assert.equal(live.list()[0].status, 'paused');
  await live.renew(id);
  assert.equal(sockets.length, 2);
  assert.equal(live.list()[0].status, 'connecting');
});

await test(`no máximo ${MAX_SEARCHES} buscas e sem repetir`, async () => {
  const { live } = setup();
  for (let i = 0; i < MAX_SEARCHES; i++) await live.add({ league: 'Standard', searchId: 'Search' + i });
  await assert.rejects(live.add({ league: 'Standard', searchId: 'Outra1' }), { code: 'full' });
  live.remove(live.list()[0].id);
  await assert.rejects(live.add({ league: 'Standard', searchId: 'Search1' }), { code: 'duplicate' });
  await assert.rejects(live.add({ league: 'Standard', searchId: '../x' }), { code: 'invalid' });
});

await test('push com mais de 10 anúncios busca em lotes, sem perder o resto', async () => {
  const { live, sockets, found, fetches } = setup();
  await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  sockets[0].onopen();
  const ids = Array.from({ length: 23 }, (_, i) => i.toString(16).padStart(32, '0'));
  sockets[0].onmessage({ data: JSON.stringify({ new: ids }) });
  for (let i = 0; i < 5; i++) await flush();
  const asked = fetches.filter((f) => f.ids).map((f) => f.ids.length);
  assert.deepEqual(asked, [10, 10, 3]);
  assert.equal(found.reduce((n, f) => n + f.list.length, 0), 23);
});

await test('id longo do site (busca comprimida) abre a busca ao vivo', async () => {
  const { live, sockets } = setup();
  const longId = 'H4sIAAAAAAAAA' + 'x'.repeat(1200);
  await live.add({ league: 'Standard', searchId: longId });
  assert.equal(live.list()[0].status, 'connecting');
  assert.ok(sockets[0].url.endsWith('/Standard/' + longId));
});

await test('anúncio novo busca uma vez e não repete', async () => {
  const { live, sockets, found, fetches } = setup();
  await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  sockets[0].onopen();
  sockets[0].onmessage({ data: JSON.stringify({ new: [ID] }) });
  await flush();
  sockets[0].onmessage({ data: JSON.stringify({ new: [ID] }) });
  await flush();
  assert.equal(fetches.length, 1);
  assert.equal(found.length, 1);
  assert.equal(live.list()[0].found, 1);
  sockets[0].onmessage({ data: JSON.stringify({ result: 'aaaa.bbbbbbbbbb.cccc' }) });
  await flush();
  assert.deepEqual(fetches[1], { token: 'aaaa.bbbbbbbbbb.cccc' });
  assert.equal(found.length, 2);
});

await test('login recusado pausa a busca', async () => {
  const { live, sockets } = setup({
    fetchNew: async () => {
      throw Object.assign(new Error('401'), { authExpired: true });
    },
  });
  await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  sockets[0].onopen();
  sockets[0].onmessage({ data: JSON.stringify({ new: [ID] }) });
  await flush();
  assert.equal(live.list()[0].reason, 'login');
  assert.ok(sockets[0].closed);
});

await test('site dizendo "sem login" pausa a busca', async () => {
  const { live, sockets } = setup();
  await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  sockets[0].onopen();
  sockets[0].onmessage({ data: '{"auth":false}' });
  await flush();
  assert.equal(live.list()[0].status, 'paused');
  assert.equal(live.list()[0].reason, 'login');
});

await test('conexão caindo tenta de novo com espera e desiste', async () => {
  const { live, clock, sockets } = setup();
  await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  sockets[0].onclose({ code: 1006 });
  assert.equal(live.list()[0].status, 'retrying');
  await clock.advance(RETRY_MS[0] - 1);
  assert.equal(sockets.length, 1);
  await clock.advance(1);
  assert.equal(sockets.length, 2);
  for (let i = 1; i <= MAX_RETRIES; i++) {
    sockets[sockets.length - 1].onclose({ code: 1006 });
    await clock.advance(RETRY_MS[RETRY_MS.length - 1]);
  }
  const s = live.list()[0];
  assert.equal(s.status, 'paused');
  assert.equal(s.reason, 'failed');
  assert.equal(sockets.length, MAX_RETRIES + 1);
});

await test('jogo fechado pausa todas', async () => {
  const { live, sockets } = setup();
  await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  await live.add({ league: 'Standard', searchId: 'Gh56Ij78Kl' });
  live.pauseAll('game');
  assert.ok(live.list().every((s) => s.status === 'paused' && s.reason === 'game'));
  assert.ok(sockets.every((s) => s.closed));
});

await test('remover fecha a conexão', async () => {
  const { live, sockets } = setup();
  const id = await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  live.remove(id);
  assert.equal(live.list().length, 0);
  assert.ok(sockets[0].closed);
});

await test('erros seguidos do site pausam a busca; bloqueio pausa na hora', async () => {
  let n = 0;
  const { live, sockets } = setup({ fetchNew: async () => { n++; throw Object.assign(new Error('x'), { status: 500 }); } });
  await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  sockets[0].onopen();
  for (let i = 0; i < MAX_FETCH_FAILS; i++) {
    sockets[0].onmessage({ data: JSON.stringify({ new: [String(i).repeat(32)] }) });
    await flush();
  }
  assert.equal(n, MAX_FETCH_FAILS);
  assert.equal(live.list()[0].reason, 'failed');
  const b = setup({ fetchNew: async () => { throw Object.assign(new Error('x'), { status: 429 }); } });
  await b.live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  b.sockets[0].onopen();
  b.sockets[0].onmessage({ data: JSON.stringify({ new: [ID] }) });
  await flush();
  assert.equal(b.live.list()[0].reason, 'failed');
});

await test('o mesmo anúncio não é buscado duas vezes ao mesmo tempo', async () => {
  let release;
  const fetches = [];
  const { live, sockets } = setup({ fetchNew: (_s, what) => { fetches.push(what); return new Promise((r) => (release = r)); } });
  await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  sockets[0].onopen();
  sockets[0].onmessage({ data: JSON.stringify({ new: [ID] }) });
  sockets[0].onmessage({ data: JSON.stringify({ new: [ID] }) });
  await flush();
  assert.equal(fetches.length, 1);
  release([{ id: ID }]);
  await flush();
});

await test('pausar e renovar enquanto reconecta não deixa conexão sobrando', async () => {
  let gate;
  let slow = false;
  const { live, sockets, clock } = setup({ canSign: () => (slow ? new Promise((r) => (gate = r)) : Promise.resolve(true)) });
  const id = await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  sockets[0].onopen();
  slow = true;
  sockets[0].onclose({ code: 1006 });
  await clock.advance(RETRY_MS[0]);
  const oldGate = gate;
  live.pauseAll('game');
  slow = false;
  await live.renew(id);
  oldGate(true);
  await flush();
  assert.equal(sockets.length, 2);
  assert.equal(live.list()[0].status, 'connecting');
});

await test('se a conferência do login falhar, a busca pausa em vez de ficar presa', async () => {
  let broken = false;
  const { live, sockets, clock } = setup({ canSign: async () => {
    if (broken) throw new Error('cookie store');
    return true;
  } });
  await live.add({ league: 'Standard', searchId: 'Ab12Cd34Ef' });
  sockets[0].onopen();
  broken = true;
  sockets[0].onclose({ code: 1006 });
  await clock.advance(RETRY_MS[0] * 2);
  const [s] = live.list();
  assert.equal(s.status, 'paused');
  assert.equal(s.reason, 'failed');
});

console.log(errors ? `\n${errors} de ${checked} teste(s) falharam.` : `busca ao vivo: ${checked} testes OK`);
process.exit(errors ? 1 : 0);
