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
      recorder.addToolCall({
        type: 'tool_call',
        id,
        name,
        args: argError ? { _raw: clip(String(rawArgs), 500) } : args,
        ok,
        ...(extra.code ? { code: extra.code } : {}),
        summary,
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
        durationMs,
        ...(ok && extra.data !== undefined ? { data: extra.data } : {}),
        ...(!ok && extra.code ? { code: extra.code } : {}),
      });
      return { isError: !ok, text };
    };

    if (!def) {
      return finish(false, errorResult('UNKNOWN_TOOL', `There is no tool named "${name}".`), {
        code: 'UNKNOWN_TOOL',
        summary: `ferramenta desconhecida: ${clip(name, 60)}`,
      });
    }
    if (argError) {
      return finish(false, errorResult('INVALID_ARGS', argError), { code: 'INVALID_ARGS', summary: `argumentos inválidos: ${argError}` });
    }
    const problems = validate(def.inputSchema, args);
    if (problems.length) {
      return finish(false, errorResult('INVALID_ARGS', 'Arguments do not match the tool schema.', problems), {
        code: 'INVALID_ARGS',
        summary: `argumentos inválidos: ${clip(problems.join('; '), 160)}`,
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
          { code: 'DENIED_BY_USER', summary: 'recusado pelo jogador' },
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
    return finish(false, errorResult(code, message, res.details), { code, summary: clip(`${code}: ${message}`, 160) });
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

function confirmSummary(def, args) {
  const json = safeStringify(args);
  return `${def.name} ${clip(json === '{}' ? '' : json, 240)}`.trim();
}

function summarizeData(data) {
  if (data === null || data === undefined) return 'ok';
  if (typeof data === 'string') return clip(data, 160);
  if (typeof data !== 'object') return clip(String(data), 160);
  if (typeof data.summary === 'string' && data.summary) return clip(data.summary, 160);
  const bits = [];
  if (Array.isArray(data)) bits.push(`${data.length} itens`);
  else {
    const keys = Object.keys(data).filter((k) => !['source', 'as_of', 'warnings', 'assumptions'].includes(k));
    if (keys.length) bits.push(clip(keys.slice(0, 6).join(', '), 100));
    if (data.source) bits.push(`fonte: ${clip(String(data.source), 40)}`);
    if (data.as_of) bits.push(`de ${clip(String(data.as_of), 30)}`);
  }
  return bits.join(' · ') || 'ok';
}

module.exports = { createToolGate, createTurnRecorder, summarizeData };
