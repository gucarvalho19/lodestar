// The managed PoB2 copy (main/src/pob/pob-managed.cjs, docs/decisoes.md D36) from the command line, outside the app.
// It talks to GitHub for real: use a folder of your own, never the app's data folder.
//
//   node scripts/pob-managed.mjs install --dir <pasta>            baixa a versão publicada e faz o cálculo de teste
//   node scripts/pob-managed.mjs install --dir <pasta> --no-test  sem o cálculo de teste
//   node scripts/pob-managed.mjs check --dir <pasta>              só a versão publicada
//   node scripts/pob-managed.mjs status --dir <pasta>
//   node scripts/pob-managed.mjs rollback --dir <pasta>           volta para a versão anterior
//
// <pasta>/pob2/<versão> recebe os arquivos; <pasta>/pob-managed.json guarda o estado.
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createPobManager } = require('../main/src/pob/pob-managed.cjs');
const { createSmokeTest } = require('../main/src/pob/pob-managed-smoke.cjs');

const args = process.argv.slice(2);
const command = args[0] || 'help';
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : '';
};
const dir = flag('--dir');
if (command === 'help' || !dir) {
  console.log('Uso: node scripts/pob-managed.mjs <install|check|status|rollback> --dir <pasta> [--no-test]');
  process.exit(command === 'help' ? 0 : 1);
}
const root = path.resolve(dir);
const log = (msg, meta) => console.log(`  [log] ${msg}${meta ? ' ' + JSON.stringify(meta) : ''}`);
const manager = createPobManager({
  stateFile: path.join(root, 'pob-managed.json'),
  defaultBaseDir: path.join(root, 'pob2'),
  log,
  smokeTest: args.includes('--no-test') ? null : createSmokeTest({ workDir: path.join(root, 'smoke'), log }),
});

const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
if (command === 'install') {
  const t0 = Date.now();
  let shown = 0;
  manager.onChange((s) => {
    const j = s.job;
    if (!j || Date.now() - shown < 2000) return;
    shown = Date.now();
    console.log(`  ${j.phase} ${j.version || ''} ${j.filesDone}/${j.filesTotal} arquivos, ${mb(j.bytes)} baixados, ${j.reused} reaproveitados`);
  });
  const r = await manager.install();
  console.log(JSON.stringify({ ...r, seconds: Math.round((Date.now() - t0) / 1000) }, null, 2));
  if (!r.ok) process.exitCode = 1;
} else if (command === 'check') {
  await manager.checkLatest({ force: true });
} else if (command === 'rollback') {
  await manager.rollback();
} else if (command !== 'status') {
  console.log(`Comando desconhecido: ${command}`);
  process.exitCode = 1;
}
const s = manager.status();
console.log(JSON.stringify({ current: s.current, previous: s.previous, latest: s.latest, updateAvailable: s.updateAvailable, pending: s.pending, rejected: s.rejected, lastError: s.lastError, checkError: s.checkError }, null, 2));
await manager.dispose();
