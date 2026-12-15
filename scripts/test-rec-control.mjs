// Checks the recording mode (main/src/rec/, docs/decisoes.md D9): only exists in development with LODESTAR_REC_CONTROL=1;
// the local server's token, Host and browser checks; the fixed command list; the CLI (scripts/rec.mjs); and the lock that
// makes every input function of win32.cjs refuse while a remote command runs.
// Usage: npm run test:rec
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const { runRemote, guardInput, setLogger } = require('../main/src/app/input-guard.cjs');
const win32 = require('../main/src/app/win32.cjs');
const { INPUT_FUNCTIONS } = require('../main/src/app/win32.cjs');

// No Win32 in this process: win32.cjs keeps "no API" from its first call, so even a broken lock could never press a
// real key or move the focus during the test. The platform goes back right after (child processes need it).
const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
Object.defineProperty(process, 'platform', { ...realPlatform, value: 'test' });
const noWin32 = win32.foregroundInfo().available === false;
Object.defineProperty(process, 'platform', realPlatform);
if (!noWin32) throw new Error('win32.cjs carregou a API do Windows no teste');
const { recEnabled, startRecControl, stopRecControl, FILE_NAME } = require('../main/src/rec/rec-mode.cjs');
const { RecServer } = require('../main/src/rec/rec-server.cjs');
const { parseCommand } = require('../main/src/rec/rec-commands.cjs');

let errors = 0;
let checked = 0;
const test = async (name, fn) => {
  checked++;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
};

const refusals = [];
setLogger((msg, data) => refusals.push({ msg, ...data }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-rec-'));
const fakeApp = (isPackaged) => ({ isPackaged, getPath: () => tmp });
const quiet = () => undefined;

/** Request to the test server; returns status, headers and parsed body. */
function request(port, { method = 'POST', urlPath = '/cmd', host = `127.0.0.1:${port}`, token, body, headers = {}, raw } = {}) {
  return new Promise((resolve, reject) => {
    const data = raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : '';
    const h = { host, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers };
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: h, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => {
        let parsed = null;
        try {
          parsed = JSON.parse(text);
        } catch {
          /* empty body */
        }
        resolve({ status: res.statusCode, headers: res.headers, body: parsed });
      });
    });
    req.on('error', reject);
    req.end(data);
  });
}

function runCli(args, env) {
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(root, 'scripts/rec.mjs'), ...args], { env: { ...process.env, ...env }, cwd: root }, (err, stdout, stderr) => {
      resolve({ code: err ? err.code : 0, out: stdout + stderr });
    });
  });
}

/* ---------- Activation ---------- */

await test('só liga com LODESTAR_REC_CONTROL=1, app não empacotado e servidor de dev', () => {
  const dev = 'http://localhost:4300';
  assert.equal(recEnabled({ env: { LODESTAR_REC_CONTROL: '1' }, isPackaged: false, devUrl: dev }), true);
  assert.equal(recEnabled({ env: {}, isPackaged: false, devUrl: dev }), false, 'sem a variável');
  assert.equal(recEnabled({ env: { LODESTAR_REC_CONTROL: 'true' }, isPackaged: false, devUrl: dev }), false, 'variável diferente de 1');
  assert.equal(recEnabled({ env: { LODESTAR_REC_CONTROL: '1' }, isPackaged: true, devUrl: dev }), false, 'empacotado');
  assert.equal(recEnabled({ env: { LODESTAR_REC_CONTROL: '1' }, isPackaged: undefined, devUrl: dev }), false, 'sem saber se é empacotado');
  assert.equal(recEnabled({ env: { LODESTAR_REC_CONTROL: '1' }, isPackaged: false, devUrl: '' }), false, 'fora do modo dev');
});

await test('desativado: nenhuma porta e nenhum arquivo', async () => {
  const cases = [
    { env: {}, app: fakeApp(false), devUrl: 'http://localhost:4300' },
    { env: { LODESTAR_REC_CONTROL: '1' }, app: fakeApp(true), devUrl: 'http://localhost:4300' },
    { env: { LODESTAR_REC_CONTROL: '1' }, app: fakeApp(false), devUrl: '' },
  ];
  for (const c of cases) {
    let ran = false;
    const r = await startRecControl({ ...c, log: quiet, execute: () => ((ran = true), { ok: true }) });
    assert.equal(r, null);
    assert.equal(ran, false);
    assert.equal(fs.existsSync(path.join(tmp, FILE_NAME)), false, 'gravou o arquivo desativado');
  }
});

