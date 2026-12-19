'use strict';

const { CopilotError, isCopilotError } = require('../../errors.cjs');
const { toOpenAIMessages } = require('../history.cjs');
const { clip, randomId } = require('../util.cjs');

const SECRET_NAME = 'openai-compatible.apiKey';

// Any endpoint that speaks the OpenAI Chat Completions API with tool calling:
// OpenAI itself, or a local server such as Ollama (http://localhost:11434/v1).
function createOpenAICompatibleProvider({ fetchImpl } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;

  return {
    id: 'openai-compatible',
    label: 'API compatível com OpenAI',
    secretName: SECRET_NAME,

    async status({ cfg, getSecret }) {
      const s = cfg.openaiCompatible;
      const host = hostOf(s.baseUrl);
      const egress = host
        ? isLoopback(s.baseUrl)
          ? `A conversa fica nesta máquina: vai para o servidor local em ${host}.`
          : `A conversa, o prompt de sistema, as definições e os resultados das ferramentas vão para ${host}.`
        : 'Nada sai da máquina até você configurar um endereço.';
      if (!s.baseUrl || !host) return { ready: false, reasonCode: 'NO_BASE_URL', reason: 'Falta o endereço do servidor (base URL).', egress };
      if (!s.model) return { ready: false, reasonCode: 'NO_MODEL', reason: 'Falta o nome do modelo.', egress };
      if (!isLoopback(s.baseUrl)) {
        let key = '';
        try {
          key = (await getSecret?.(SECRET_NAME)) || '';
        } catch {
          key = '';
        }
        if (!key) return { ready: false, reasonCode: 'NO_API_KEY', reason: 'Falta a chave da API.', model: s.model, egress };
      }
      return { ready: true, model: s.model, egress };
    },

    /** This provider has no default model: without one it is not ready (NO_MODEL). */
    modelInfo({ cfg }) {
      const configured = String(cfg.openaiCompatible.model || '');
      return { configured, effective: configured || null, source: configured ? 'settings' : 'missing' };
    },

    async run(req) {
      const { cfg, system, selection, userText, gate, recorder, signal, limits, redactor } = req;
      const s = cfg.openaiCompatible;
      const { url, headers } = await endpoint(req);

      const defs = await gate.list();
      const tools = defs.map((d) => ({ type: 'function', function: { name: d.name, description: d.description, parameters: d.inputSchema } }));
      const toolNames = new Set(defs.map((d) => d.name));
      const messages = [
        { role: 'system', content: system },
        ...toOpenAIMessages(selection, limits, toolNames),
        { role: 'user', content: userText },
      ];
      const usage = { input_tokens: 0, output_tokens: 0 };
      let finalPass = false;
      let stopReason = 'stop';
      let servedBy = s.model;

      for (let iter = 0; iter < limits.maxToolSteps + 4; iter++) {
        const body = { model: s.model, messages, stream: true, stream_options: { include_usage: true } };
        if (s.maxTokens) body.max_tokens = s.maxTokens;
        // The player's choice in the chat; servers that do not know the field should ignore it, and one that refuses it says so.
        if (['low', 'medium', 'high'].includes(s.effort)) body.reasoning_effort = s.effort;
        if (tools.length) {
          body.tools = tools;
          body.tool_choice = finalPass ? 'none' : 'auto';
        }

        let res;
        try {
          res = await doFetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
        } catch (err) {
          if (signal?.aborted) throw new CopilotError('CANCELLED', 'Cancelado.');
          throw new CopilotError('NETWORK', `Sem conexão com ${hostOf(url)}: ${redactor.redact(clip(err?.message, 200))}`, { detail: redactor.redact(clip(err?.message, 200)) });
        }
        if (!res.ok) throw await httpError(res, redactor);

        const acc = new Map();
        let stepText = '';
        let finish = null;
        try {
          for await (const data of sseData(res.body)) {
            if (data === '[DONE]') break;
            let j;
            try {
              j = JSON.parse(data);
            } catch {
              continue;
            }
            if (j.error) {
              const detail = redactor.redact(clip(j.error.message || JSON.stringify(j.error), 300));
              throw new CopilotError('PROVIDER_ERROR', detail, { detail });
            }
            if (j.model) servedBy = j.model;
            if (j.usage) {
              usage.input_tokens += j.usage.prompt_tokens || 0;
              usage.output_tokens += j.usage.completion_tokens || 0;
            }
            const choice = j.choices?.[0];
            if (!choice) continue;
            const delta = choice.delta || {};
            if (typeof delta.content === 'string' && delta.content) {
              stepText += delta.content;
              recorder.appendText(delta.content);
            }
            for (const tc of delta.tool_calls || []) {
              const idx = Number.isInteger(tc.index) ? tc.index : acc.size;
              const cur = acc.get(idx) || { id: '', name: '', args: '' };
              if (tc.id) cur.id = tc.id;
              if (tc.function?.name) cur.name += tc.function.name;
              if (typeof tc.function?.arguments === 'string') cur.args += tc.function.arguments;
              else if (tc.function?.arguments && typeof tc.function.arguments === 'object') cur.args = JSON.stringify(tc.function.arguments);
              acc.set(idx, cur);
            }
            if (choice.finish_reason) finish = choice.finish_reason;
          }
        } catch (err) {
          if (signal?.aborted) throw new CopilotError('CANCELLED', 'Cancelado.');
          if (isCopilotError(err)) throw err;
          throw new CopilotError('NETWORK', `A conexão caiu durante a resposta: ${redactor.redact(clip(err?.message, 200))}`, { detail: redactor.redact(clip(err?.message, 200)) });
        }

        stopReason = finish || 'stop';
        const calls = [...acc.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => ({ ...c, id: c.id || randomId('call') }));
        if (!calls.length) break;
        if (finish === 'length') throw new CopilotError('MAX_TOKENS', 'A resposta do modelo foi cortada no meio de uma chamada de ferramenta (limite de tokens).');

        messages.push({
          role: 'assistant',
          content: stepText || null,
          tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args || '{}' } })),
        });
        for (const c of calls) {
          const r = await gate.call(c.name, c.args, { callId: c.id });
          messages.push({ role: 'tool', tool_call_id: c.id, content: r.text });
        }
        if (signal?.aborted) throw new CopilotError('CANCELLED', 'Cancelado.');
        if (gate.limitReached) {
          if (finalPass) break;
          finalPass = true;
        }
      }
      return { model: servedBy, usage, stopReason };
    },

    async test(req) {
      const { url, headers } = await endpoint(req);
      const s = req.cfg.openaiCompatible;
      let res;
      try {
        res = await doFetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({ model: s.model, messages: [{ role: 'user', content: 'Reply with exactly: OK' }], max_tokens: 16 }),
          signal: req.signal,
        });
      } catch (err) {
        throw new CopilotError('NETWORK', `Sem conexão com ${hostOf(url)}: ${req.redactor.redact(clip(err?.message, 200))}`, { detail: req.redactor.redact(clip(err?.message, 200)) });
      }
      if (!res.ok) throw await httpError(res, req.redactor);
      const j = await res.json();
      return { model: j.model || s.model, text: clip(j.choices?.[0]?.message?.content || '', 200) };
    },
  };

  async function endpoint({ cfg, getSecret, redactor }) {
    const s = cfg.openaiCompatible;
    if (!s.baseUrl || !hostOf(s.baseUrl)) throw new CopilotError('NO_BASE_URL', 'Falta o endereço do servidor (base URL).');
    if (!s.model) throw new CopilotError('NO_MODEL', 'Falta o nome do modelo.');
    const key = (await getSecret?.(SECRET_NAME)) || '';
    if (!key && !isLoopback(s.baseUrl)) throw new CopilotError('NO_API_KEY', 'Falta a chave da API.');
    if (key) redactor.add(key);
    const headers = { 'content-type': 'application/json', accept: 'text/event-stream, application/json' };
    if (key) headers.authorization = `Bearer ${key}`;
    return { url: `${s.baseUrl.replace(/\/+$/, '')}/chat/completions`, headers };
  }
}

