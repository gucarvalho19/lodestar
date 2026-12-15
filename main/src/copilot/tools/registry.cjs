'use strict';
/**
 * Toolbox: the only thing the agent, the MCP server and the UI know about tools.
 *
 *   const toolbox = createToolbox({ groups, services, log });
 *   toolbox.list()                  // => [{ name, description, inputSchema }] (tools on offer now)
 *   await toolbox.call(name, args)  // => { ok: true, data, duration_ms } | { ok: false, code, error, details, duration_ms }
 *
 * call() never throws: it validates args against the tool's inputSchema, applies a timeout and logs the duration.
 * A tool may export available(ctx) => boolean: while it answers false (a setting turned it off) list() leaves the tool
 * out, so no model is offered it; list({ all: true }) still shows it and call() still reaches its handler, which refuses.
 * A tool group is a file main/src/copilot/tools/<group>-tools.cjs exporting createTools(deps) => tool[]; a group whose
 * file is missing is skipped (optional require), so fronts can land in any order.
 * Pure Node.js (no Electron).
 */
const path = require('node:path');
const { CopilotError, CODES, toCopilotError } = require('../errors.cjs');

const DEFAULT_GROUPS = Object.freeze(['build', 'knowledge', 'market', 'plan', 'notes', 'craft']);
const DEFAULT_TIMEOUT_MS = 120_000;
const TOOL_NAME_RE = /^[a-z][a-z0-9_]{0,63}$/;

// ---------------------------------------------------------------------------------------------------------------------
// Small JSON Schema validator: the subset tools use (type, enum, const, properties, required, additionalProperties,
// items, min/max*, pattern, anyOf/oneOf, default). Unknown keywords are ignored, never a failure.

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function matchesType(value, type) {
  const actual = typeOf(value);
  if (type === 'number') return actual === 'number' || actual === 'integer';
  return actual === type;
}

function cloneDefault(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

/** Validates value and returns { value, errors }; value has defaults filled in (inputs are never mutated). */
function validateSchema(schema, value, at = '$', errors = []) {
  if (!schema || typeof schema !== 'object' || schema === true) return { value, errors };
  if (schema === false) {
    errors.push({ path: at, message: 'is not allowed' });
    return { value, errors };
  }

  if (schema.anyOf || schema.oneOf) {
    const list = schema.anyOf || schema.oneOf;
    const passing = [];
    for (const sub of list) {
      const r = validateSchema(sub, value, at, []);
      if (!r.errors.length) passing.push(r.value);
    }
    if (schema.anyOf && !passing.length) errors.push({ path: at, message: 'does not match any allowed shape' });
    if (schema.oneOf && passing.length !== 1) {
      errors.push({ path: at, message: passing.length ? 'matches more than one allowed shape' : 'does not match any allowed shape' });
    }
    if (passing.length) value = passing[0];
  }

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) {
      errors.push({ path: at, message: `must be ${types.join(' or ')}, got ${typeOf(value)}` });
      return { value, errors };
    }
  }
  if (schema.const !== undefined && JSON.stringify(schema.const) !== JSON.stringify(value)) {
    errors.push({ path: at, message: `must be ${JSON.stringify(schema.const)}` });
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) {
    errors.push({ path: at, message: `must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}` });
  }

  const t = typeOf(value);
  if (t === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) errors.push({ path: at, message: `must have at least ${schema.minLength} characters` });
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) errors.push({ path: at, message: `must have at most ${schema.maxLength} characters` });
    if (typeof schema.pattern === 'string') {
      let re = null;
      try {
        re = new RegExp(schema.pattern, 'u');
      } catch {
        re = null;
      }
      if (re && !re.test(value)) errors.push({ path: at, message: `must match ${schema.pattern}` });
    }
  } else if (t === 'number' || t === 'integer') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) errors.push({ path: at, message: `must be >= ${schema.minimum}` });
    if (typeof schema.maximum === 'number' && value > schema.maximum) errors.push({ path: at, message: `must be <= ${schema.maximum}` });
    if (typeof schema.exclusiveMinimum === 'number' && value <= schema.exclusiveMinimum) errors.push({ path: at, message: `must be > ${schema.exclusiveMinimum}` });
    if (typeof schema.exclusiveMaximum === 'number' && value >= schema.exclusiveMaximum) errors.push({ path: at, message: `must be < ${schema.exclusiveMaximum}` });
  } else if (t === 'array') {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) errors.push({ path: at, message: `must have at least ${schema.minItems} items` });
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) errors.push({ path: at, message: `must have at most ${schema.maxItems} items` });
    if (schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items)) {
      value = value.map((item, i) => validateSchema(schema.items, item, `${at}[${i}]`, errors).value);
    }
  } else if (t === 'object') {
    const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
    const out = { ...value };
    for (const [key, sub] of Object.entries(props)) {
      if (out[key] === undefined && sub && typeof sub === 'object' && sub.default !== undefined) out[key] = cloneDefault(sub.default);
    }
    for (const key of Array.isArray(schema.required) ? schema.required : []) {
      if (out[key] === undefined) errors.push({ path: `${at}.${key}`, message: 'is required' });
    }
    for (const key of Object.keys(out)) {
      if (out[key] === undefined) continue;
      if (Object.prototype.hasOwnProperty.call(props, key)) {
        out[key] = validateSchema(props[key], out[key], `${at}.${key}`, errors).value;
      } else if (schema.additionalProperties === false) {
        errors.push({ path: `${at}.${key}`, message: 'is not an allowed property' });
      } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        out[key] = validateSchema(schema.additionalProperties, out[key], `${at}.${key}`, errors).value;
      }
    }
    value = out;
  }
  return { value, errors };
}

