// Stand-in for the Claude Code CLI, used by test-copilot-agent.mjs to drive the
// claude-code provider end to end without a network. It reads the MCP config
// the provider wrote, talks to the loopback bridge like the real CLI would,
// prints stream-json lines, and writes what it saw to $FAKE_CLI_REPORT.
// Modes ($FAKE_CLI_MODE): tool (default), foreign-tool, hang, fail, bad-model, and for the tool call limit:
//   batch   one model message asks for $FAKE_CLI_CALLS tools, then the next message answers with text
//   insist  the same message, then the next one asks for one more tool after reading the refusals
// The calls of one message run one after another, each after its assistant event, with the next message's
// message_start only after the last result: the order the real CLI showed (v2.1.358). $FAKE_CLI_THINK_MS: the
// model's round trip before each later message.
// Run again without --mcp-config in those modes (the provider's last pass without tools), it answers with text and
// writes its report to $FAKE_CLI_REPORT.final.json; $FAKE_CLI_FINAL=fail|hang makes that pass fail or never end.
import fs from 'node:fs';

const args = process.argv.slice(2);
const mode = process.env.FAKE_CLI_MODE || 'tool';
const finalPass = (mode === 'batch' || mode === 'insist') && !args.includes('--mcp-config');
const reportFile = process.env.FAKE_CLI_REPORT && (finalPass ? `${process.env.FAKE_CLI_REPORT}.final.json` : process.env.FAKE_CLI_REPORT);
const report = { args, cwd: process.cwd(), cwdEntries: fs.readdirSync(process.cwd()), env: {}, mcp: [] };
for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_DISABLE_CLAUDE_MDS', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'LODESTAR_MCP_TOKEN']) {
  report.env[k] = process.env[k] === undefined ? null : k === 'LODESTAR_MCP_TOKEN' ? `len:${process.env[k].length}` : process.env[k];
}
const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const save = () => reportFile && fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));

const stdin = await new Promise((resolve) => {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => (buf += d));
  process.stdin.on('end', () => resolve(buf));
});
report.prompt = stdin;
const sysIdx = args.indexOf('--system-prompt-file');
report.systemPrompt = sysIdx >= 0 ? fs.readFileSync(args[sysIdx + 1], 'utf8') : null;

let mcp = null;
const cfgIdx = args.indexOf('--mcp-config');
if (cfgIdx >= 0) {
  const raw = JSON.parse(fs.readFileSync(args[cfgIdx + 1], 'utf8'));
  const server = raw.mcpServers.lodestar;
  const headers = Object.fromEntries(Object.entries(server.headers || {}).map(([k, v]) => [k, v.replace(/\$\{([A-Z0-9_]+)\}/g, (_, n) => process.env[n] || '')]));
  mcp = { url: server.url, headers, timeout: server.timeout };
  report.mcpConfig = { type: server.type, url: server.url, headerTemplate: server.headers, timeout: server.timeout };
}