await test('main.cjs só carrega o modo com a variável', () => {
  const src = fs.readFileSync(path.join(root, 'main/src/main.cjs'), 'utf8');
  assert.match(src, /process\.env\.LODESTAR_REC_CONTROL === '1' \? require\('\.\/rec\/rec-mode\.cjs'\) : null/);
  assert.equal((src.match(/rec-mode\.cjs/g) || []).length, 1, 'outro require do modo em main.cjs');
});

/* ---------- Server (started the way main.cjs starts it, with a fake command runner) ---------- */

const executed = [];
const started = await startRecControl({
  env: { LODESTAR_REC_CONTROL: '1' },
  app: fakeApp(false),
  devUrl: 'http://localhost:4300',
  log: quiet,
  execute: (cmd) => {
    executed.push(cmd);
    if (cmd.target === 'tree' && cmd.action === 'show') return { ok: false, error: 'árvore: o PoE2 não está em primeiro plano' };
    return { ok: true, msg: `feito: ${cmd.action}${cmd.target ? ' ' + cmd.target : ''}` };
  },
});
const info = started ? JSON.parse(fs.readFileSync(started.file, 'utf8')) : {};
const PORT = info.port;
const TOKEN = info.token;

await test('ligado: arquivo com porta, token aleatório e pid; só em 127.0.0.1', async () => {
  assert.ok(started, 'não ligou');
  assert.equal(started.file, path.join(tmp, FILE_NAME));
  assert.ok(Number.isInteger(PORT) && PORT > 0);
  assert.match(TOKEN, /^[0-9a-f]{64}$/);
  assert.equal(info.pid, process.pid);
  assert.equal((await request(PORT, { token: TOKEN, body: { args: ['list'] } })).status, 200);
});

await test('sem token: 401 (e o comando não roda)', async () => {
  const before = executed.length;
  const r = await request(PORT, { body: { args: ['list'] } });
  assert.equal(r.status, 401);
  assert.equal((await request(PORT, { token: 'f'.repeat(64), body: { args: ['list'] } })).status, 401, 'token errado');
  assert.equal((await request(PORT, { token: TOKEN.slice(0, 32), body: { args: ['list'] } })).status, 401, 'token cortado');
  assert.equal((await request(PORT, { headers: { Authorization: TOKEN }, body: { args: ['list'] } })).status, 401, 'sem Bearer');
  assert.equal(executed.length, before);
});

await test('Host errado: recusado (anti DNS rebinding)', async () => {
  const before = executed.length;
  for (const host of [`evil.example:${PORT}`, `127.0.0.1:${PORT + 1}`, '127.0.0.1', `[::1]:${PORT}`]) {
    assert.equal((await request(PORT, { host, token: TOKEN, body: { args: ['list'] } })).status, 403, host);
  }
  assert.equal((await request(PORT, { host: `localhost:${PORT}`, token: TOKEN, body: { args: ['list'] } })).status, 200, 'localhost vale');
  assert.equal(executed.length, before + 1);
});