// ---------------------------------------------------------------------------------------------------------------------

function checkToolShape(tool) {
  if (!tool || typeof tool !== 'object') return 'tool is not an object';
  if (typeof tool.name !== 'string' || !TOOL_NAME_RE.test(tool.name)) return `invalid tool name '${tool?.name}' (snake_case, max 64 chars)`;
  if (typeof tool.description !== 'string' || !tool.description.trim()) return `tool '${tool.name}' has no description`;
  if (!tool.inputSchema || typeof tool.inputSchema !== 'object' || tool.inputSchema.type !== 'object') {
    return `tool '${tool.name}' needs an inputSchema with type 'object'`;
  }
  if (typeof tool.handler !== 'function') return `tool '${tool.name}' has no handler`;
  return '';
}

function isModuleMissing(err, file) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') return false;
  // Only the group file itself: a missing dependency inside an existing group is a failure, not an absence.
  const msg = String(err.message || '');
  return msg.includes(file) || msg.includes(path.basename(file));
}

/** A group entry: 'build' (file in this folder), a createTools function, { name, createTools } or a tool array. */
function loadGroup(entry, deps) {
  if (typeof entry === 'string') {
    const file = path.join(__dirname, `${entry}-tools.cjs`);
    let mod;
    try {
      mod = require(file);
    } catch (err) {
      if (isModuleMissing(err, file)) return { name: entry, status: 'missing', tools: [] };
      return { name: entry, status: 'failed', error: String(err?.message || err), tools: [] };
    }
    const create = typeof mod === 'function' ? mod : mod?.createTools;
    if (typeof create !== 'function') return { name: entry, status: 'failed', error: 'module does not export createTools', tools: [] };
    return runCreate(entry, create, deps);
  }
  if (typeof entry === 'function') return runCreate(entry.name || 'custom', entry, deps);
  if (Array.isArray(entry)) return { name: 'custom', status: 'loaded', tools: entry };
  if (entry && typeof entry === 'object') {
    if (typeof entry.createTools === 'function') return runCreate(entry.name || 'custom', entry.createTools, deps);
    if (Array.isArray(entry.tools)) return { name: entry.name || 'custom', status: 'loaded', tools: entry.tools };
  }
  return { name: String(entry), status: 'failed', error: 'unsupported group entry', tools: [] };
}

function runCreate(name, create, deps) {
  try {
    const tools = create(deps);
    if (!Array.isArray(tools)) return { name, status: 'failed', error: 'createTools did not return an array', tools: [] };
    return { name, status: 'loaded', tools };
  } catch (err) {
    return { name, status: 'failed', error: String(err?.message || err), tools: [] };
  }
}

function jsonSafe(data) {
  if (data === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(data));
  } catch (err) {
    throw new CopilotError(CODES.INTERNAL, `Tool result is not JSON-serializable: ${err?.message || err}`);
  }
}

/**
 * @param {object} opts
 * @param {Array} [opts.groups] group entries, default ['build', 'knowledge', 'market', 'plan', 'notes', 'craft']
 * @param {object} [opts.services] { engine, store, knowledge, market, craft, ... }; passed to createTools and to every handler
 * @param {Function} [opts.log] (message, meta) => void
 * @param {number} [opts.defaultTimeoutMs] used when neither the call nor the tool sets one
 */
