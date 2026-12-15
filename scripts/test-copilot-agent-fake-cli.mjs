// Stand-in for the Claude Code CLI, used by test-copilot-agent.mjs to drive the
// claude-code provider end to end without a network. It reads the MCP config
// the provider wrote, talks to the loopback bridge like the real CLI would,
// prints stream-json lines, and writes what it saw to $FAKE_CLI_REPORT.
// Modes ($FAKE_CLI_MODE): tool (default), foreign-tool, hang, fail, bad-model.
import fs from 'node:fs';

const args = process.argv.slice(2);
const mode = process.env.FAKE_CLI_MODE || 'tool';
const report = { args, cwd: process.cwd(), cwdEntries: fs.readdirSync(process.cwd()), env: {}, mcp: [] };
for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_DISABLE_CLAUDE_MDS', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'LODESTAR_MCP_TOKEN']) {
  report.env[k] = process.env[k] === undefined ? null : k === 'LODESTAR_MCP_TOKEN' ? `len:${process.env[k].length}` : process.env[k];
}
const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const save = () => process.env.FAKE_CLI_REPORT && fs.writeFileSync(process.env.FAKE_CLI_REPORT, JSON.stringify(report, null, 2));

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