async function httpError(res, redactor) {
  let text = '';
  try {
    text = await res.text();
  } catch {
    text = '';
  }
  const detail = redactor.redact(clip(text.replace(/\s+/g, ' '), 300));
  const code = res.status === 401 || res.status === 403 ? 'AUTH_FAILED' : res.status === 429 ? 'RATE_LIMITED' : res.status >= 500 ? 'PROVIDER_ERROR' : 'BAD_REQUEST';
  return new CopilotError(code, `O servidor respondeu ${res.status}: ${detail}`, { detail: `HTTP ${res.status}${detail ? `: ${detail}` : ''}` });
}

// Yields the payload of each `data:` line of a server-sent event stream.
async function* sseData(body) {
  if (!body) return;
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, '');
      buf = buf.slice(nl + 1);
      if (line.startsWith('data:')) yield line.slice(5).trimStart();
    }
  }
  buf += decoder.decode();
  const last = buf.replace(/\r$/, '');
  if (last.startsWith('data:')) yield last.slice(5).trimStart();
}

function hostOf(url) {
  if (!url) return '';
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

function isLoopback(url) {
  try {
    const h = new URL(url).hostname.replace(/^\[|\]$/g, '');
    return h === 'localhost' || h === '::1' || /^127\./.test(h) || h.endsWith('.localhost');
  } catch {
    return false;
  }
}

module.exports = { createOpenAICompatibleProvider, sseData, isLoopback };
