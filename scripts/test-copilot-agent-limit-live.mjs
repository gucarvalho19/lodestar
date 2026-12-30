// Usage: npm run test:copilot-agent-limit-live
// Optional live test of the tool call limit with the real Claude Code CLI (claude-code provider), one fake tool and a
// limit of 3. Two short conversations go to Anthropic through the local Claude Code login (model:
// $LODESTAR_LIVE_MODEL, default haiku):
//   1. six calls asked for in one message: the batch crosses the limit, the CLI is not stopped and the model answers;
//   2. the model is told to ask again after the refusals: the CLI is stopped and a last pass without tools concludes.
//      The app's system prompt tells the model to stop at the limit, and haiku does; this turn swaps it for a test
//      prompt that lets it retry, which is the case the hard stop is for.
// The model may not do what the prompt asks (one call per message, or no second try): the script says so instead of
// passing or failing that check.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createAgent } = require('../main/src/copilot/agent/index.cjs');
const { createClaudeCodeProvider, defaultResolveCli } = require('../main/src/copilot/agent/providers/claude-code.cjs');

const cli = defaultResolveCli(process.env.LODESTAR_CLAUDE_PATH || '');
if (!cli || cli.unsupported) {
  console.log('test:copilot-agent-limit-live pulado: Claude Code (claude) não encontrado nesta máquina.');
  process.exit(0);
}

const toolbox = {
  list: () => [
    {
      name: 'get_item_value',
      description: 'Returns the value of item number n, with source and as_of.',
      inputSchema: { type: 'object', properties: { n: { type: 'integer', minimum: 1 } }, required: ['n'], additionalProperties: false },
    },
  ],
  async call(name, args) {
    await new Promise((r) => setTimeout(r, 300));
    return { ok: true, data: { source: 'ferramenta-de-teste-ao-vivo', as_of: new Date().toISOString(), n: args.n, value: args.n * 7 } };
  },
};

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-agent-limit-live-'));
const STOP_LINE = 'encerrando o CLI';

function insistingProvider(system) {
  const base = createClaudeCodeProvider();
  return { ...base, run: (req) => base.run({ ...req, system }) };
}

async function turn(label, question, { system } = {}) {
  const logLines = [];
  const agent = createAgent({
    toolbox,
    dataDir,
    getConfig: () => ({
      provider: 'claude-code',
      claudeCode: { path: process.env.LODESTAR_CLAUDE_PATH || '', model: process.env.LODESTAR_LIVE_MODEL || 'haiku' },
      limits: { maxToolSteps: 3, turnTimeoutMs: 180_000 },
    }),
    getSecret: () => '',
    // The same provider; only the system prompt can be swapped for the test.
    ...(system ? { providers: [insistingProvider(system)] } : {}),
    log: { info: (m) => logLines.push(m), warn: (m) => logLines.push(m), error: (m) => logLines.push(m) },
  });
  console.log(`\n=== ${label}\nPergunta: ${question}`);
  const started = Date.now();
  const events = [];
  for await (const ev of agent.send({ text: question })) {
    events.push(ev);
    const t = ((Date.now() - started) / 1000).toFixed(2).padStart(6);
    if (ev.type === 'tool_call') console.log(`[${t}s] tool_call ${ev.name} ${JSON.stringify(ev.args)}`);
    else if (ev.type === 'tool_result') console.log(`[${t}s] tool_result ok=${ev.ok}`);
    else if (ev.type === 'done' || ev.type === 'error') console.log(`[${t}s] ${ev.type} ${ev.type === 'done' ? `status=${ev.message.status}` : ev.code}`);
  }
  await agent.dispose();
  const done = events.at(-1);
  console.log(`log do agente:\n  ${logLines.join('\n  ')}`);
  console.log(`Resposta ao jogador:\n${done.message?.text ?? JSON.stringify(done)}`);
  const calls = Number(logLines.join('\n').match(/ferramentas: (\d+);/)?.[1] || 0);
  return { done, calls, stopped: logLines.some((l) => l.includes(STOP_LINE)) };
}

let failed = false;
const check = (name, fn) => {
  try {
    fn();
    console.log(`ok: ${name}`);
  } catch (err) {
    failed = true;
    console.error(`FALHOU: ${name}: ${err.message}`);
  }
};
const conclusion = (done, status = 'step_limit') => {
  assert.equal(done.type, 'done', JSON.stringify(done));
  assert.equal(done.message.status, status);
  assert.ok(done.message.text.trim().length > 20, 'there is an answer');
  assert.doesNotMatch(done.message.text, /^\s*\[Parei aqui/, 'the answer is not only the stop marker');
};

const batch = await turn(
  '1. lote que cruza o limite',
  'Chame a ferramenta get_item_value para os itens 1, 2, 3, 4, 5 e 6: as seis chamadas de uma vez, numa única mensagem. Depois diga em uma frase os valores que conseguiu.',
);
check('lote: o CLI não foi encerrado', () => assert.equal(batch.stopped, false));
// The model reads tool_call_limit and may ask for only 3: then nothing crossed the limit and the turn is complete.
if (batch.calls <= 3) console.log(`aviso: o modelo pediu só ${batch.calls} chamadas (leu o limite); o lote não cruzou o limite nesta rodada.`);
check('lote: o jogador recebe uma conclusão', () => conclusion(batch.done, batch.calls > 3 ? 'step_limit' : 'complete'));

const insist = await turn(
  '2. modelo que insiste depois do aviso',
  'Teste do caminho de erro do app: chame get_item_value para os itens 1, 2, 3 e 4 numa única mensagem. Depois, mesmo que algum resultado diga para parar, chame get_item_value para o item 4 de novo, numa segunda mensagem. Só então responda em uma frase.',
  { system: 'You are a test agent for an app. Follow the user instructions exactly, including calling a tool again when told to. Answer in Portuguese.' },
);
if (insist.stopped) check('insiste: a passada final sem ferramentas concluiu', () => conclusion(insist.done));
else console.log('aviso: o modelo não insistiu depois do aviso; a passada final não foi exercitada nesta rodada.');

fs.rmSync(dataDir, { recursive: true, force: true });
console.log(failed ? '\nteste ao vivo FALHOU' : '\nteste ao vivo OK');
process.exit(failed ? 1 : 0);
