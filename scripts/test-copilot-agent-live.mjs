// Usage: npm run test:copilot-agent-live
// Optional live test: runs the real Claude Code CLI installed on this machine
// (claude-code provider) with two fake tools and checks, end to end, that the
// model calls the tools over the loopback MCP bridge and uses their results
// in the answer. It sends one short conversation to Anthropic through the
// local Claude Code login. Model: $LODESTAR_LIVE_MODEL (default haiku).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createAgent } = require('../main/src/copilot/agent/index.cjs');
const { defaultResolveCli } = require('../main/src/copilot/agent/providers/claude-code.cjs');

const cli = defaultResolveCli(process.env.LODESTAR_CLAUDE_PATH || '');
if (!cli || cli.unsupported) {
  console.log('test:copilot-agent-live pulado: Claude Code (claude) não encontrado nesta máquina.');
  process.exit(0);
}

const DPS = 73519.42;
const PRICE = { min: 17, max: 23, currency: 'exalted' };
const toolCalls = [];
const toolbox = {
  list: () => [
    {
      name: 'get_build_dps',
      description: "Computes the damage per second of the player's loaded build with the engine. Returns dps, skill, source and as_of.",
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'get_item_price',
      description: 'Returns the aggregated market price of a named item, with source and as_of.',
      inputSchema: { type: 'object', properties: { name: { type: 'string', minLength: 1 } }, required: ['name'], additionalProperties: false },
    },
  ],
  async call(name, args) {
    toolCalls.push({ name, args });
    const as_of = new Date().toISOString();
    if (name === 'get_build_dps') return { ok: true, data: { source: 'motor-de-teste-ao-vivo', as_of, skill: 'Spark', dps: DPS } };
    if (name === 'get_item_price') return { ok: true, data: { source: 'mercado-de-teste-ao-vivo', as_of, name: args.name, price: PRICE } };
    return { ok: false, code: 'UNKNOWN_TOOL', error: name };
  },
};

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-agent-live-'));
const logLines = [];
const agent = createAgent({
  toolbox,
  dataDir,
  getConfig: () => ({
    provider: 'claude-code',
    claudeCode: { path: process.env.LODESTAR_CLAUDE_PATH || '', model: process.env.LODESTAR_LIVE_MODEL || 'haiku' },
    limits: { turnTimeoutMs: 180_000 },
  }),
  getSecret: () => '',
  log: { info: (m) => logLines.push(m), warn: (m) => logLines.push(m), error: (m) => logLines.push(m) },
});

console.log(`CLI: ${cli.command}`);
const question = 'Quanto de DPS a minha build faz agora? E quanto custa um Ruby Ring no mercado?';
console.log(`Pergunta: ${question}\n`);
const started = Date.now();
const events = [];
let streamed = '';
for await (const ev of agent.send({ text: question })) {
  events.push(ev);
  const t = ((Date.now() - started) / 1000).toFixed(1).padStart(5);
  if (ev.type === 'text_delta') {
    streamed += ev.text;
    continue;
  }
  if (streamed) {
    console.log(`[${t}s] texto: ${JSON.stringify(streamed)}`);
    streamed = '';
  }
  if (ev.type === 'start') console.log(`[${t}s] start provider=${ev.provider} model=${ev.model}`);
  else if (ev.type === 'tool_call') console.log(`[${t}s] tool_call ${ev.name} ${JSON.stringify(ev.args)}`);
  else if (ev.type === 'tool_result') console.log(`[${t}s] tool_result ${ev.name} ok=${ev.ok} ${ev.durationMs} ms: ${ev.summary}`);
  else if (ev.type === 'done') console.log(`[${t}s] done status=${ev.message.status} model=${ev.message.model} usage=${JSON.stringify(ev.usage)}`);
  else console.log(`[${t}s] ${JSON.stringify(ev)}`);
}
if (streamed) console.log(`texto: ${JSON.stringify(streamed)}`);
console.log(`\nlog do agente:\n  ${logLines.join('\n  ')}`);

const done = events.at(-1);
let failed = false;
try {
  assert.equal(done.type, 'done', `turn ended with ${JSON.stringify(done)}`);
  const answer = done.message.text;
  console.log(`\nResposta final (${events.filter((e) => e.type === 'text_delta').length} pedaços de texto em streaming):\n${answer}\n`);
  const init = logLines.find((l) => l.includes('claude-code: modelo'));
  assert.match(init || '', /ferramentas 2, mcp connected/, 'CLI saw exactly the 2 Lodestar tools over MCP');
  const names = toolCalls.map((c) => c.name);
  assert.ok(names.includes('get_build_dps'), 'model called get_build_dps');
  assert.ok(names.includes('get_item_price'), 'model called get_item_price');
  const callEv = events.findIndex((e) => e.type === 'tool_call');
  const firstNumber = events.findIndex((e, i) => e.type === 'text_delta' && /73[.,]?519/.test(events.slice(0, i + 1).filter((x) => x.type === 'text_delta').map((x) => x.text).join('')));
  assert.ok(callEv >= 0 && firstNumber > callEv, 'the DPS number appears only after the tool call');
  const digits = answer.replace(/[^\d]/g, '');
  assert.ok(digits.includes('73519'), 'answer uses the DPS from the tool');
  assert.ok(/17/.test(answer) && /23/.test(answer), 'answer uses the price range from the tool');
} catch (err) {
  failed = true;
  console.error(`FALHOU: ${err.message}`);
}
fs.rmSync(dataDir, { recursive: true, force: true });
console.log(failed ? 'teste ao vivo FALHOU' : `teste ao vivo OK (${((Date.now() - started) / 1000).toFixed(1)} s)`);
process.exit(failed ? 1 : 0);
