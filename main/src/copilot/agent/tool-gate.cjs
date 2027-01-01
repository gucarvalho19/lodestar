'use strict';

const { validate } = require('./schema-lite.cjs');
const { fitJson, safeStringify, clipText } = require('./truncate.cjs');
const { isWriteTool } = require('./config.cjs');
const { randomId, clip, linkedController } = require('./util.cjs');

const TOOL_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

// Records what the model produced during one turn, in order: text parts and
// tool calls. The concatenation of every text_delta emitted equals text().
function createTurnRecorder(emit) {
  const parts = [];
  return {
    parts,
    appendText(t) {
      if (!t) return;
      const last = parts[parts.length - 1];
      if (last && last.type === 'text') {
        last.text += t;
        emit({ type: 'text_delta', text: t });
        return;
      }
      const hadText = parts.some((p) => p.type === 'text' && p.text);
      const chunk = hadText ? `\n\n${t}` : t;
      parts.push({ type: 'text', text: chunk });
      emit({ type: 'text_delta', text: chunk });
    },
    addToolCall(part) {
      parts.push(part);
    },
    text() {
      return parts.filter((p) => p.type === 'text').map((p) => p.text).join('');
    },
    toolCalls() {
      return parts.filter((p) => p.type === 'tool_call');
    },
  };
}

