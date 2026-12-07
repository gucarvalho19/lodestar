/**
 * Generates renderer/public/data/gem-names-pt.json (English gem name → official Portuguese name) for the gems overlay,
 * from the poe2db.tw gem lists in English (/us/) and Portuguese (/pt/): both link each gem to the same page (slug), so
 * the names are joined by it. One request at a time, with a pause, so the site is not overloaded.
 *
 * Usage: node dataParser/import-gem-names-pt.mjs [--html <folder with us_<Page>.html and pt_<Page>.html>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { USER_AGENT } from './user-agent.mjs';

const PAGES = ['Skill_Gems', 'Support_Gems', 'Spirit_Gems', 'Lineage_Supports'];
const UA = { 'User-Agent': USER_AGENT };
// From the script's own folder, so running it from another folder still writes into the app's data.
const OUT = path.resolve(import.meta.dirname, '..', 'renderer/public/data/gem-names-pt.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const htmlArg = process.argv.indexOf('--html');
const localDir = htmlArg > 0 ? process.argv[htmlArg + 1] : '';

const decode = (s) =>
  s
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

async function page(lang, name) {
  if (localDir) {
    const file = path.join(localDir, `${lang}_${name}.html`);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  }
  const res = await fetch(`https://poe2db.tw/${lang}/${name}`, { headers: UA });
  await sleep(700);
  return res.ok ? res.text() : null;
}

/** slug → name, from the gem links (`<a class="gem_green" ... href="/us/Ice_Shot">Ice Shot</a>`, or class "gemitem"). */
function gemLinks(html, lang) {
  const out = new Map();
  const re = new RegExp(`<a class="(?:gem_(?:red|green|blue|white)|gemitem)[^"]*"[^>]*href="/${lang}/([^"#?]+)">([^<]{2,80})</a>`, 'g');
  for (const m of html.matchAll(re)) {
    const name = decode(m[2]);
    // "[DNT-UNUSED] ..." are unused gems left in the game files.
    if (name && !name.startsWith('[') && !out.has(m[1])) out.set(m[1], name);
  }
  return out;
}

const gems = {};
for (const name of PAGES) {
  const [us, pt] = [await page('us', name), await page('pt', name)];
  if (!us || !pt) {
    console.warn('falhou', name);
    continue;
  }
  const en = gemLinks(us, 'us');
  const ptNames = gemLinks(pt, 'pt');
  let n = 0;
  for (const [slug, enName] of en) {
    const ptName = ptNames.get(slug);
    if (ptName && !gems[enName]) {
      gems[enName] = ptName;
      n++;
    }
  }
  console.log(name, n, 'gemas');
}

const sorted = Object.fromEntries(Object.entries(gems).sort(([a], [b]) => a.localeCompare(b)));
const out = {
  _source: 'Nomes das gemas em português extraídos de poe2db.tw (/us/ e /pt/), que por sua vez vêm dos dados do jogo.',
  gems: sorted,
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
console.log('total', Object.keys(sorted).length, '→', path.relative(process.cwd(), OUT));
