// Terminal chat with the copilot agent, for testing.
//
//   node scripts/copilot-chat.mjs                               (real tools, provider: auto)
//   node scripts/copilot-chat.mjs --provider claude-code --model sonnet --build scripts/fixtures/copilot/builds/ranger-deadeye.xml
//   node scripts/copilot-chat.mjs --once-file pergunta.txt      (question from a file, e.g. with an item pasted)
//   node scripts/copilot-chat.mjs --fake-tools                  (fictitious tools, no PoB2)
//   node scripts/copilot-chat.mjs --fake-tools --provider claude-code --model haiku
//   node scripts/copilot-chat.mjs --fake-tools --provider anthropic        (ANTHROPIC_API_KEY)
//   node scripts/copilot-chat.mjs --fake-tools --provider openai-compatible --base-url http://localhost:11434/v1 --model qwen3
//   node scripts/copilot-chat.mjs --fake-tools --once "qual meu dps?" --overlay
//   node scripts/copilot-chat.mjs --providers | --test claude-code | --list
//
// Options: --provider <id>, --model <name>, --base-url <url>, --fake-tools,
// --data-dir <dir> (or LODESTAR_COPILOT_DATA), --pob <PoB2 folder> (or
// LODESTAR_POB_PATH), --build <file.xml|code|link|build id> (imported or loaded
// before the chat), --conversation <id>, --overlay, --lang <code>, --once <text>,
// --once-file <file>, --yes / --no (answer confirmations without asking), --tool-log <file> (JSON lines: each tool
// call with its full result, to check the answer's numbers),
// --providers, --test <provider>, --list, --help.
// The real tools are the app's toolbox (createCopilot: PoB2 engine, knowledge,
// market with poe.ninja and GGG's official exchange).
// Keys come from the environment: ANTHROPIC_API_KEY, OPENAI_API_KEY.
// In the chat: Ctrl+C cancels the answer being written; /nova starts a new
// conversation; /sair (or Ctrl+C at the prompt) exits.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const { createAgent, createFakeToolbox } = require('../main/src/copilot/agent/index.cjs');