await test('sem CORS: pedido de navegador (Origin) recusado e nenhum Access-Control-*', async () => {
  const r = await request(PORT, { token: TOKEN, body: { args: ['list'] }, headers: { Origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
  const pre = await request(PORT, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
  assert.ok(pre.status >= 400, `preflight respondeu ${pre.status}`);
  for (const res of [r, pre, await request(PORT, { token: TOKEN, body: { args: ['list'] } })]) {
    assert.ok(!Object.keys(res.headers).some((h) => h.startsWith('access-control-')), 'cabeçalho CORS na resposta');
  }
});

await test('só POST /cmd com JSON pequeno', async () => {
  assert.equal((await request(PORT, { method: 'GET', token: TOKEN })).status, 405);
  assert.equal((await request(PORT, { urlPath: '/outra', token: TOKEN, body: { args: ['list'] } })).status, 404);
  assert.equal((await request(PORT, { token: TOKEN, raw: 'args=list', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status, 415);
  assert.equal((await request(PORT, { token: TOKEN, raw: '{nao json' })).status, 400);
  assert.equal((await request(PORT, { token: TOKEN, raw: JSON.stringify({ args: ['list'], pad: 'x'.repeat(8000) }) })).status, 413);
  assert.equal((await request(PORT, { token: TOKEN, body: { args: 'show tree' } })).status, 400, 'args não é lista');
  assert.equal((await request(PORT, { token: TOKEN, body: { args: ['show', 'x'.repeat(40)] } })).status, 400, 'palavra longa');
});

await test('comando desconhecido: erro claro (e nada roda)', async () => {
  const before = executed.length;
  for (const args of [['dance'], ['show', 'inventory'], ['tree', 'rotate'], ['main', 'loja'], ['show', 'tree', 'now']]) {
    const r = await request(PORT, { token: TOKEN, body: { args } });
    assert.equal(r.status, 400, args.join(' '));
    assert.equal(r.body.ok, false);
    assert.match(r.body.error, /desconhecid|não aceita/, args.join(' '));
  }
  const gems = await request(PORT, { token: TOKEN, body: { args: ['show', 'gems'] } });
  assert.equal(gems.status, 400);
  assert.match(gems.body.error, /omnikey/);
  assert.equal(executed.length, before);
});

await test('comando válido chega ao app; recusa do app volta como erro (409)', async () => {
  const r = await request(PORT, { token: TOKEN, body: { args: ['pin', 'layouts'] } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, msg: 'feito: pin layouts' });
  const no = await request(PORT, { token: TOKEN, body: { args: ['show', 'tree'] } });
  assert.equal(no.status, 409);
  assert.match(no.body.error, /primeiro plano/);
});

/* ---------- Commands ---------- */

await test('lista fixa de comandos (com apelidos em português)', () => {
  const cmd = (...a) => parseCommand(a).cmd;
  assert.deepEqual(cmd('show', 'tree'), { action: 'show', target: 'tree' });
  assert.deepEqual(cmd('tree', 'hide'), { action: 'hide', target: 'tree' });
  assert.deepEqual(cmd('Mostrar', 'Árvore'), { action: 'show', target: 'tree' });
  assert.deepEqual(cmd('pin', 'layouts'), { action: 'pin', target: 'layouts' });
  assert.deepEqual(cmd('main', 'campaign'), { action: 'go', target: 'main', page: 'campaign', route: 'campanha' });
  assert.deepEqual(cmd('main', 'sobre'), { action: 'go', target: 'main', page: 'about', route: 'configuracoes?s=about' });
  assert.deepEqual(cmd('main', 'craft'), { action: 'go', target: 'main', page: 'craft', route: 'ferramentas?tab=craft' });
  assert.deepEqual(cmd('tree', 'next'), { action: 'next', target: 'tree' });
  assert.deepEqual(cmd('list'), { action: 'status' });
  assert.deepEqual(cmd('status'), { action: 'status' });
  assert.equal(parseCommand(['show', 'price']).ok, false, 'preço só abre pelo Ctrl+D do jogador');
  assert.equal(parseCommand(['pin', 'stash']).ok, false);
  assert.equal(parseCommand(['main', 'javascript:alert(1)']).ok, false);
  assert.equal(parseCommand(['show', 'tree\u0000']).ok, false);
  assert.equal(parseCommand(['a', 'b', 'c', 'd', 'e']).ok, false);
});

await test('as ações remotas não chamam caminhos que mandam input, colam busca, mandam macro ou copiam item', () => {
  const src = fs.readFileSync(path.join(root, 'main/src/rec/rec-actions.cjs'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  for (const name of [...INPUT_FUNCTIONS, 'startPriceCheck', 'startCompareCheck', 'pasteSearch', 'sendChatCommand', 'onGemCopied', 'onUncutCopied', 'openRegexMenu', 'openMacroMenu', 'clipboard', 'keybd_event']) {
    assert.ok(!new RegExp(`\\b${name}\\b`).test(code), `rec-actions.cjs usa ${name}`);
  }
  for (const mod of ['chat.cjs', 'regex-menu.cjs', 'macro-menu.cjs', 'anoints', 'clipboard-watch.cjs', 'compare-window.cjs', 'escape-key.cjs', 'lootfilter']) {
    assert.ok(!code.includes(mod), `rec-actions.cjs carrega ${mod}`);
  }
});

/* ---------- Lock on the input functions ---------- */

await test('toda função do win32.cjs que manda tecla ou foco ao jogo está travada', () => {
  const src = fs.readFileSync(path.join(root, 'main/src/app/win32.cjs'), 'utf8');
  const bodies = new Map();
  for (const m of src.matchAll(/^function (\w+)\([^)]*\) \{\n([\s\S]*?)^\}/gm)) if (m[1] !== 'kb') bodies.set(m[1], m[2]);
  // Calls only: kb(a, ...) presses keys; a.SetForegroundWindow(...) moves the focus (load() just declares it).
  const sends = new Set([...bodies].filter(([, body]) => /\bkb\(a\b|\.SetForegroundWindow\(/.test(body)).map(([name]) => name));
  // A function that calls one of those sends input too (tapCtrlC is a private helper of the copy functions).
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, body] of bodies) {
      if (sends.has(name) || ![...sends].some((s) => new RegExp(`\\b${s}\\(`).test(body))) continue;
      sends.add(name);
      grew = true;
    }
  }
  // Private helpers cannot be called from outside: what matters is that every exported function reaching them is locked.
  const sendsInput = [...sends].filter((name) => typeof win32[name] === 'function');
  assert.ok(sends.has('tapCtrlC') && typeof win32.tapCtrlC === 'undefined', 'tapCtrlC deixou de ser auxiliar privado');
  assert.ok(sendsInput.length >= 7, `achou só ${sendsInput.join(', ')}`);
  for (const name of sendsInput) assert.ok(INPUT_FUNCTIONS.includes(name), `${name} manda input e não está travada`);
  for (const name of INPUT_FUNCTIONS) assert.equal(win32[name].inputGuarded, name, `${name} exportada sem a trava`);
});

await test('a trava recusa durante o comando remoto e em tudo que ele dispara, e deixa o jogador passar', async () => {
  let calls = 0;
  const fake = guardInput('fakeKey', () => ((calls += 1), true));
  assert.equal(fake(), true, 'fora do modo deve passar');
  assert.equal(calls, 1);
  refusals.length = 0;
  let later = null;
  const syncResult = runRemote('show tree', () => {
    later = new Promise((resolve) => setTimeout(() => resolve(fake()), 20));
    return fake();
  });
  assert.equal(syncResult, false, 'parte síncrona do comando');
  // A player key while the remote command's timer is still pending: not part of the command, passes.
  const player = await new Promise((resolve) => setImmediate(() => resolve(fake())));
  assert.equal(player, true, 'tecla do jogador durante o comando');
  assert.equal(await later, false, 'timer disparado pelo comando');
  const viaPromise = await runRemote('main hide', async () => {
    await sleep(5);
    return fake();
  });
  assert.equal(viaPromise, false, 'continuação async do comando');
  assert.equal(calls, 2, 'a função original rodou durante o comando');
  assert.equal(refusals.length, 3);
  assert.deepEqual(refusals[0], { msg: 'modo gravação: input ao jogo recusado', funcao: 'fakeKey', comando: 'show tree' });
});

await test('a trava bloqueia as funções reais do win32.cjs durante um comando remoto (pelo servidor)', async () => {
  refusals.length = 0;
  const results = {};
  const server = new RecServer({
    log: quiet,
    execute: async (cmd) => {
      // A misbehaving command trying every input path, right away and from a timer: all must refuse.
      results.sync = {
        sendKeyTap: win32.sendKeyTap(0x1b),
        sendCtrlTap: win32.sendCtrlTap(0x56),
        sendChatPaste: win32.sendChatPaste(''),
        sendItemCopy: win32.sendItemCopy(),
        copyItemForPrice: win32.copyItemForPrice('Ctrl+D'),
        copyItemAfterRelease: win32.copyItemAfterRelease('Ctrl+D'),
        focusGameWindow: win32.focusGameWindow(),
        restoreForeground: win32.restoreForeground({}),
      };
      results.timer = await new Promise((resolve) => setTimeout(() => resolve(win32.focusGameWindow()), 10));
      return { ok: true, msg: cmd.action };
    },
  });
  const port = await server.start();
  try {
    const r = await request(port, { token: server.token, body: { args: ['hide', 'main'] } });
    assert.equal(r.status, 200);
  } finally {
    server.stop();
  }
  assert.deepEqual(results.sync, Object.fromEntries(Object.keys(results.sync).map((k) => [k, false])));
  assert.equal(results.timer, false);
  const refused = new Set(refusals.map((x) => x.funcao));
  for (const name of INPUT_FUNCTIONS) assert.ok(refused.has(name), `${name} não registrou a recusa no log`);
  // Return values cannot tell (no Win32 here): the log shows the timer's call was refused too.
  assert.equal(refusals.filter((x) => x.funcao === 'focusGameWindow').length, 2, 'a chamada do timer do comando não foi recusada');
  assert.ok(refusals.every((x) => x.comando === 'hide main'));
  // After the command, the same functions are not refused (they only fail here because this process has no Win32).
  refusals.length = 0;
  win32.sendKeyTap(0x1b);
  win32.focusGameWindow();
  assert.equal(refusals.length, 0, 'recusou fora do comando remoto');
});

/* ---------- CLI ---------- */

await test('CLI: list e erro de comando', async () => {
  const env = { LODESTAR_REC_FILE: path.join(tmp, FILE_NAME) };
  const ok = await runCli(['list'], env);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /feito: status/);
  const bad = await runCli(['dance'], env);
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /erro: comando desconhecido/);
  const refused = await runCli(['show', 'tree'], env);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /primeiro plano/);
  const json = await runCli(['pin', 'tree', '--json'], env);
  assert.equal(json.code, 0);
  assert.deepEqual(JSON.parse(json.out), { ok: true, msg: 'feito: pin tree' });
  const help = await runCli(['help'], { LODESTAR_REC_FILE: path.join(tmp, 'nao-existe.json') });
  assert.equal(help.code, 0, 'help funciona sem o app');
  assert.match(help.out, /show\|hide\|toggle/);
});

await test('CLI: erro claro quando o app não está no modo', async () => {
  const none = await runCli(['list'], { LODESTAR_REC_FILE: path.join(tmp, 'nao-existe.json') });
  assert.equal(none.code, 2);
  assert.match(none.out, /não está no modo de gravação[\s\S]*LODESTAR_REC_CONTROL=1/);
  const stale = path.join(tmp, 'velho.json');
  fs.writeFileSync(stale, JSON.stringify({ port: PORT, token: TOKEN, pid: 2 ** 30 }));
  const old = await runCli(['list'], { LODESTAR_REC_FILE: stale });
  assert.equal(old.code, 2);
  assert.match(old.out, /já fechou/);
  const wrong = path.join(tmp, 'errado.json');
  fs.writeFileSync(wrong, JSON.stringify({ port: PORT, token: 'a'.repeat(64), pid: process.pid }));
  const denied = await runCli(['list'], { LODESTAR_REC_FILE: wrong });
  assert.equal(denied.code, 2);
  assert.match(denied.out, /token/);
});

await test('ao sair: porta fechada e arquivo apagado', async () => {
  stopRecControl();
  assert.equal(fs.existsSync(path.join(tmp, FILE_NAME)), false);
  await assert.rejects(request(PORT, { token: TOKEN, body: { args: ['list'] } }), /ECONNREFUSED/);
  const gone = await runCli(['list'], { LODESTAR_REC_FILE: path.join(tmp, FILE_NAME) });
  assert.equal(gone.code, 2);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(errors ? `\n${errors} de ${checked} verificações falharam.` : `OK: ${checked} verificações do modo de gravação.`);
process.exitCode = errors ? 1 : 0;
