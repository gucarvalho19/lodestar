// Recording mode CLI (docs/decisoes.md D9): sends display commands to the app running in development with
// LODESTAR_REC_CONTROL=1 (main/src/rec/). Nothing it sends reaches the game: it only shows, hides and pins the app's windows.
// Usage: node scripts/rec.mjs <command...> [--json]      e.g. node scripts/rec.mjs list | show tree | pin layouts | main campaign
// Exit code: 0 done, 1 refused by the app (game not in front, unknown command...), 2 app not in the recording mode.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { HELP } = require('../main/src/rec/rec-commands.cjs');
const { FILE_NAME } = require('../main/src/rec/rec-mode.cjs');

const root = path.resolve(import.meta.dirname, '..');
const TIMEOUT_MS = 15000;
const START_HINT = 'Suba o app com: LODESTAR_REC_CONTROL=1 npm run dev (veja CLAUDE.md, "Modo de gravação").';

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const args = argv.filter((a) => a !== '--json');

/** Ends with a message: thrown up to main() so the output is written before the process ends (no process.exit). */
class Done {
  constructor(text, code) {
    this.text = text;
    this.code = code;
  }
}
function out(text, code) {
  throw new Done(text, code);
}

/** Where the running app wrote port and token: its data folder (Electron's userData), as the app computes it. */
function controlFile() {
  if (process.env.LODESTAR_REC_FILE) return process.env.LODESTAR_REC_FILE;
  if (process.env.GDE_USER_DATA) return path.join(process.env.GDE_USER_DATA, FILE_NAME);
  // In development Electron names the folder after package.json's productName, else its name.
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, pkg.productName || pkg.name, FILE_NAME);
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function readControl() {
  const file = controlFile();
  let info;
  try {
    info = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    out(`O app não está no modo de gravação (não achei ${file}).\n${START_HINT}`, 2);
  }
  if (!Number.isInteger(info?.port) || typeof info?.token !== 'string') out(`Arquivo do modo de gravação inválido: ${file}`, 2);
  if (Number.isInteger(info.pid) && !alive(info.pid)) out(`O app que gravou ${file} já fechou (arquivo velho).\n${START_HINT}`, 2);
  return info;
}

function send(info, cmdArgs) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ args: cmdArgs });
    const req = http.request(
      { host: '127.0.0.1', port: info.port, method: 'POST', path: '/cmd', timeout: TIMEOUT_MS, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Authorization: `Bearer ${info.token}` } },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (text += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(text) });
          } catch {
            resolve({ status: res.statusCode, body: { ok: false, error: `resposta inesperada (HTTP ${res.statusCode})` } });
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('o app não respondeu a tempo')));
    req.on('error', reject);
    req.end(body);
  });
}

async function main() {
  if (!args.length || ['help', 'ajuda', '-h', '--help'].includes(args[0])) out(HELP, 0);
  const info = readControl();
  let res;
  try {
    res = await send(info, args);
  } catch (err) {
    out(err.code === 'ECONNREFUSED' ? `O app não responde em 127.0.0.1:${info.port} (fechou?).\n${START_HINT}` : `Falha ao falar com o app: ${err.message}`, 2);
  }
  const code = res.body.ok ? 0 : res.status === 401 ? 2 : 1;
  if (asJson) out(JSON.stringify(res.body, null, 2), code);
  out(res.body.ok ? res.body.msg || 'ok' : `erro: ${res.body.error || `HTTP ${res.status}`}`, code);
}

try {
  await main();
} catch (err) {
  if (!(err instanceof Done)) throw err;
  (err.code && !asJson ? console.error : console.log)(err.text);
  process.exitCode = err.code;
}