const argv = process.argv.slice(2);
const opts = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) continue;
  const key = a.slice(2);
  const takesValue = ['provider', 'model', 'base-url', 'data-dir', 'conversation', 'lang', 'once', 'once-file', 'test', 'pob', 'build', 'tool-log'].includes(key);
  opts[key] = takesValue ? argv[++i] : true;
}
if (opts.help) {
  const text = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n');
  console.log(text.slice(0, text.findIndex((l) => l.startsWith('import'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(0);
}

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = (s) => c('2', s);
const red = (s) => c('31', s);
const green = (s) => c('32', s);
const yellow = (s) => c('33', s);
const cyan = (s) => c('36', s);

const dataDir = opts['data-dir'] || process.env.LODESTAR_COPILOT_DATA || path.join(os.tmpdir(), 'lodestar-copilot-chat');
fs.mkdirSync(dataDir, { recursive: true });

const providerId = opts.provider || 'auto';
const config = { provider: providerId, claudeCode: {}, anthropic: {}, openaiCompatible: {} };
if (opts.model) {
  if (providerId === 'anthropic') config.anthropic.model = opts.model;
  else if (providerId === 'openai-compatible') config.openaiCompatible.model = opts.model;
  else config.claudeCode.model = opts.model;
}
if (opts['base-url']) config.openaiCompatible.baseUrl = opts['base-url'];
if (process.env.LODESTAR_CLAUDE_PATH) config.claudeCode.path = process.env.LODESTAR_CLAUDE_PATH;

const secrets = {
  'anthropic.apiKey': process.env.ANTHROPIC_API_KEY || '',
  'openai-compatible.apiKey': process.env.LODESTAR_OPENAI_API_KEY || process.env.OPENAI_API_KEY || '',
};

let copilot = null;
async function loadToolbox() {
  if (opts['fake-tools']) return createFakeToolbox();
  // The real toolbox: the same createCopilot the app uses (main/src/copilot/index.cjs), with Node's fetch and the
  // official exchange client created without Electron.
  const { createCopilot } = require(path.join(here, '..', 'main', 'src', 'copilot', 'index.cjs'));
  const { createCurrencyExchange } = require(path.join(here, '..', 'main', 'src', 'economy', 'currency-exchange.cjs'));
  const debug = process.env.LODESTAR_CHAT_DEBUG ? (msg, meta) => console.error(dim(`[copilot] ${msg} ${meta ? JSON.stringify(meta) : ''}`)) : () => {};
  copilot = createCopilot({
    dataDir,
    pobPath: opts.pob || process.env.LODESTAR_POB_PATH || undefined,
    log: debug,
    cx: () => (cxClient ??= createCurrencyExchange({ userDataDir: dataDir, log: debug })),
  });
  if (opts.build) {
    const ref = String(opts.build);
    const file = fs.existsSync(ref) && fs.statSync(ref).isFile() ? ref : null;
    const res = file
      ? await copilot.toolbox.call('import_build', { input: fs.readFileSync(file, 'utf8'), activate: true })
      : /^[a-z0-9-]+$/.test(ref)
        ? await copilot.toolbox.call('load_build', { build: ref })
        : await copilot.toolbox.call('import_build', { input: ref, activate: true });
    if (!res.ok) {
      console.error(red(`[build] ${res.code}: ${res.error}`));
      await copilot.shutdown();
      process.exit(1);
    }
    const b = res.data.build || res.data.summary || {};
    console.log(dim(`[build ativa: ${b.name || b.id || ref}]`));
  }
  return copilot.toolbox;
}
let cxClient = null;

/** Exits after stopping the agent and the PoB2 process. */
async function quit(code) {
  try {
    await agent?.dispose();
  } catch {
    /* ignore */
  }
  try {
    await copilot?.shutdown();
  } catch {
    /* ignore */
  }
  process.exit(code);
}

const logLines = [];
const agent = createAgent({
  toolbox: await loadToolbox(),
  dataDir,
  getConfig: () => config,
  getSecret: (name) => secrets[name] || '',
  log: { info: (m) => logLines.push(m), warn: (m) => process.env.LODESTAR_CHAT_DEBUG && console.error(dim(m)), error: (m) => console.error(red(m)) },
});

if (opts.providers) {
  for (const p of await agent.providers()) {
    console.log(`${p.default ? '*' : ' '} ${p.id.padEnd(18)} ${p.ready ? green('pronto') : red(`não: ${p.reason}`)}${p.model ? dim(`  modelo: ${p.model}`) : ''}`);
    console.log(dim(`    ${p.egress}`));
  }
  await quit(0);
}
if (opts.test) {
  console.log(await agent.testProvider(opts.test));
  await quit(0);
}
if (opts.list) {
  for (const conv of await agent.listConversations()) console.log(`${conv.id}  ${dim(conv.updatedAt)}  ${conv.messageCount} msgs  ${conv.title}`);
  await quit(0);
}

const context = { ...(opts.overlay ? { mode: 'overlay' } : {}), ...(opts.lang ? { language: opts.lang } : {}) };
let conversationId = opts.conversation || null;
let running = null;

const interactive = !!process.stdin.isTTY;
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: interactive });
// Lines are queued so piped input (tests, scripts) is not lost while a turn runs.
const pending = [];
let waiter = null;
let inputClosed = false;
rl.on('line', (l) => (waiter ? (waiter(l), (waiter = null)) : pending.push(l)));
rl.on('close', () => {
  inputClosed = true;
  if (waiter) waiter(null), (waiter = null);
});
function ask(q) {
  if (inputClosed) process.stdout.write(q);
  else {
    rl.setPrompt(q);
    rl.prompt();
  }
  const echo = (l) => {
    if (!interactive && l !== null) process.stdout.write(`${l}\n`);
    return l;
  };
  if (pending.length) return Promise.resolve(echo(pending.shift()));
  if (inputClosed) return Promise.resolve(echo(null));
  return new Promise((resolve) => (waiter = (l) => resolve(echo(l))));
}
function onInterrupt() {
  if (running) {
    process.stdout.write(yellow('\n[cancelando...]\n'));
    agent.cancel(running);
  } else {
    rl.close();
    quit(0);
  }
}
rl.on('SIGINT', onInterrupt);
process.on('SIGINT', onInterrupt);

async function turn(text) {
  const it = agent.send({ conversationId, text, context });
  conversationId = it.conversationId;
  running = conversationId;
  let atLineStart = true;
  const write = (s) => {
    if (atLineStart) s = s.replace(/^\n+/, '');
    if (!s) return;
    process.stdout.write(s);
    atLineStart = s.endsWith('\n');
  };
  const line = (s) => {
    if (!atLineStart) process.stdout.write('\n');
    process.stdout.write(`${s}\n`);
    atLineStart = true;
  };
  let ok = true;
  const toolArgs = new Map();
  try {
    for await (const ev of it) {
      switch (ev.type) {
        case 'start':
          line(dim(`[${ev.provider}${ev.model ? ` · ${ev.model}` : ''} · conversa ${ev.conversationId}]`));
          break;
        case 'text_delta':
          write(ev.text);
          break;
        case 'tool_call':
          line(cyan(`  → ${ev.name} ${JSON.stringify(ev.args)}`));
          toolArgs.set(ev.id, ev.args);
          break;
        case 'tool_result':
          line((ev.ok ? green : red)(`  ${ev.ok ? '✓' : '✗'} ${ev.name} (${ev.durationMs} ms): ${ev.summary}`));
          // --tool-log: every call with its full result, to check the numbers of the answer against the tools.
          if (opts['tool-log']) fs.appendFileSync(opts['tool-log'], `${JSON.stringify({ name: ev.name, args: toolArgs.get(ev.id) ?? null, ok: ev.ok, code: ev.code, data: ev.data })}\n`);
          break;
        case 'confirm_request': {
          line(yellow(`  ? O copiloto quer: ${ev.summary}`));
          let yes;
          if (opts.yes) yes = true;
          else if (opts.no) yes = false;
          else yes = /^(s|sim|y|yes)$/i.test(((await ask(yellow('    Confirmar? [s/N] '))) || '').trim());
          line(yellow(`    ${yes ? 'confirmado' : 'recusado'}`));
          agent.confirm(ev.id, yes);
          break;
        }
        case 'done': {
          const u = ev.usage ? Object.entries(ev.usage).map(([k, v]) => `${k}=${v}`).join(' ') : '';
          line(dim(`[${ev.message.status} · ${ev.message.durationMs} ms${u ? ` · ${u}` : ''}]`));
          break;
        }
        case 'error':
          ok = false;
          line(red(`[erro ${ev.code}] ${ev.message}`));
          break;
        default:
          line(dim(JSON.stringify(ev)));
      }
    }
  } finally {
    running = null;
  }
  return ok;
}

if (opts.once || opts['once-file']) {
  const ok = await turn(opts.once || fs.readFileSync(opts['once-file'], 'utf8'));
  rl.close();
  await quit(ok ? 0 : 1);
}

const providers = await agent.providers();
const chosen = providers.find((p) => (providerId === 'auto' ? p.default : p.id === providerId));
console.log(dim(`Lodestar Copilot · terminal · dados em ${dataDir}`));
console.log(dim(`Provedor: ${chosen ? `${chosen.id} (${chosen.ready ? 'pronto' : `não pronto: ${chosen.reason}`})` : 'nenhum'} · ferramentas: ${opts['fake-tools'] ? 'FICTÍCIAS' : 'reais'}`));
console.log(dim('Ctrl+C cancela a resposta; /nova começa outra conversa; /sair encerra.\n'));
for (;;) {
  const input = await ask(c('1', 'você> '));
  if (input === null) break;
  const text = input.trim();
  if (!text) continue;
  if (text === '/sair' || text === '/exit') break;
  if (text === '/nova') {
    conversationId = null;
    console.log(dim('[nova conversa]'));
    continue;
  }
  await turn(text);
  console.log();
}
rl.close();
await quit(0);
