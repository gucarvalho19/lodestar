'use strict';
/**
 * The one Firecrawl client of the copilot (api.firecrawl.dev): the sources that read a site through Firecrawl share
 * it (knowledge/poe2db.cjs, D18; knowledge/forum.cjs, D37).
 *
 * - Always with the player's own key, handed in by the caller on each request: the app ships no key and this module
 *   never stores one. The key never goes to logs, errors or results (messages are cleaned of it).
 * - One request at a time across every source that shares the client (`enqueue`). When Firecrawl itself asks to wait
 *   (429, with Retry-After) or fails (5xx), every source waits: the account is the same. Nothing is retried here.
 * - Each source keeps its own switch, pause between pages, cap, cache and pause after a refusal by the site it reads.
 * Pure Node.js (no Electron); the network function is injected.
 */
const { CopilotError } = require('../errors.cjs');
const { clip } = require('./text.cjs');
const { retryAfterMs } = require('../market/http-client.cjs');

const API_HOST = 'api.firecrawl.dev';
const SCRAPE_URL = `https://${API_HOST}/v2/scrape`;
const CREDITS_URL = `https://${API_HOST}/v2/team/credit-usage`;
const TIMEOUT_MS = 60_000;
const RATE_LIMIT_BLOCK_MS = 60_000;
const SERVER_ERROR_BLOCK_MS = 30_000;

/** Firecrawl's own message, short and without anything that looks like a key. */
function apiMessage(json, key) {
  let s = clip(typeof json?.error === 'string' ? json.error : typeof json?.message === 'string' ? json.message : '', 160);
  if (key) s = s.split(key).join('***');
  return s.replace(/\bfc-[A-Za-z0-9_-]{6,}/g, '***').replace(/(Bearer\s+)\S+/gi, '$1***');
}

/**
 * @param {object} o
 * @param {Function} [o.fetchImpl] network (Electron net.fetch in the app; global fetch by default)
 */
function createFirecrawl({ fetchImpl, log = () => {}, now = () => Date.now() } = {}) {
  let chain = Promise.resolve();
  let blockedUntil = 0;
  let requests = 0;

  /**
   * One request to the Firecrawl API with the key `k`: a POST with `body`, or a GET without one. Returns the parsed
   * JSON of a successful answer; anything else is a CopilotError (AUTH, NO_CREDITS, RATE_LIMITED, TIMEOUT,
   * UPSTREAM_ERROR, NETWORK, ABORTED). `label` names the source in the log line; `savedHint` ends the "no credits"
   * message with what still works.
   */
  async function request(url, body, k, { signal, label = 'firecrawl', savedHint = '' } = {}) {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const t0 = now();
    requests += 1;
    let res;
    try {
      res = await (fetchImpl || globalThis.fetch)(url, {
        method: body ? 'POST' : 'GET',
        headers: { Accept: 'application/json', Authorization: `Bearer ${k}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (err) {
      if (signal?.aborted) throw new CopilotError('ABORTED', 'request cancelled');
      if (timeout.aborted) throw new CopilotError('TIMEOUT', `Firecrawl did not answer in ${TIMEOUT_MS / 1000} s.`, { host: API_HOST });
      throw new CopilotError('NETWORK', `No connection to ${API_HOST}.`, { host: API_HOST, detail: String(err?.message || err).split(k).join('***').slice(0, 200) });
    }
    let json = null;
    try {
      json = JSON.parse(await res.text());
    } catch {
      /* judged by the status below */
    }
    log(`${label}: pedido`, { host: API_HOST, path: new URL(url).pathname, status: res.status, ms: now() - t0 });
    if (res.status === 401) throw new CopilotError('AUTH', 'Firecrawl refused the key (HTTP 401): it is invalid or was revoked. The player has to save a valid key in the copilot settings.', { host: API_HOST, status: 401, reason: 'BAD_KEY' });
    if (res.status === 402) throw new CopilotError('NO_CREDITS', `The Firecrawl account has no credits left (HTTP 402).${savedHint ? ` ${savedHint}` : ''}`, { host: API_HOST, status: 402, reason: 'NO_CREDITS' });
    if (res.status === 429) {
      const ms = retryAfterMs(res.headers?.get?.('retry-after'), now()) ?? RATE_LIMIT_BLOCK_MS;
      blockedUntil = Math.max(blockedUntil, now() + ms);
      const s = Math.ceil(ms / 1000);
      throw new CopilotError('RATE_LIMITED', `Firecrawl rate limit reached; try again in ${s} s.`, { host: API_HOST, status: 429, retry_after_s: s });
    }
    if (res.status === 408 || json?.code === 'SCRAPE_TIMEOUT') throw new CopilotError('TIMEOUT', 'Firecrawl could not load the page in time.', { host: API_HOST, status: res.status });
    if (res.status === 403) {
      throw new CopilotError('UPSTREAM_ERROR', `Firecrawl refused the request (HTTP 403${apiMessage(json, k) ? `: ${apiMessage(json, k)}` : ''}): the key may lack permission, or Firecrawl does not read this site.`, { host: API_HOST, status: 403, reason: 'FORBIDDEN' });
    }
    if (res.status >= 500) {
      blockedUntil = Math.max(blockedUntil, now() + SERVER_ERROR_BLOCK_MS);
      throw new CopilotError('UPSTREAM_ERROR', `Firecrawl answered ${res.status}.`, { host: API_HOST, status: res.status });
    }
    if (!res.ok || !json || json.success === false) {
      throw new CopilotError('UPSTREAM_ERROR', `Firecrawl answered ${res.status}${apiMessage(json, k) ? ` (${apiMessage(json, k)})` : ''}.`, { host: API_HOST, status: res.status });
    }
    return json;
  }

  /** Runs `job` after every job queued before it, whatever source queued them: one Firecrawl request at a time. */
  function enqueue(job) {
    const run = chain.then(job);
    chain = run.catch(() => {});
    return run;
  }

  return {
    request,
    /** One page: POST /v2/scrape with `body` ({ url, formats, ... }). Costs the account credits. */
    scrape: (body, k, opts) => request(SCRAPE_URL, body, k, opts),
    /** How many credits the account has: GET /v2/team/credit-usage. Reads no page and costs nothing. */
    credits: (k, opts) => request(CREDITS_URL, null, k, opts),
    enqueue,
    /** Until when Firecrawl itself asked every source to wait (0 = not waiting). */
    blockedUntil: () => (blockedUntil > now() ? blockedUntil : 0),
    requests: () => requests,
  };
}

module.exports = { createFirecrawl, apiMessage, API_HOST, SCRAPE_URL, CREDITS_URL, TIMEOUT_MS };
