// Usage: LODESTAR_FIRECRAWL_KEY=<key> npm run test:copilot-forum-live   (real network, optional)
// Checks the real path of the official forum as a source of patch notes (docs/decisoes.md D37): the app's own code asks
// Firecrawl, with the player's key, for the list of the patch-notes forum of pathofexile2.com and for the newest note,
// and reads them in the shape `knowledge/forum.cjs` expects. SPENDS UP TO 2 CREDITS of the account (1 per page).
// Every request goes to api.firecrawl.dev: the script fails if anything is asked to another host. It prints versions,
// dates and counts only, never the text of a note. Without the key it warns and exits 0. When Firecrawl or the site
// refuses, or the page comes in another shape, it says which and exits 1: nothing is retried or worked around.
// The key is read from the environment only and never printed.
// LODESTAR_FORUM_LIVE_DIR keeps the data folder (state and the saved note) for inspection; by default a temporary one is removed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createForum, HOST, LIST_URL } = require('../main/src/copilot/knowledge/forum.cjs');
const { createPatches, compareGameVersions } = require('../main/src/copilot/knowledge/patches.cjs');

const key = (process.env.LODESTAR_FIRECRAWL_KEY || '').trim();
if (!key) {
  console.warn('AVISO: fórum ao vivo pulado, LODESTAR_FIRECRAWL_KEY não definida (chave do Firecrawl do próprio jogador).');
  process.exit(0);
}

const keep = process.env.LODESTAR_FORUM_LIVE_DIR;
const dir = keep ? path.resolve(keep) : fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-forum-live-'));
const requests = {};
const asked = [];
const fetchImpl = (url, init) => {
  const host = new URL(url).hostname;
  requests[host] = (requests[host] || 0) + 1;
  try {
    const body = init?.body ? JSON.parse(init.body) : null;
    if (body?.url) asked.push(body.url);
  } catch {
    // not a JSON body: nothing to record
  }
  return fetch(url, init);
};
const forum = createForum({ dataDir: dir, fetchImpl, enabled: true, getKey: () => key });
// No wiki and no announcements here: only the forum is under test, so only Firecrawl is asked.
const patches = createPatches({ dataDir: dir, wiki: null, forum, fetchImpl, announcements: false });

let errors = 0;
try {
  const list = await forum.ensureList({ refresh: true });
  const st = forum.status();
  if (!list.posts.length) throw new Error(`a lista não foi lida: ${st.last_error?.code || '?'} ${st.last_error?.reason || ''} (pausa até ${st.blocked_until || 'nenhuma'}: ${st.blocked_reason || '-'})`);
  assert.ok(list.posts.length >= 5, `the forum lists patch notes (${list.posts.length})`);
  for (const p of list.posts) {
    assert.match(String(p.id), /^\d+$/);
    assert.equal(p.url, `https://${HOST}/community/post/${p.id}`);
    assert.ok(p.version && p.title, `version and title in every post (${p.id})`);
  }
  const dated = list.posts.filter((p) => /^\d{4}-\d{2}-\d{2}/.test(p.date || '')).length;
  assert.ok(dated >= list.posts.length * 0.8, `most posts have a date (${dated}/${list.posts.length})`);

  const all = await patches.list({ limit: 50 });
  for (let i = 1; i < all.patches.length; i++) assert.equal(compareGameVersions(all.patches[i - 1].version, all.patches[i].version), 1, 'newest first');
  assert.ok(all.patches.every((p) => p.source === 'forum'), 'every entry says it came from the forum');

  const note = await patches.getNotes('latest', { maxChars: 600 });
  assert.equal(note.source_id, 'forum', 'the note says it came from the forum');
  assert.ok(note.total_chars > 40 && note.text.length > 20, 'the newest note has text');
  assert.doesNotMatch(note.text, /<\/?(?:div|span|p|table|a|ul|li|h\d)\b/i, 'no markup left in the text');
  assert.doesNotMatch(JSON.stringify(fs.readdirSync(dir, { recursive: true })), /fc-/, 'no key in a file name');
  for (const f of fs.readdirSync(dir, { recursive: true })) {
    const full = path.join(dir, String(f));
    if (fs.statSync(full).isFile()) assert.ok(!fs.readFileSync(full, 'utf8').includes(key), `the key is not on disk (${f})`);
  }

  const hosts = Object.keys(requests);
  assert.deepEqual(hosts, ['api.firecrawl.dev'], `only Firecrawl is asked: ${JSON.stringify(requests)}`);
  assert.equal(asked[0], LIST_URL);
  assert.ok(asked.every((u) => u === LIST_URL || /^https:\/\/pathofexile2\.com\/community\/post\/\d+$/.test(u)), `only the list and post pages: ${asked.join(', ')}`);
  const usage = forum.status().usage;
  assert.ok(usage.day_credits <= 2, `credits spent: ${usage.day_credits}`);
  console.log(
    `fórum ao vivo OK: ${list.posts.length} notas na lista (${dated} com data), a mais nova é ${all.latest.version} de ${all.latest.release_date} (${all.latest.url}); ` +
      `nota de ${note.version}: ${note.total_chars} caracteres, ${note.sections.length} seções; créditos gastos: ${usage.day_credits}; páginas pedidas: ${asked.length}`,
  );
  console.log(`pedidos: ${JSON.stringify(requests)}`);
} catch (err) {
  errors++;
  const st = forum.status();
  console.error(
    `FALHOU: fórum oficial ao vivo\n  ${err.stack || err.message}\n  pedidos: ${JSON.stringify(requests)}\n  páginas pedidas: ${asked.join(', ') || 'nenhuma'}\n` +
      `  último erro: ${st.last_error?.code || '-'} ${st.last_error?.reason || ''}; pausa: ${st.blocked_reason || 'nenhuma'}; créditos gastos: ${st.usage.day_credits}`,
  );
} finally {
  if (!keep) fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(errors ? 1 : 0);
