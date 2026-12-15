// Usage: npm run test:copilot-poe2db-live   (real network, optional; needs LODESTAR_FIRECRAWL_KEY, a Firecrawl key)
// Checks that Firecrawl still answers in the shape the copilot's PoE2DB lookup reads, and that poe2db.tw pages still
// have the parts the tools point at: the key check (0 credits), a gem page, a boss page (life and resistances), the
// same gem in Portuguese and a page that does not exist. SPENDS UP TO 4 CREDITS of the account (1 per page, the missing
// one included; fewer when LODESTAR_POE2DB_LIVE_DIR already has the pages). Without the key it warns and exits 0; with the service refusing it warns and exits 0 too: this is a
// check of the sites, not of the code. The key is read from the environment only and never printed.
// LODESTAR_POE2DB_LIVE_DIR keeps the data folder (cache) for inspection; by default a temporary one is removed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createPoe2db } = require('../main/src/copilot/knowledge/poe2db.cjs');

const key = (process.env.LODESTAR_FIRECRAWL_KEY || '').trim();
if (!key) {
  console.warn('AVISO: poe2db ao vivo pulado, LODESTAR_FIRECRAWL_KEY não definida (chave do Firecrawl do próprio jogador).');
  process.exit(0);
}

const keep = process.env.LODESTAR_POE2DB_LIVE_DIR;
const dir = keep ? path.resolve(keep) : fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-poe2db-live-'));
let requests = 0;
const db = createPoe2db({
  dataDir: dir,
  enabled: true,
  getKey: () => key,
  fetchImpl: (url, init) => {
    requests++;
    return fetch(url, init);
  },
});
const clean = (v) => JSON.stringify(v).split(key).join('***');

let errors = 0;
try {
  const t = await db.testKey();
  if (!t.ok) throw Object.assign(new Error(t.error || t.code), { code: t.code });
  assert.ok(t.remaining_credits === null || t.remaining_credits >= 0);
  console.log(`chave aceita: ${t.remaining_credits ?? '?'} créditos restantes de ${t.plan_credits ?? '?'}`);

  const gem = await db.getPage('Fireball', { maxChars: 1500 });
  assert.equal(gem.url, 'https://poe2db.tw/us/Fireball');
  assert.match(gem.title, /Fireball/);
  assert.ok(gem.text.length > 200 && gem.total_chars > 1000, 'the page has text');
  assert.doesNotMatch(gem.text, /!\[|\]\(https?:|<\/?(?:div|span|table|a)\b/i, 'no markup left in the text');
  assert.match(gem.read_by_app_at, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(gem.page_copy_at === null || /^\d{4}-\d{2}-\d{2}T/.test(gem.page_copy_at), 'the date of Firecrawl\'s copy, or null when it gave none');
  // With a kept data folder (LODESTAR_POE2DB_LIVE_DIR) the page may already be saved: then it must be free.
  assert.ok(gem.from_local_cache ? gem.credits_used === 0 : gem.credits_used >= 1);
  assert.ok(gem.sections.some((s) => /Level Effect/i.test(s.title)), `sections: ${gem.sections.map((s) => s.title).join(', ')}`);
  const again = await db.getPage('Fireball', { section: 'Level Effect', maxChars: 600 });
  assert.deepEqual([again.credits_used, again.from_local_cache], [0, true]);
  assert.match(again.text, /\|/, 'the level table came as rows');

  const boss = await db.getPage('The Arbiter of Ash', { find: 'Resistance', maxChars: 900 });
  assert.match(boss.text, /\[Resistance Fire\]\s*-?\d+%/, 'resistances with the element');
  assert.match(boss.text, /Life\n[\d,.]+%?/, 'life');
  assert.ok(db.search('Arbiter').results.some((r) => r.known_from === 'read' && r.saved));

  const pt = await db.getPage('Fireball', { lang: 'pt', maxChars: 400 });
  assert.equal(pt.url, 'https://poe2db.tw/pt/Fireball');
  assert.notEqual(pt.title, gem.title, 'the Portuguese page has the Portuguese name');

  await assert.rejects(db.getPage('Lodestar Test Page That Does Not Exist'), (e) => e.code === 'NOT_FOUND');
  await assert.rejects(db.getPage('Lodestar Test Page That Does Not Exist'), (e) => e.code === 'NOT_FOUND' && e.details.credits_used === 0);

  const u = db.status().usage;
  assert.ok(requests <= 5, `requests: ${requests}`);
  assert.ok(u.session_credits <= 6, `credits: ${u.session_credits}`);
  // The key is nowhere in what was written or returned.
  const files = fs.readdirSync(path.join(dir, 'copilot', 'poe2db'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
  for (const f of files) assert.ok(!fs.readFileSync(path.join(f.parentPath, f.name), 'utf8').includes(key), `key in ${f.name}`);
  assert.ok(!JSON.stringify([gem, again, boss, pt, db.status()]).includes(key));
  console.log(`poe2db ao vivo OK: "${gem.title}" (${gem.total_chars} caracteres, ${gem.sections.length} seções, cópia do Firecrawl de ${gem.page_copy_at ?? 'data não informada'}), "${boss.title}" e "${pt.title}" (pt); ${requests} pedidos, ${u.session_credits} créditos gastos, ${files.length} arquivos no cache`);
} catch (err) {
  if (['NETWORK', 'RATE_LIMITED', 'UPSTREAM_ERROR', 'TIMEOUT', 'AUTH', 'NO_CREDITS'].includes(err?.code)) {
    console.warn(`AVISO: poe2db ao vivo pulado, o serviço não atendeu (${err.code}: ${clean(err.message)}); ${requests} pedidos, ${db.status().usage.session_credits} créditos gastos`);
  } else {
    errors++;
    console.error(`FALHOU: poe2db ao vivo\n  ${clean(err.stack || err.message)}`);
  }
} finally {
  if (!keep) fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(errors ? 1 : 0);