// Wraps the toolbox for one turn. Everything a provider does with tools goes
// through here, so the same rules hold for every provider: argument checks,
// human confirmation for write tools, a step limit, a timeout per call, size
// limits on results, and events for the UI. call() never throws: failures go
// back to the model as error results.
function createToolGate({ toolbox, limits, writeTools, emit, recorder, requestConfirmation, signal, conversationId, log }) {
  let defs = null;
  let calls = 0;
  let limitReached = false;

  async function list() {
    if (defs) return defs;
    let raw = [];
    try {
      raw = (await toolbox?.list?.()) || [];
    } catch (err) {
      log?.warn?.(`[copilot] toolbox.list falhou: ${err?.message}`);
      raw = [];
    }
    const seen = new Set();
    defs = [];
    for (const t of raw) {
      if (!t || typeof t.name !== 'string' || !TOOL_NAME_RE.test(t.name) || seen.has(t.name)) {
        log?.warn?.(`[copilot] ferramenta ignorada (nome inválido ou repetido): ${t?.name}`);
        continue;
      }
      seen.add(t.name);
      const schema = t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} };
      defs.push({
        name: t.name,
        description: String(t.description || ''),
        inputSchema: schema.type === 'object' ? schema : { type: 'object', properties: {}, ...schema, type: 'object' },
        write: isWriteTool(t, writeTools),
      });
    }
    defs.sort((a, b) => a.name.localeCompare(b.name)); // stable order keeps prompt caches warm
    return defs;
  }

  function errorResult(code, message, details) {
    const body = { error: { code, message } };
    if (details !== undefined) body.error.details = details;
    return clipText(safeStringify(body), Math.min(limits.maxToolResultChars, 4000));
  }

  async function call(name, rawArgs, { callId } = {}) {
    const id = callId || randomId('tc');
    const started = Date.now();

    if (signal?.aborted) return { isError: true, text: errorResult('CANCELLED', 'The turn was cancelled.') };

    calls += 1;
    const left = limits.maxToolSteps - calls;
    if (calls > limits.maxToolSteps) {
      limitReached = true;
      return {
        isError: true,
        text: errorResult(
          'STEP_LIMIT',
          `Tool call limit for this answer reached (${limits.maxToolSteps}). Do not call more tools; answer now with what you have and say what is still missing.`,
        ),
      };
    }

    const all = await list();
    const def = all.find((d) => d.name === name);

    let args = rawArgs;
    let argError = null;
    if (typeof args === 'string') {
      try {
        args = args.trim() ? JSON.parse(args) : {};
      } catch {
        argError = 'arguments are not valid JSON';
      }
    }
    if (!argError && (args === null || args === undefined)) args = {};
    if (!argError && (typeof args !== 'object' || Array.isArray(args))) argError = 'arguments must be a JSON object';

    emit({ type: 'tool_call', id, name, args: argError ? rawArgs : args });

    const finish = (ok, text, extra) => {
      const durationMs = Date.now() - started;
      const summary = extra.summary;
      // info: the same result as fields, for a screen that writes the sentence in its own language. It is small and
      // is saved with the conversation, so a conversation read back from disk shows what the live turn showed.
      const info = ok ? resultInfo(extra.data) : { detail: clip(String(extra.detail ?? ''), 300) };
      recorder.addToolCall({
        type: 'tool_call',
        id,
        name,
        args: argError ? { _raw: clip(String(rawArgs), 500) } : args,
        ok,
        ...(extra.code ? { code: extra.code } : {}),
        summary,
        info,
        result: clipText(text, limits.historyToolResultChars),
        ...(extra.truncated ? { truncated: true } : {}),
        durationMs,
      });
      // data: what the tool returned (for the UI to draw tables/cards); the model saw `text` (maybe truncated).
      emit({
        type: 'tool_result',
        id,
        name,
        ok,
        summary,
        info,
        durationMs,
        ...(ok && extra.data !== undefined ? { data: extra.data } : {}),
        ...(!ok && extra.code ? { code: extra.code } : {}),
      });
      // The model reads how many calls are left; the saved result and the events above do not carry it.
      return { isError: !ok, text: `${text}${budgetNote(left, limits.maxToolSteps)}` };
    };

    if (!def) {
      return finish(false, errorResult('UNKNOWN_TOOL', `There is no tool named "${name}".`), {
        code: 'UNKNOWN_TOOL',
        summary: `ferramenta desconhecida: ${clip(name, 60)}`,
        detail: clip(name, 60),
      });
    }
    if (argError) {
      return finish(false, errorResult('INVALID_ARGS', argError), { code: 'INVALID_ARGS', summary: `argumentos inválidos: ${argError}`, detail: argError });
    }
    const problems = validate(def.inputSchema, args);
    if (problems.length) {
      return finish(false, errorResult('INVALID_ARGS', 'Arguments do not match the tool schema.', problems), {
        code: 'INVALID_ARGS',
        summary: `argumentos inválidos: ${clip(problems.join('; '), 160)}`,
        detail: clip(problems.join('; '), 160),
      });
    }

    // A tool that is not a write tool by name may still ask for this one call (toolbox.confirmationFor: for example
    // changing a note the player wrote). If the question itself fails, the player is asked.
    let needsConfirm = def.write;
    let summary = confirmSummary(def, args);
    if (!needsConfirm && typeof toolbox?.confirmationFor === 'function') {
      try {
        const reason = await toolbox.confirmationFor(name, args);
        if (reason) {
          needsConfirm = true;
          if (typeof reason === 'string') summary = clip(reason, 400);
        }
      } catch (err) {
        log?.warn?.(`[copilot] confirmationFor(${name}) falhou: ${err?.message}`);
        needsConfirm = true;
      }
    }

    if (needsConfirm) {
      const approved = await requestConfirmation({
        id,
        name,
        args,
        summary,
        timeoutMs: limits.confirmTimeoutMs,
        signal,
      });
      if (!approved) {
        return finish(
          false,
          errorResult('DENIED_BY_USER', 'The player did not confirm this change, so it was not made. Do not retry it; ask what they want instead.'),
          { code: 'DENIED_BY_USER', summary: 'recusado pelo jogador', detail: '' },
        );
      }
    }

    const { ctl, unlink } = linkedController(signal);
    const timer = setTimeout(() => ctl.abort(new Error('TOOL_TIMEOUT')), limits.toolTimeoutMs);
    let res;
    try {
      res = await Promise.race([
        Promise.resolve().then(() =>
          toolbox.call(name, args, { signal: ctl.signal, timeoutMs: limits.toolTimeoutMs, conversationId, source: 'agent' }),
        ),
        new Promise((resolve) => {
          const onAbort = () =>
            resolve(
              signal?.aborted
                ? { ok: false, code: 'CANCELLED', error: 'The turn was cancelled.' }
                : { ok: false, code: 'TIMEOUT', error: `The tool did not answer within ${Math.round(limits.toolTimeoutMs / 1000)} s.` },
            );
          if (ctl.signal.aborted) onAbort();
          else ctl.signal.addEventListener('abort', onAbort, { once: true });
        }),
      ]);
    } catch (err) {
      res = { ok: false, code: 'TOOL_FAILED', error: err?.message || String(err) };
    } finally {
      clearTimeout(timer);
      unlink();
    }

    if (!res || typeof res !== 'object') res = { ok: false, code: 'TOOL_FAILED', error: 'The tool returned nothing.' };
    if (res.ok) {
      const fitted = fitJson(res.data, limits.maxToolResultChars);
      return finish(true, fitted.text, { summary: summarizeData(res.data), truncated: fitted.truncated, data: res.data });
    }
    const code = typeof res.code === 'string' ? res.code : 'TOOL_FAILED';
    const message = String(res.error || res.message || 'Tool failed.');
    return finish(false, errorResult(code, message, res.details), { code, summary: clip(`${code}: ${message}`, 160), detail: message });
  }

  return {
    list,
    call,
    get limitReached() {
      return limitReached;
    },
    get callCount() {
      return calls;
    },
  };
}

/** When few tool calls are left (a fifth of the limit, at least 3): early enough to run the experiment and answer. */
function budgetNote(left, max) {
  if (left > Math.max(3, Math.round(max / 5))) return '';
  if (left <= 0) return `\n\n[That was the last tool call of this answer (limit ${max}). Answer now with what you have and say what is still missing.]`;
  return `\n\n[Only ${left} of ${max} tool calls left in this answer. Use them for what decides the answer (the experiment, if it has not run), then answer.]`;
}