function createToolbox({ groups = DEFAULT_GROUPS, services = {}, log = () => {}, defaultTimeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const logFn = typeof log === 'function' ? log : () => {};
  const tools = new Map();
  const groupInfo = [];
  const deps = { services, log: logFn };

  for (const entry of groups || []) {
    const loaded = loadGroup(entry, deps);
    let count = 0;
    for (const tool of loaded.tools) {
      const problem = checkToolShape(tool);
      if (problem) {
        logFn('copilot toolbox: tool skipped', { group: loaded.name, problem });
        continue;
      }
      if (tools.has(tool.name)) {
        logFn('copilot toolbox: duplicate tool skipped', { group: loaded.name, tool: tool.name, kept: tools.get(tool.name).group });
        continue;
      }
      tools.set(tool.name, { ...tool, group: loaded.name });
      count++;
    }
    groupInfo.push({ name: loaded.name, status: loaded.status, tools: count, ...(loaded.error ? { error: loaded.error } : {}) });
    if (loaded.status === 'failed') logFn('copilot toolbox: group failed', { group: loaded.name, error: loaded.error });
  }

  /** False only when the tool says so now (available(ctx) === false); a tool whose check throws stays on offer. */
  function isAvailable(tool) {
    if (typeof tool.available !== 'function') return true;
    try {
      return tool.available({ services, log: logFn, tool: tool.name }) !== false;
    } catch (err) {
      logFn('copilot toolbox: available() failed', { tool: tool.name, error: String(err?.message || err) });
      return true;
    }
  }

  /** The tools on offer now. filter.group: one group; filter.all: also the ones a setting turned off. */
  function list(filter = {}) {
    const out = [];
    for (const t of tools.values()) {
      if (filter.group && t.group !== filter.group) continue;
      if (!filter.all && !isAvailable(t)) continue;
      out.push({ name: t.name, description: t.description, inputSchema: t.inputSchema });
    }
    return out;
  }

  async function call(name, args, opts = {}) {
    const started = Date.now();
    const finish = (res) => {
      const duration = Date.now() - started;
      logFn('copilot tool', { tool: String(name), ok: res.ok, code: res.ok ? undefined : res.code, duration_ms: duration });
      return { ...res, duration_ms: duration };
    };
    let timer = null;
    let onAbort = null;
    const controller = new AbortController();
    try {
      const tool = tools.get(String(name));
      if (!tool) throw new CopilotError(CODES.UNKNOWN_TOOL, `Unknown tool '${name}'.`, { available: [...tools.keys()] });
      const input = args === undefined || args === null ? {} : args;
      if (typeof input !== 'object' || Array.isArray(input)) {
        throw new CopilotError(CODES.INVALID_ARGS, 'Tool arguments must be a JSON object.');
      }
      const { value, errors } = validateSchema(tool.inputSchema, input);
      if (errors.length) {
        throw new CopilotError(CODES.INVALID_ARGS, `Invalid arguments for '${tool.name}': ${errors.map((e) => `${e.path} ${e.message}`).join('; ')}`, { errors });
      }
      const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : Number(tool.timeoutMs) > 0 ? Number(tool.timeoutMs) : defaultTimeoutMs;
      if (opts.signal) {
        if (opts.signal.aborted) throw new CopilotError(CODES.CANCELLED, 'Operation cancelled.');
        onAbort = () => controller.abort();
        opts.signal.addEventListener('abort', onAbort, { once: true });
      }
      // conversationId and source say who is calling (the agent's tool gate passes them); tools may record them.
      const ctx = { services, log: logFn, signal: controller.signal, tool: tool.name, conversationId: opts.conversationId || null, source: opts.source || null };
      const stop = new Promise((_, reject) => {
        timer = setTimeout(() => {
          // Reject first: abort() fires the listener below synchronously and the first settle wins.
          reject(new CopilotError(CODES.TIMEOUT, `Tool '${tool.name}' timed out after ${Math.round(timeoutMs / 1000)}s.`, { timeout_ms: timeoutMs }));
          controller.abort();
        }, timeoutMs);
        controller.signal.addEventListener('abort', () => reject(new CopilotError(CODES.CANCELLED, 'Operation cancelled.')), { once: true });
      });
      const data = await Promise.race([Promise.resolve().then(() => tool.handler(value, ctx)), stop]);
      return finish({ ok: true, data: jsonSafe(data) });
    } catch (err) {
      const e = toCopilotError(err);
      return finish({ ok: false, code: e.code, error: e.message, details: e.details ?? null });
    } finally {
      if (timer) clearTimeout(timer);
      if (onAbort && opts.signal) opts.signal.removeEventListener('abort', onAbort);
    }
  }

  /**
   * Whether this call needs the player's go-ahead even though the tool is not a write tool by name: a tool may export
   * confirm(args, ctx) => string | null (the text shown to the player). null = no. The agent's tool gate asks this
   * before call(); callers without a gate (the app's own screens, the stdio MCP server) do not.
   */
  async function confirmationFor(name, args) {
    const tool = tools.get(String(name));
    if (!tool || typeof tool.confirm !== 'function') return null;
    const { value, errors } = validateSchema(tool.inputSchema, args === undefined || args === null ? {} : args);
    if (errors.length) return null; // call() reports the bad arguments
    const text = await tool.confirm(value, { services, log: logFn, tool: tool.name });
    return typeof text === 'string' && text ? text : null;
  }

  return {
    list,
    call,
    confirmationFor,
    has: (name) => tools.has(String(name)),
    /** Diagnostics: which groups loaded, were missing or failed. */
    groups: () => groupInfo.map((g) => ({ ...g })),
    services,
  };
}

module.exports = { createToolbox, validateSchema, DEFAULT_GROUPS, DEFAULT_TIMEOUT_MS };
