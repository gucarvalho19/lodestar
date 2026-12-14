// Usage: npm run test:copilot-wiki-live   (real network, optional; 3 requests to poe2wiki.net, nothing else)
// Checks that the live wiki API still answers in the shape the copilot's wiki lookup reads: search, the current
// revision of a page with its date, and the rendered text. Without network (or with the site refusing) it warns and
// exits 0: this is a check of the site, not of the code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createWiki } = require('../main/src/copilot/knowledge/wiki.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-wiki-live-'));
let requests = 0;
const wiki = createWiki({
  dataDir: dir,
  fetchImpl: (url, init) => {
    requests++;
    return fetch(url, init);
  },
});

let errors = 0;
try {
  const s = await wiki.search('Infusion', { limit: 3 });
  assert.ok(s.results.length > 0, 'the search found pages');
  for (const r of s.results) {
    assert.ok(r.title && r.url.startsWith('https://www.poe2wiki.net/wiki/'));
    assert.match(r.last_revised, /^\d{4}-\d{2}-\d{2}T/);
    assert.doesNotMatch(r.excerpt, /<[a-z]/i, 'no markup left in the excerpt');
  }
  const p = await wiki.getPage(s.results[0].title, { maxChars: 1200 });
  assert.ok(p.text.length > 100, 'the page has text');
  assert.doesNotMatch(p.text, /<\/?(?:div|span|p|table|a)\b/i, 'no markup left in the text');
  assert.match(p.last_revised, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(p.as_of, p.last_revised);
  assert.ok(p.revision_id > 0 && p.url.startsWith('https://www.poe2wiki.net/wiki/'));
  assert.equal(p.license, 'CC BY-NC-SA 3.0');
  assert.ok(Array.isArray(p.sections));
  const again = await wiki.getPage(s.results[0].title, { maxChars: 300 });
  assert.equal(again.revision_id, p.revision_id);
  assert.ok(requests <= 3, `requests: ${requests}`);
  console.log(`wiki ao vivo OK: "${p.title}" (${p.url}), revisão ${p.revision_id} de ${p.last_revised}, ${p.total_chars} caracteres, ${p.sections.length} seções; ${requests} pedidos`);
} catch (err) {
  if (['NETWORK', 'RATE_LIMITED', 'UPSTREAM_ERROR', 'TIMEOUT'].includes(err?.code)) {
    console.warn(`AVISO: wiki ao vivo pulado, o site não respondeu (${err.code}: ${err.message}); ${requests} pedidos`);
  } else {
    errors++;
    console.error(`FALHOU: wiki ao vivo\n  ${err.stack || err.message}`);
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(errors ? 1 : 0);
