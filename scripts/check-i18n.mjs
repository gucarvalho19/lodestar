// Usage: npm run check:i18n
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
let errors = 0;
const fail = (msg) => {
  errors++;
  console.log('ERRO: ' + msg);
};

const dict = (file) => {
  const s = fs.readFileSync(path.join(root, 'renderer/src/web/i18n', file), 'utf8');
  const out = new Map();
  for (const m of s.matchAll(/^\s*'([^']+)':\s*(.*?),?\s*$/gm)) out.set(m[1], m[2]);
  return out;
};
const pt = dict('pt-BR.ts');
const en = dict('en.ts');
for (const k of pt.keys()) if (!en.has(k)) fail(`chave só em português: ${k}`);
for (const k of en.keys()) if (!pt.has(k)) fail(`chave só em inglês: ${k}`);
const params = (v) => [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
for (const [k, v] of pt) if (en.has(k) && params(v) !== params(en.get(k))) fail(`parâmetros diferentes em ${k}: ${params(v)} x ${params(en.get(k))}`);
const accent = /[ãõçáéíóúâêôà]/i;
for (const [k, v] of en) if (accent.test(v)) fail(`texto com cara de português no inglês: ${k} = ${v.slice(0, 60)}`);
console.log(`dicionários: ${pt.size} chaves em português, ${en.size} em inglês`);

// Keys built from parts are not checked.
const webDir = path.join(root, 'renderer/src/web');
const codeFiles = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return codeFiles(p);
    return /\.(ts|html)$/.test(e.name) && !/^(pt-BR|en)\.ts$/.test(e.name) && !/generated/.test(e.name) ? [p] : [];
  });
// A feature folder may keep its own texts in a `<name>-i18n.ts` with `const PT = {...}` and `const EN = {...}`
// (none today). Its keys count for the files of that folder and get the same checks.
const localDicts = [];
for (const f of codeFiles(webDir).filter((p) => /-i18n\.ts$/.test(p))) {
  const s = fs.readFileSync(f, 'utf8');
  const block = (name) => {
    const at = s.search(new RegExp(`^const ${name}\\b[^=]*=\\s*\\{`, 'm'));
    if (at < 0) return null;
    const body = s.slice(at, s.indexOf('\n};', at));
    return new Map([...body.matchAll(/^\s*'([^']+)':\s*(.*?),?\s*$/gm)].map((m) => [m[1], m[2]]));
  };
  const lpt = block('PT');
  const len = block('EN');
  if (!lpt || !len) continue;
  const rel = path.relative(root, f);
  for (const k of lpt.keys()) if (!len.has(k)) fail(`chave só em português: ${k} (${rel})`);
  for (const k of len.keys()) if (!lpt.has(k)) fail(`chave só em inglês: ${k} (${rel})`);
  for (const [k, v] of lpt) if (len.has(k) && params(v) !== params(len.get(k))) fail(`parâmetros diferentes em ${k} (${rel}): ${params(v)} x ${params(len.get(k))}`);
  for (const [k, v] of len) if (accent.test(v)) fail(`texto com cara de português no inglês: ${k} (${rel}) = ${v.slice(0, 60)}`);
  localDicts.push({ dir: path.dirname(f) + path.sep, keys: lpt });
  console.log(`dicionário local: ${rel}, ${lpt.size} chaves`);
}
const localKeys = (f) => localDicts.filter((d) => f.startsWith(d.dir)).map((d) => d.keys);

let usedKeys = 0;
for (const f of codeFiles(webDir)) {
  const s = fs.readFileSync(f, 'utf8');
  const keys = [...s.matchAll(/'([a-zA-Z][\w-]*(?:\.[\w-]+)+)'\s*\|\s*t\b/g), ...s.matchAll(/\bt\(\s*'([a-zA-Z][\w-]*(?:\.[\w-]+)+)'\s*[,)]/g)].map((m) => m[1]);
  const local = localKeys(f);
  for (const k of keys) {
    usedKeys++;
    if (!pt.has(k) && !local.some((d) => d.has(k))) fail(`chave usada no código e sem texto: ${k} (${path.relative(root, f)})`);
  }
}
console.log(`código: ${usedKeys} usos de chaves conferidos`);

console.log(errors ? `\n${errors} problema(s).` : '\nTudo certo nos dois idiomas.');
process.exit(errors ? 1 : 0);
