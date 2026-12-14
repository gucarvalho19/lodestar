'use strict';
/**
 * Small JSON GET client for the market providers (and the wiki lookup, knowledge/wiki.cjs).
 * - Closed host list; the app's own User-Agent (product, version, project page; never a browser name).
 * - Respects Retry-After and X-Rate-Limit-* (a restricted state blocks the host for that long), with a minimum gap between
 *   requests to the same host and a timeout. A 429 or 5xx blocks the host; nothing is retried in a loop.
 * - `fetchImpl` is injected (Electron net.fetch in the app, global fetch in scripts, a fake in tests).
 */
const { CopilotError } = require('../errors.cjs');

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MIN_GAP_MS = 750;
const DEFAULT_BLOCK_MS = 60_000;
const MAX_BYTES = 24 * 1024 * 1024;

/** Retry-After as seconds or HTTP date; null when absent or invalid. */
function retryAfterMs(value, nowMs) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (Number.isFinite(n) && n >= 0) return n * 1000;
  const t = Date.parse(value);
  return Number.isFinite(t) ? Math.max(0, t - nowMs) : null;
}

/** Longest restriction announced in X-Rate-Limit-<rule>-State ("hits:period:restricted", comma separated). */
function rateLimitBlockMs(headers) {
  const get = (k) => (typeof headers?.get === 'function' ? headers.get(k) : null);
  const rules = (get('x-rate-limit-rules') || '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  let block = 0;
  for (const r of rules) {
    const limits = (get(`x-rate-limit-${r}`) || '').split(',');
    const states = (get(`x-rate-limit-${r}-state`) || '').split(',');
    states.forEach((st, i) => {
      const [hits, , restricted] = st.split(':').map(Number);
      const [max, period] = (limits[i] || '').split(':').map(Number);
      if (restricted > 0) block = Math.max(block, restricted * 1000);
      else if (max > 0 && hits >= max && period > 0) block = Math.max(block, period * 1000);
    });
  }
  return block;
}

/**
 * @param {object} o
 * @param {(url: string, init: object) => Promise<Response>} o.fetchImpl
 * @param {string} o.userAgent
 * @param {string[]} o.allowedHosts
 * @param {string} [o.label] who is asking, for the log line (default 'mercado'; the wiki client says 'wiki')
 */
function createHttpClient({ fetchImpl, userAgent, allowedHosts, log = () => {}, now = () => Date.now(), sleep, timeoutMs = DEFAULT_TIMEOUT_MS, minGapMs = DEFAULT_MIN_GAP_MS, label = 'mercado' }) {
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl is required');
  const hosts = new Set(allowedHosts || []);
  const blockedUntil = new Map();
  const lastAt = new Map();
  const wait = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  let chain = Promise.resolve();

  function blocked(host) {
    const until = blockedUntil.get(host) || 0;
    return until > now() ? until : 0;
  }

  function block(host, ms) {
    blockedUntil.set(host, Math.max(blockedUntil.get(host) || 0, now() + ms));
  }

  async function doGet(url, { signal } = {}) {
    let u;
    try {
      u = new URL(url);
    } catch {
      throw new CopilotError('INVALID_ARGS', 'bad url');
    }
    if (u.protocol !== 'https:' || !hosts.has(u.hostname)) throw new CopilotError('FORBIDDEN_HOST', `host not allowed: ${u.hostname}`);
    const until = blocked(u.hostname);
    if (until) {
      const s = Math.ceil((until - now()) / 1000);
      throw new CopilotError('RATE_LIMITED', `${u.hostname} asked to wait; try again in ${s} s.`, { host: u.hostname, retry_after_s: s });
    }
    const gap = (lastAt.get(u.hostname) || 0) + minGapMs - now();
    if (gap > 0) await wait(gap);
    lastAt.set(u.hostname, now());

    let res;
    const t0 = now();
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      res = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': userAgent },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (err) {
      if (signal?.aborted) throw new CopilotError('ABORTED', 'request cancelled');
      throw new CopilotError('NETWORK', `No connection to ${u.hostname}.`, { host: u.hostname, detail: String(err?.message || err).slice(0, 200) });
    }
    log(`${label}: pedido`, { host: u.hostname, path: u.pathname.slice(0, 60), status: res.status, ms: now() - t0 });

    const limitBlock = rateLimitBlockMs(res.headers);
    if (limitBlock) block(u.hostname, limitBlock);
    if (res.status === 429 || res.status >= 500) {
      const ra = retryAfterMs(res.headers?.get?.('retry-after'), now());
      const ms = ra ?? (res.status === 429 ? DEFAULT_BLOCK_MS : DEFAULT_BLOCK_MS / 2);
      block(u.hostname, ms);
      const s = Math.ceil(ms / 1000);
      if (res.status === 429) throw new CopilotError('RATE_LIMITED', `${u.hostname} rate limit reached; try again in ${s} s.`, { host: u.hostname, status: 429, retry_after_s: s });
      throw new CopilotError('UPSTREAM_ERROR', `${u.hostname} answered ${res.status}.`, { host: u.hostname, status: res.status, retry_after_s: s });
    }
    const len = Number(res.headers?.get?.('content-length'));
    if (Number.isFinite(len) && len > MAX_BYTES) throw new CopilotError('UPSTREAM_ERROR', 'response too large', { host: u.hostname });
    let text;
    try {
      text = await res.text();
    } catch (err) {
      throw new CopilotError('NETWORK', `Connection to ${u.hostname} dropped.`, { host: u.hostname, detail: String(err?.message || err).slice(0, 200) });
    }
    if (text.length > MAX_BYTES) throw new CopilotError('UPSTREAM_ERROR', 'response too large', { host: u.hostname });
    if (!res.ok) throw new CopilotError(res.status === 404 ? 'NOT_FOUND' : 'UPSTREAM_ERROR', `${u.hostname} answered ${res.status}.`, { host: u.hostname, status: res.status });
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new CopilotError('UPSTREAM_ERROR', `${u.hostname} did not answer JSON (status ${res.status}).`, { host: u.hostname, status: res.status });
    }
    // Date minus Age = when the origin made this answer (a CDN copy can be minutes old).
    const date = Date.parse(res.headers?.get?.('date') || '');
    const age = Number(res.headers?.get?.('age')) || 0;
    const madeAt = Number.isFinite(date) ? date - age * 1000 : now();
    return { json, status: res.status, made_at: madeAt, fetched_at: now() };
  }

  /** One request at a time across hosts: the copilot never fans out to a provider. */
  function getJson(url, opts) {
    const run = chain.then(() => doGet(url, opts));
    chain = run.catch(() => {});
    return run;
  }

  return { getJson, blocked, block };
}

module.exports = { createHttpClient, retryAfterMs, rateLimitBlockMs };
