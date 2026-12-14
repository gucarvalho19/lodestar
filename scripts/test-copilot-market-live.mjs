// Usage: npm run test:copilot-market-live   (real network, optional; 3 requests to poe.ninja, nothing else)
// Checks that the live poe.ninja economy answers still have the shape the market layer reads.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMarket } = require('../main/src/copilot/market/market.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-market-live-'));
let requests = 0;
const market = createMarket({
  dataDir: dir,
  fetchImpl: (url, init) => {
    requests++;
    return fetch(url, init);
  },
});

let errors = 0;
try {
  const l = await market.listLeagues();
  assert.ok(l.suggested, 'a current league');
  const cur = await market.getPrices({ league: l.suggested, items: ['Divine Orb', 'Exalted Orb', 'Chaos Orb'] });
  assert.equal(cur.results[0].price, 1);
  assert.ok(cur.results[1].price > 0 && cur.results[1].price < 1, 'exalted cheaper than divine');
  for (const q of cur.results) assert.ok(q.as_of && q.source === 'poe.ninja');
  const u = await market.getPrices({ league: l.suggested, category: 'UniqueAccessories', limit: 3 });
  assert.ok(u.total > 10 && u.results[0].listings >= 0);
  assert.ok(requests <= 3, `requests: ${requests}`);
  console.log(`mercado ao vivo OK: liga ${l.suggested}, 1 ex = ${cur.results[1].price} div (${cur.results[1].as_of}), ${u.total} únicos de acessório; ${requests} pedidos`);
} catch (err) {
  errors++;
  console.error(`FALHOU: mercado ao vivo\n  ${err.stack || err.message}`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(errors ? 1 : 0);
