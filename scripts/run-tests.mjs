// Runs every "test:*" script of package.json, one after the other, and sums up.
// Usage: npm test            (all)
//        npm test -- craft   (only the ones whose name contains "craft")
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const scripts = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts;
const filter = process.argv[2] || '';
// debug-items is a report on the player's own debug-itens.log, not a test: run it by name.
const SKIP = new Set(['test:debug-items']);
const names = Object.keys(scripts).filter((n) => n.startsWith('test:') && !SKIP.has(n) && n.includes(filter));

if (!names.length) {
  console.log(`Nenhum script de teste com "${filter}".`);
  process.exit(1);
}
const failed = [];
for (const name of names) {
  // Names come from package.json and are plain "test:xxx" words; one command string keeps the shell from re-joining args.
  if (!/^test:[\w-]+$/.test(name)) continue;
  const t0 = Date.now();
  const r = spawnSync(`npm run -s ${name}`, { cwd: ROOT, encoding: 'utf8', shell: true, timeout: 5 * 60 * 1000 });
  const ms = Date.now() - t0;
  if (r.status === 0) console.log(`ok   ${name} (${ms} ms)`);
  else {
    failed.push(name);
    console.log(`FAIL ${name} (${ms} ms)`);
    const out = `${r.stdout || ''}${r.stderr || ''}`.trim().split(/\r?\n/).slice(-8).join('\n    ');
    if (out) console.log('    ' + out);
  }
}
console.log(`\n${names.length - failed.length}/${names.length} scripts de teste passaram.`);
if (failed.length) {
  console.log('Falharam: ' + failed.join(', '));
  process.exit(1);
}
