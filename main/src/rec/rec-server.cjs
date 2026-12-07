'use strict';
/**
 * Recording mode channel (development only, see rec-mode.cjs and docs/decisoes.md D9): a small HTTP server that takes
 * display commands from scripts/rec.mjs. Same care as the OBS server (server/obs-server.cjs):
 *  - listens on 127.0.0.1 only, on a free port picked by Windows, and checks the Host header (anti DNS rebinding);
 *  - every request needs this run's random token (Authorization: Bearer ...), compared in constant time;
 *  - no CORS: never an Access-Control-* header; a request with an Origin header (browsers send it) is refused; only
 *    POST /cmd with a JSON body (a web page cannot send that to another site without a preflight, and the preflight is refused);
 *  - small bodies only; the command must be in the fixed list (rec-commands.cjs): no code, no free text.
 * Every command runs inside runRemote (app/input-guard.cjs): while it runs, win32.cjs refuses any key, click or focus to the game.
 */
const http = require('node:http');
const crypto = require('node:crypto');
const { runRemote } = require('../app/input-guard.cjs');
const { parseCommand, validArgs } = require('./rec-commands.cjs');

const MAX_BODY_BYTES = 4096;
/** A command that never answers (a hung window) gets an error instead of holding the CLI forever. */
const COMMAND_TIMEOUT_MS = 10000;

/**
 * @typedef {{ ok: boolean, msg?: string, error?: string, data?: object }} RecResult
 * @typedef {(cmd: object, args: string[]) => RecResult | Promise<RecResult>} RecExecute
 */

class RecServer {
  /**
   * @param {{ execute: RecExecute, log?: (msg: string, data?: object) => void, token?: string }} opts
   */
  constructor({ execute, log, token }) {
    this.execute = execute;
    this.log = log || (() => undefined);
    this.token = token || crypto.randomBytes(32).toString('hex');
    this.server = null;
    this.port = 0;
  }

  /** Starts on 127.0.0.1 on a free port; resolves with the port. */
  start() {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => this.handle(req, res));
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        server.on('error', (err) => this.log('modo gravação: erro no servidor', { msg: String(err?.message || err).slice(0, 120) }));
        this.server = server;
        this.port = server.address().port;
        resolve(this.port);
      });
    });
  }

  /** Closes the port and any connection still open (a kept-alive socket would otherwise take one more command). */
  stop() {
    if (this.server) {
      this.server.close();
      this.server.closeAllConnections();
    }
    this.server = null;
  }

  tokenOk(req) {
    const m = /^Bearer ([0-9a-f]{16,128})$/i.exec(String(req.headers.authorization || ''));
    if (!m || m[1].length !== this.token.length) return false;
    return crypto.timingSafeEqual(Buffer.from(m[1]), Buffer.from(this.token));
  }

  reply(res, status, body) {
    if (res.headersSent) return void res.end();
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(body));
  }

  handle(req, res) {
    this.handleInner(req, res).catch((err) => {
      this.log('modo gravação: erro no comando', { msg: String(err?.message || err).slice(0, 160) });
      this.reply(res, 500, { ok: false, error: 'erro interno no app (veja o debug.log)' });
    });
  }

  async handleInner(req, res) {
    const host = String(req.headers.host || '');
    if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) return this.reply(res, 403, { ok: false, error: 'host recusado' });
    if (req.headers.origin !== undefined) return this.reply(res, 403, { ok: false, error: 'pedido de navegador recusado' });
    if (!this.tokenOk(req)) return this.reply(res, 401, { ok: false, error: 'token ausente ou errado' });
    if (req.method !== 'POST') return this.reply(res, 405, { ok: false, error: 'só POST' });
    if ((req.url || '').split('?')[0] !== '/cmd') return this.reply(res, 404, { ok: false, error: 'caminho desconhecido' });
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return this.reply(res, 415, { ok: false, error: 'corpo deve ser JSON' });
    const raw = await readBody(req);
    if (raw === null) return this.reply(res, 413, { ok: false, error: 'corpo grande demais' });
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return this.reply(res, 400, { ok: false, error: 'JSON inválido' });
    }
    const args = body?.args;
    if (!validArgs(args)) return this.reply(res, 400, { ok: false, error: 'comando inválido (esperado: {"args": ["show", "tree"]})' });
    const parsed = parseCommand(args);
    if (!parsed.ok) return this.reply(res, 400, { ok: false, error: parsed.error });
    const label = args.join(' ');
    this.log('modo gravação: comando', { cmd: label });
    // The whole command (and everything it starts) runs with input to the game locked.
    const result = await withTimeout(Promise.resolve(runRemote(label, () => this.execute(parsed.cmd, args))), COMMAND_TIMEOUT_MS);
    if (!result) return this.reply(res, 504, { ok: false, error: 'o app não respondeu a tempo' });
    this.reply(res, result.ok ? 200 : 409, { ok: !!result.ok, ...(result.msg ? { msg: String(result.msg) } : {}), ...(result.error ? { error: String(result.error) } : {}), ...(result.data ? { data: result.data } : {}) });
  }
}

/** Request body as text, or null past the limit (the rest is read and dropped, so the 413 still reaches the client). */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0;
        return void resolve(null);
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function withTimeout(promise, ms) {
  let timer = null;
  return Promise.race([promise, new Promise((resolve) => (timer = setTimeout(() => resolve(null), ms)))]).finally(() => clearTimeout(timer));
}

module.exports = { RecServer };
