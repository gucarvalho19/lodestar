'use strict';

const http = require('node:http');
const crypto = require('node:crypto');

// Minimal MCP server (Streamable HTTP transport, JSON responses only) that
// exposes the turn's tool gate to the Claude Code CLI. It listens on
// 127.0.0.1 with a random port, and every request must carry the random
// bearer token created for this session. Requests from browsers (Origin
// header) and with a foreign Host header are refused, which blocks DNS
// rebinding. Tool calls go through the gate, so the CLI sees the same tools
// and state as the app, with the same confirmation and limits.
const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_BODY = 1024 * 1024;

async function startMcpBridge({ gate, serverName = 'lodestar', serverVersion = '0.0.0', log } = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenBuf = Buffer.from(`Bearer ${token}`);
  const sessionId = crypto.randomBytes(16).toString('hex');
  const stats = { requests: 0, rejected: 0, toolCalls: 0, methods: [] };
  let port = 0;

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      log?.warn?.(`[copilot] mcp: erro interno: ${err?.message}`);
      if (!res.headersSent) send(res, 500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } });
    });
  });
  server.requestTimeout = 0; // tool calls may wait for the player's confirmation
  server.headersTimeout = 30_000;

  async function handle(req, res) {
    stats.requests += 1;
    const remote = req.socket.remoteAddress || '';
    if (!(remote === '127.0.0.1' || remote === '::ffff:127.0.0.1' || remote === '::1')) return reject(res, 403);
    const host = String(req.headers.host || '');
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return reject(res, 403);
    if (req.headers.origin) return reject(res, 403);
    const auth = Buffer.from(String(req.headers.authorization || ''));
    if (auth.length !== tokenBuf.length || !crypto.timingSafeEqual(auth, tokenBuf)) return reject(res, 401);
    const url = new URL(req.url || '/', `http://${host}`);
    if (url.pathname !== '/mcp') return reject(res, 404);

    if (req.method === 'DELETE') {
      res.writeHead(200).end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST, DELETE' }).end();
      return;
    }

    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
    const batch = Array.isArray(body);
    const msgs = batch ? body : [body];
    const replies = [];
    let initialized = false;
    for (const m of msgs) {
      if (m && m.method === 'initialize') initialized = true;
      const reply = await dispatch(m);
      if (reply) replies.push(reply);
    }
    if (!replies.length) {
      res.writeHead(202).end();
      return;
    }
    const headers = initialized ? { 'mcp-session-id': sessionId } : {};
    send(res, 200, batch ? replies : replies[0], headers);
  }

  async function dispatch(m) {
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') {
      return { jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const isNotification = m.id === undefined || m.id === null;
    stats.methods.push(m.method);
    if (isNotification) return null;
    const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id: m.id, error: { code, message } });

    switch (m.method) {
      case 'initialize': {
        const asked = m.params?.protocolVersion;
        return ok({
          protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[1],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: serverName, version: serverVersion },
        });
      }
      case 'ping':
        return ok({});
      case 'tools/list': {
        const defs = await gate.list();
        return ok({ tools: defs.map((d) => ({ name: d.name, description: d.description, inputSchema: d.inputSchema })) });
      }
      case 'tools/call': {
        const name = m.params?.name;
        if (typeof name !== 'string') return fail(-32602, 'Invalid params: name');
        stats.toolCalls += 1;
        const r = await gate.call(name, m.params?.arguments ?? {});
        return ok({ content: [{ type: 'text', text: r.text }], isError: !!r.isError });
      }
      case 'resources/list':
        return ok({ resources: [] });
      case 'prompts/list':
        return ok({ prompts: [] });
      default:
        return fail(-32601, `Method not found: ${m.method}`);
    }
  }

  function reject(res, status) {
    stats.rejected += 1;
    res.writeHead(status).end();
  }

  await new Promise((resolve, reject2) => {
    server.once('error', reject2);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject2);
      resolve();
    });
  });
  port = server.address().port;

  return {
    url: `http://127.0.0.1:${port}/mcp`,
    port,
    token,
    stats,
    close() {
      return new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, status, obj, headers = {}) {
  const text = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), ...headers });
  res.end(text);
}

module.exports = { startMcpBridge };
