'use strict';
/**
 * MCP server of the copilot: exposes the toolbox to external agents (Claude Code, Codex...).
 *
 *   createMcpServer(toolbox)  -> an MCP Server with tools/list and tools/call, transport not attached (the app can
 *                                connect it to whatever transport it wants)
 *   node main/src/copilot/mcp/server.cjs [--data-dir <dir>] [--pob <PoB2 folder>]   (npm run copilot:mcp)
 *                             -> stdio server over createCopilot()
 *
 * stdout is the protocol channel: logs go to stderr only (and only with --verbose or LODESTAR_COPILOT_VERBOSE=1).
 */
const path = require('node:path');
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');

const SERVER_NAME = 'lodestar-copilot';
const INSTRUCTIONS =
  'Lodestar copilot for Path of Exile 2. Damage and defense numbers come from the Path of Building 2 engine through these tools: never estimate them yourself. ' +
  'Start with get_engine_status or list_builds; import_build loads a PoB2 code or link; simulate_item tests an item copied from the game without changing the build. ' +
  'Results carry source, as_of, assumptions and warnings: report them. The copilot never acts in the game.';

function packageVersion() {
  try {
    return require(path.join(__dirname, '..', '..', '..', '..', 'package.json')).version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/**
 * @param {{ list: Function, call: Function }} toolbox from createToolbox / createCopilot
 * @param {object} [opts] { name, version, instructions, log }
 */
function createMcpServer(toolbox, opts = {}) {
  if (!toolbox || typeof toolbox.list !== 'function' || typeof toolbox.call !== 'function') {
    throw new TypeError('createMcpServer needs a toolbox with list() and call().');
  }
  const log = typeof opts.log === 'function' ? opts.log : () => {};
  const server = new Server(
    { name: opts.name || SERVER_NAME, version: opts.version || packageVersion() },
    { capabilities: { tools: { listChanged: false } }, instructions: opts.instructions ?? INSTRUCTIONS },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: toolbox.list().map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const name = String(request.params?.name || '');
    const args = request.params?.arguments ?? {};
    const res = await toolbox.call(name, args, { signal: extra?.signal });
    log('mcp tools/call', { tool: name, ok: res.ok, duration_ms: res.duration_ms });
    if (res.ok) {
      return { content: [{ type: 'text', text: JSON.stringify(res.data, null, 2) }] };
    }
    return {
      isError: true,
      content: [{ type: 'text', text: JSON.stringify({ code: res.code, error: res.error, details: res.details ?? null }, null, 2) }],
    };
  });

  return server;
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--data-dir') out.dataDir = argv[++i];
    else if (a === '--pob') out.pobPath = argv[++i];
    else if (a === '--verbose') out.verbose = true;
  }
  return out;
}

/** Starts the stdio server over a fresh copilot; resolves to { copilot, server, close }. */
async function startStdioServer({ dataDir, pobPath, verbose = false, env = process.env } = {}) {
  const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
  const { createCopilot, defaultDataDir } = require('../index.cjs');
  const log = verbose ? (msg, meta) => process.stderr.write(`[copilot] ${msg} ${meta ? JSON.stringify(meta) : ''}\n`) : () => {};
  const root = dataDir || defaultDataDir(env);
  // GGG's official exchange as a second market source, like the app and the chat (fetched only when a market tool asks).
  let cxClient = null;
  const cx = () => (cxClient ??= require('../../economy/currency-exchange.cjs').createCurrencyExchange({ userDataDir: root, ...(verbose ? { log } : {}) }));
  const copilot = createCopilot({ dataDir: root, pobPath: pobPath || undefined, log, cx });
  const server = createMcpServer(copilot.toolbox, { log });
  const transport = new StdioServerTransport();
  let closing = null;
  // Deferred: server.close() closes the transport, whose onclose calls close() again before `closing` would be set.
  const close = () => {
    if (!closing) {
      closing = Promise.resolve().then(async () => {
        try {
          await server.close();
        } catch {
          /* ignore */
        }
        await copilot.shutdown();
      });
    }
    return closing;
  };
  transport.onclose = () => void close();
  await server.connect(transport);
  log('mcp server ready', { data_dir: copilot.dataDir, tools: copilot.toolbox.list().length });
  return { copilot, server, close };
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  const verbose = opts.verbose || process.env.LODESTAR_COPILOT_VERBOSE === '1';
  startStdioServer({ ...opts, verbose })
    .then(({ close }) => {
      const stop = () => close().finally(() => process.exit(0));
      process.stdin.on('end', stop);
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
    })
    .catch((err) => {
      process.stderr.write(`[copilot] MCP server failed to start: ${err?.message || err}\n`);
      process.exit(1);
    });
}

module.exports = { createMcpServer, startStdioServer, SERVER_NAME, INSTRUCTIONS };