function confirmSummary(def, args) {
  const json = safeStringify(args);
  return `${def.name} ${clip(json === '{}' ? '' : json, 240)}`.trim();
}

/** Fields of a result that are shown apart, so they are not repeated in the list of field names. */
const INFO_APART = ['source', 'source_id', 'as_of', 'page_copy_at', 'read_by_app_at', 'warnings', 'assumptions'];
const ID = /^[a-z0-9_-]{1,40}$/;
/** The values of a tool's summary sentence (`summary_values`): a few short strings and numbers, nothing else. */
function summaryValues(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(values).slice(0, 6)) {
    if (!ID.test(k)) continue;
    if (typeof v === 'string') out[k] = clip(v, 160);
    else if (Number.isFinite(v)) out[k] = v;
  }
  return out;
}
const str = (v, max) => (typeof v === 'string' && v ? clip(v, max) : undefined);
/** Cut at the end of a word, so a name is not left in halves. */
function clipWords(text, max) {
  const s = String(text ?? '');
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.5 ? cut.slice(0, at) : cut).replace(/[\s,;:(]+$/, '')}…`;
}

/**
 * The short result of a tool as fields (the `info` of a tool_result event and of the saved tool call):
 *   kind: 'empty' | 'text' | 'list' | 'fields'
 *   text: the tool's own one-line summary (kind 'text'), as the tool wrote it (pt-BR)
 *   text_id, values: the same summary as a fixed id and its values (the tool's `summary_id` and `summary_values`),
 *     when the tool gives them: the screen writes the sentence in its language
 *   count: how many entries (kind 'list')
 *   keys: the first field names (kind 'fields')
 *   source, source_id: where the data comes from; source_id is a fixed id when the source has one (e.g. 'poe2db')
 *   as_of: the date of the data; page_copy_at, read_by_app_at: the two dates of a page read through a third party
 *   url: the https page the result came from; credits_used: what the call cost the player
 * Never the content of the result: a page text does not go in here.
 */
/**
 * What the screen can draw for this result (Build Lab): the kind of view and the ids it reads the data again with.
 * Ids only, never the content, so it is the same live and read back from disk.
 */
function viewRef(view) {
  if (!view || typeof view !== 'object' || typeof view.type !== 'string' || !ID.test(view.type)) return undefined;
  const out = { type: view.type };
  for (const k of ['build', 'experiment', 'matrix', 'a', 'b']) {
    if (typeof view[k] === 'string' && /^[a-z0-9][a-z0-9._-]{0,80}$/i.test(view[k])) out[k] = view[k];
  }
  return out;
}

function resultInfo(data) {
  if (data === null || data === undefined) return { kind: 'empty' };
  if (typeof data !== 'object') return { kind: 'text', text: clip(String(data), 160) };
  if (Array.isArray(data)) return { kind: 'list', count: data.length };
  const info =
    typeof data.summary === 'string' && data.summary
      ? { kind: 'text', text: clip(data.summary, 160) }
      : { kind: 'fields', keys: Object.keys(data).filter((k) => !INFO_APART.includes(k)).slice(0, 6).map((k) => clip(k, 40)) };
  const put = (k, v) => {
    if (v !== undefined) info[k] = v;
  };
  if (info.kind === 'text' && typeof data.summary_id === 'string' && ID.test(data.summary_id)) {
    info.text_id = data.summary_id;
    put('values', summaryValues(data.summary_values));
  }
  put('source', str(data.source, 200));
  put('source_id', typeof data.source_id === 'string' && ID.test(data.source_id) ? data.source_id : undefined);
  for (const k of ['as_of', 'page_copy_at', 'read_by_app_at']) put(k, str(data[k], 40));
  put('url', typeof data.url === 'string' && /^https:\/\/\S{1,500}$/.test(data.url) ? data.url : undefined);
  put('credits_used', Number.isFinite(data.credits_used) && data.credits_used > 0 ? data.credits_used : undefined);
  put('view', viewRef(data.view));
  return info;
}

/** The same short result as a pt-BR line: for whoever has no screen to write it (CLI, MCP, logs). */
function summaryText(info) {
  if (info.kind === 'empty') return 'ok';
  if (info.kind === 'text') return info.text;
  if (info.kind === 'list') return info.count === 1 ? '1 item' : `${info.count} itens`;
  const bits = [];
  if (info.keys?.length) bits.push(clip(info.keys.join(', '), 100));
  if (info.source) bits.push(`fonte: ${clipWords(info.source, 60)}`);
  if (info.as_of) bits.push(`de ${info.as_of}`);
  if (info.page_copy_at) bits.push(`cópia da página de ${info.page_copy_at}`);
  if (info.read_by_app_at) bits.push(`lida pelo app em ${info.read_by_app_at}`);
  return bits.join(' · ') || 'ok';
}

function summarizeData(data) {
  return summaryText(resultInfo(data));
}

module.exports = { createToolGate, createTurnRecorder, summarizeData, resultInfo };
