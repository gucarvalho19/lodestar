// Usage: npm run check:i18n
// Checks the interface texts (ui/src): the same keys and parameters in pt-BR and en, no Portuguese left in the
// English text, and every key written in the code has a text. Keys built from parts are not checked.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const src = path.join(root, 'ui/src');
const load = (rel) => import(pathToFileURL(path.join(src, rel)).href);
let errors = 0;
const fail = (msg) => {
  errors++;
  console.log('ERRO: ' + msg);
};

const prefixed = (dict, prefix) => Object.fromEntries(Object.entries(dict).map(([k, v]) => [prefix + k, v]));
// Same assembly as ui/src/i18n/i18n.tsx: legacy keys, lab screens under `lab.`, the shell's keys, then each feature.
const legacyPt = (await load('i18n/legacy/pt-BR.ts')).PT_BR;
const legacyEn = (await load('i18n/legacy/en.ts')).EN;
const lab = await load('i18n/legacy/lab-text.ts');
const shell = await load('i18n/ui-text.ts');
const sources = [
  { name: 'i18n/legacy', pt: legacyPt, en: legacyEn },
  { name: 'i18n/legacy/lab-text.ts', pt: prefixed(lab.LAB_PT, 'lab.'), en: prefixed(lab.LAB_EN, 'lab.') },
  { name: 'i18n/ui-text.ts', pt: shell.UI_PT, en: shell.UI_EN },
];
for (const feature of fs.readdirSync(path.join(src, 'features'))) {
  if (!fs.existsSync(path.join(src, 'features', feature, 'text.ts'))) continue;
  const m = await load(`features/${feature}/text.ts`);
  sources.push({ name: `features/${feature}/text.ts`, pt: prefixed(m.PT, feature + '.'), en: prefixed(m.EN, feature + '.') });
}

const params = (v) => [...String(v).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const accent = /[ãõçáéíóúâêôà]/i;
// Written in the other language on purpose (the button that switches to it).
const OTHER_LANGUAGE = new Set(['ui.lang.toggle']);
const all = {};
for (const { name, pt, en } of sources) {
  for (const k of Object.keys(pt)) if (!(k in en)) fail(`chave só em português: ${k} (${name})`);
  for (const k of Object.keys(en)) if (!(k in pt)) fail(`chave só em inglês: ${k} (${name})`);
  for (const [k, v] of Object.entries(pt)) if (k in en && params(v) !== params(en[k])) fail(`parâmetros diferentes em ${k} (${name}): ${params(v)} x ${params(en[k])}`);
  for (const [k, v] of Object.entries(en)) if (accent.test(v) && !OTHER_LANGUAGE.has(k)) fail(`texto com cara de português no inglês: ${k} (${name}) = ${String(v).slice(0, 60)}`);
  Object.assign(all, pt);
  console.log(`${name}: ${Object.keys(pt).length} chaves`);
}

const codeFiles = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'legacy' ? [] : codeFiles(p);
    return /\.(ts|tsx)$/.test(e.name) && !/^(text|ui-text)\.ts$/.test(e.name) ? [p] : [];
  });
let used = 0;
for (const f of codeFiles(src)) {
  const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(/\bt(n?)\(\s*'([a-zA-Z][\w-]*(?:\.[\w-]+)+)'\s*[,)]/g)) {
    used++;
    if (!(m[2] in all)) fail(`chave usada no código e sem texto: ${m[2]} (${path.relative(root, f)})`);
  }
}
console.log(`código: ${used} usos de chaves conferidos`);

console.log(errors ? `\n${errors} problema(s).` : '\nTudo certo nos dois idiomas.');
process.exit(errors ? 1 : 0);