let rpcId = 0;
async function rpc(method, params) {
  const res = await fetch(mcp.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...mcp.headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  const body = await res.json();
  report.mcp.push({ method, status: res.status, ok: !body.error });
  return body.result;
}

const session = 'fake-session';
let tools = [];
if (mcp) {
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake-cli', version: '0' } });
  await fetch(mcp.url, { method: 'POST', headers: { 'content-type': 'application/json', ...mcp.headers }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  tools = (await rpc('tools/list', {})).tools.map((t) => `mcp__lodestar__${t.name}`);
}
const initTools = mode === 'foreign-tool' ? ['Bash', ...tools] : tools;
out({ type: 'system', subtype: 'init', session_id: session, tools: initTools, mcp_servers: mcp ? [{ name: 'lodestar', status: 'connected' }] : [], model: 'fake-model' });
save();

if (mode === 'hang') {
  report.pid = process.pid;
  save();
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}
if (mode === 'bad-model') {
  // What the real CLI prints for a model the provider does not know: the same text as a message and as the result.
  const text = "There's an issue with the selected model (nope-xyz). It may not exist or you may not have access to it. Run --model to pick a different model.";
  out({ type: 'assistant', message: { id: 'msg_err', model: '<synthetic>', content: [{ type: 'text', text }] }, parent_tool_use_id: null, session_id: session, error: 'invalid_request' });
  out({ type: 'result', subtype: 'success', is_error: true, api_error_status: 404, result: text, session_id: session });
  process.exit(1);
}
if (mode === 'fail') {
  out({ type: 'result', subtype: 'success', is_error: true, api_error_status: 401, result: `Invalid API key · Please run /login (mcp Authorization: ${process.env.LODESTAR_MCP_TOKEN})`, session_id: session });
  process.exit(1);
}

const delta = (id, text) => out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, parent_tool_use_id: null, session_id: session, api_message_id: id });
const messageStart = (id) => out({ type: 'stream_event', event: { type: 'message_start', message: { id, type: 'message', role: 'assistant', content: [] } }, parent_tool_use_id: null, session_id: session });

/** One model message that asks for `n` tools: what the real CLI prints and calls, one call after another. */
async function toolMessage(id, n) {
  if (id !== 'msg_1') await think();
  messageStart(id);
  for (let i = 0; i < n; i++) {
    const useId = `toolu_${id}_${i}`;
    out({ type: 'stream_event', event: { type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: useId, name: 'mcp__lodestar__get_character_state', input: {} } }, parent_tool_use_id: null, session_id: session, api_message_id: id });
    out({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: useId, name: 'mcp__lodestar__get_character_state', input: {} }] }, parent_tool_use_id: null, session_id: session });
    const call = { message: id, code: 'sent' };
    report.calls.push(call);
    save(); // before the answer: the provider may stop this process while the call is on its way
    const r = await rpc('tools/call', { name: 'get_character_state', arguments: {}, _meta: { 'claudecode/toolUseId': useId } });
    const text = r.content[0].text;
    call.code = /"code":"STEP_LIMIT"/.test(text) ? 'STEP_LIMIT' : r.isError ? 'error' : 'ok';
    call.budgetNote = /tool calls left|last tool call/.test(text);
    save();
    out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: useId, content: [{ type: 'text', text }], is_error: !!r.isError }] }, parent_tool_use_id: null, session_id: session });
  }
}

const think = () => new Promise((r) => setTimeout(r, Number(process.env.FAKE_CLI_THINK_MS || 0)));

async function textMessage(id, text) {
  await think();
  messageStart(id);
  delta(id, text);
  out({ type: 'assistant', message: { id, content: [{ type: 'text', text }] }, parent_tool_use_id: null, session_id: session });
  out({ type: 'result', subtype: 'success', is_error: false, result: text, stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 }, session_id: session });
}

if (finalPass) {
  const fin = process.env.FAKE_CLI_FINAL || 'ok';
  if (fin === 'hang') {
    report.pid = process.pid;
    save();
    setInterval(() => {}, 1000);
    await new Promise(() => {});
  }
  if (fin === 'fail') {
    out({ type: 'result', subtype: 'success', is_error: true, api_error_status: 529, result: 'Overloaded', session_id: session });
    process.exit(1);
  }
  await textMessage('msg_f', 'Conclusão com o que levantei: nível 68. Faltou medir o resto.');
  save();
  process.exit(0);
}

if (mode === 'batch' || mode === 'insist') {
  report.calls = [];
  await toolMessage('msg_1', Number(process.env.FAKE_CLI_CALLS || 8));
  if (mode === 'insist') await toolMessage('msg_2', 1);
  await textMessage(mode === 'insist' ? 'msg_3' : 'msg_2', 'Resumo com o que tenho.');
  report.completed = true;
  save();
  process.exit(0);
}

delta('msg_1', 'Vou olhar sua build.');
out({ type: 'assistant', message: { id: 'msg_1', content: [{ type: 'text', text: 'Vou olhar sua build.' }, { type: 'tool_use', id: 'toolu_1', name: 'mcp__lodestar__get_character_state', input: {} }] }, parent_tool_use_id: null, session_id: session });
const result = await rpc('tools/call', { name: 'get_character_state', arguments: {} });
report.toolResult = result;
const level = JSON.parse(result.content[0].text).character.level;
delta('msg_2', `Seu personagem está no nível ${level}.`);
out({ type: 'assistant', message: { id: 'msg_2', content: [{ type: 'text', text: `Seu personagem está no nível ${level}.` }] }, parent_tool_use_id: null, session_id: session });
// An assistant message that was not streamed: the provider must still show it.
out({ type: 'assistant', message: { id: 'msg_3', content: [{ type: 'text', text: 'Fim.' }] }, parent_tool_use_id: null, session_id: session });
out({ type: 'result', subtype: 'success', is_error: false, result: 'Fim.', stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 }, total_cost_usd: 0.001, session_id: session });
save();
process.exit(0);
