// Usage: npm run test:copilot-patches-live   (real network, optional; 6 requests: 3 to poe2wiki.net, 1 to the Steam
// news feed, 2 to raw.githubusercontent.com; nothing else)
// Checks that the live sources still answer in the shape the knowledge-base services read (docs/decisoes.md D34): the
// list of game versions with their dates, the newest patch note, the publisher's announcements and the newest PoB2
// published. It prints versions, dates and counts only, never the text of a note. Without network (or with a site
// refusing) it warns and exits 0: this is a check of the sites, not of the code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createWiki } = require('../main/src/copilot/knowledge/wiki.cjs');
const { createPatches, compareGameVersions } = require('../main/src/copilot/knowledge/patches.cjs');
const { createPobRelease } = require('../main/src/copilot/knowledge/pob-release.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-patches-live-'));
const requests = {};
const fetchImpl = (url, init) => {
  const host = new URL(url).hostname;
  requests[host] = (requests[host] || 0) + 1;
  return fetch(url, init);
};
const wiki = createWiki({ dataDir: dir, fetchImpl });
const patches = createPatches({ dataDir: dir, wiki, fetchImpl, keepLatest: 1 });
const pobRelease = createPobRelease({ dataDir: dir, fetchImpl });
const total = () => Object.values(requests).reduce((a, b) => a + b, 0);
const skipped = (what, code, message) => console.warn(`AVISO: ${what} ao vivo pulado, o site não respondeu (${code}${message ? `: ${message}` : ''})`);

let errors = 0;
try {
  const r = await patches.refresh();
  if (!r.ok) {
    if (!['NETWORK', 'RATE_LIMITED', 'UPSTREAM_ERROR', 'TIMEOUT'].includes(r.error?.code)) throw new Error(`refresh: ${r.error?.code} ${r.error?.message}`);
    skipped('notas de patch', r.error.code, r.error.message);
  } else {
    const list = await patches.list({ limit: 50 });
    assert.ok(list.total >= 10, `the wiki lists game versions (${list.total})`);
    for (const p of list.patches) {
      assert.match(p.version, /^\d+\.\d+(\.\d+){0,2}[a-z]?$/);
      assert.ok(p.url.startsWith('https://www.poe2wiki.net/wiki/Version_'), p.url);
      assert.match(p.last_revised, /^\d{4}-\d{2}-\d{2}T/);
    }
    for (let i = 1; i < list.patches.length; i++) assert.equal(compareGameVersions(list.patches[i - 1].version, list.patches[i].version), 1, 'newest first');
    const dated = list.patches.filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.release_date || '')).length;
    assert.ok(dated >= list.patches.length * 0.8, `most versions have a release date (${dated}/${list.patches.length})`);
    assert.match(list.latest.release_date || '', /^\d{4}-\d{2}-\d{2}$/, 'the newest patch has a release date');
    assert.deepEqual(r.downloaded, [list.latest.version], 'only the newest note was downloaded');
    const note = await patches.getNotes('latest', { maxChars: 600 });
    assert.ok(note.total_chars > 40 && note.text.length > 20, 'the newest note has text');
    assert.doesNotMatch(note.text, /<\/?(?:div|span|p|table|a|ul|li)\b/i, 'no markup left in the text');
    assert.equal(note.license, 'CC BY-NC-SA 3.0');
    assert.equal(requests['www.poe2wiki.net'], 3, `wiki requests: ${requests['www.poe2wiki.net']}`);
    const news = patches.snapshot().announcements;
    console.log(
      `notas de patch ao vivo OK: ${list.total} patches, o mais novo é ${list.latest.version} de ${list.latest.release_date} (${list.latest.url}); ` +
        `${dated}/${list.patches.length} dos 50 mais novos com data; nota de ${note.version}: ${note.total_chars} caracteres, ${note.sections.length} seções, revisão ${note.revision_id}`,
    );
    if (news.last_error) skipped('anúncios da Steam', news.last_error.code);
    else {
      assert.ok(news.items.length > 0, 'the Steam feed has announcements');
      assert.ok(news.items.every((n) => n.title && /^\d{4}-\d{2}-\d{2}T/.test(n.date || '')), 'title and date in every announcement');
      console.log(`anúncios da Steam ao vivo OK: ${news.items.length} anúncios, o mais novo de ${news.items[0].date.slice(0, 10)}, ${news.items.filter((n) => n.url).length} com link aceito`);
    }
  }
  const pob = await pobRelease.check();
  if (pob.last_error) skipped('PoB2 publicado', pob.last_error.code);
  else {
    assert.match(pob.version, /^\d+\.\d+\.\d+$/);
    assert.match(pob.date || '', /^\d{4}-\d{2}-\d{2}$/, 'the changelog dates the published version');
    const changes = pobRelease.changesSince('0.0.1', { maxLines: 3 });
    assert.ok(changes.length >= 1 && changes[0].version === pob.version && changes[0].total_lines > 0, 'the changelog has the entry of the published version');
    assert.equal(requests['raw.githubusercontent.com'], 2);
    console.log(`PoB2 publicado ao vivo OK: ${pob.version} de ${pob.date} (${pob.url}); ${changes.length} versões no início do changelog, ${changes[0].total_lines} linhas na mais nova`);
  }
  assert.ok(total() <= 6, `requests: ${JSON.stringify(requests)}`);
  console.log(`pedidos: ${JSON.stringify(requests)}`);
} catch (err) {
  errors++;
  console.error(`FALHOU: base de conhecimento ao vivo\n  ${err.stack || err.message}\n  pedidos: ${JSON.stringify(requests)}`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(errors ? 1 : 0);
