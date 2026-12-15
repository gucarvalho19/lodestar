'use strict';

const sdk = require('@anthropic-ai/sdk');
const { CopilotError, isCopilotError } = require('../../errors.cjs');
const { toAnthropicMessages } = require('../history.cjs');
const { clip } = require('../util.cjs');

const Anthropic = sdk.Anthropic || sdk.default;

// Models that accept server-side refusal fallbacks (`fallbacks: "default"`).
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

// output_config.effort is rejected by some older models.
function supportsEffort(model) {
  return !/^claude-(3|haiku-4|sonnet-4-5|sonnet-4-2|opus-4-1|opus-4-2)/.test(model);
}

const SECRET_NAME = 'anthropic.apiKey';

function createAnthropicProvider() {
  return {
    id: 'anthropic',
    label: 'Anthropic API',
    secretName: SECRET_NAME,

    async status({ cfg, getSecret }) {
      const model = cfg.anthropic.model;
      let key = '';
      try {
        key = (await getSecret?.(SECRET_NAME)) || '';
      } catch {
        key = '';
      }
      const host = hostOf(cfg.anthropic.baseUrl) || 'api.anthropic.com';
      const egress = `A conversa, o prompt de sistema, as definições e os resultados das ferramentas vão para ${host} com a sua chave da API.`;
      if (!key) return { ready: false, reasonCode: 'NO_API_KEY', reason: 'Falta a chave da API da Anthropic.', model, egress };
      return { ready: true, model, egress };
    },

    /** No model set = the agent's default (config.cjs DEFAULTS.anthropic.model). */
    modelInfo({ cfg, raw }) {
      const configured = String(raw?.anthropic?.model || '');
      return { configured, effective: cfg.anthropic.model || null, source: configured ? 'settings' : 'agent-default' };
    },

    async run(req) {
      const { cfg, system, selection, userText, gate, recorder, signal, limits, log, redactor } = req;
      const settings = cfg.anthropic;
      const client = await makeClient(req);
      const model = settings.model;

      const defs = await gate.list();
      const tools = defs.map((d) => ({
        name: d.name,
        description: d.description,
        input_schema: d.inputSchema,
        ...(settings.eagerInputStreaming ? { eager_input_streaming: true } : {}),
      }));
      const toolNames = new Set(defs.map((d) => d.name));
      const messages = [...toAnthropicMessages(selection, limits, toolNames), { role: 'user', content: [{ type: 'text', text: userText }] }];

      const useFallbacks = settings.fallbacks && !settings.baseUrl && FALLBACK_MODELS.has(model);
      const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      let finalPass = false;
      let retries = 0;
      let servedBy = model;
      let stopReason = 'end_turn';

      for (let iter = 0; iter < limits.maxToolSteps + 4; iter++) {
        const params = {
          model,
          max_tokens: settings.maxTokens,
          system: [{ type: 'text', text: system }],
          messages,
          cache_control: { type: 'ephemeral' },
        };
        if (tools.length) {
          params.tools = tools;
          if (finalPass) params.tool_choice = { type: 'none' };
        }
        if (settings.effort && supportsEffort(model)) params.output_config = { effort: settings.effort };

        let message;
        try {
          const stream = useFallbacks
            ? client.beta.messages.stream({ ...params, betas: [FALLBACK_BETA], fallbacks: 'default' }, { signal })
            : client.messages.stream(params, { signal });
          for await (const event of stream) {
            if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') recorder.appendText(event.delta.text);
          }
          message = await stream.finalMessage();
          retries = 0;
        } catch (err) {
          if (signal?.aborted) throw new CopilotError('CANCELLED', 'Cancelado.');
          // With eager input streaming the SDK may fail to parse a tool input,
          // and a connection can drop mid-stream. Neither is an APIError: re-issue
          // the request a couple of times. API errors are final.
          if (!(err instanceof sdk.APIError) && retries++ < 2) {
            log?.warn?.(`[copilot] anthropic: resposta incompleta, repetindo (${redactor.redact(err?.message)})`);
            continue;
          }
          throw mapError(err, redactor);
        }

        addUsage(usage, message.usage);
        if (message.model) servedBy = message.model;
        stopReason = message.stop_reason || 'end_turn';

        if (stopReason === 'refusal') {
          if (!recorder.text().trim()) recorder.appendText('Não posso ajudar com esse pedido.');
          break;
        }
        if (stopReason === 'pause_turn') {
          messages.push({ role: 'assistant', content: message.content });
          continue;
        }
        const toolUses = message.content.filter((b) => b.type === 'tool_use');
        if (!toolUses.length) break;
        if (stopReason === 'max_tokens') {
          throw new CopilotError('MAX_TOKENS', 'A resposta do modelo foi cortada no meio de uma chamada de ferramenta (limite de tokens).');
        }

        messages.push({ role: 'assistant', content: message.content });
        const results = [];
        for (const tu of toolUses) {
          const r = await gate.call(tu.name, tu.input, { callId: tu.id });
          results.push({ type: 'tool_result', tool_use_id: tu.id, content: r.text, ...(r.isError ? { is_error: true } : {}) });
        }
        messages.push({ role: 'user', content: results });
        if (signal?.aborted) throw new CopilotError('CANCELLED', 'Cancelado.');
        if (gate.limitReached) {
          if (finalPass) break;
          finalPass = true;
        }
      }

      return { model: servedBy, usage, stopReason };
    },

    async test(req) {
      const client = await makeClient(req);
      const settings = req.cfg.anthropic;
      try {
        const msg = await client.messages.create(
          {
            model: settings.model,
            max_tokens: 64,
            messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
            ...(settings.effort && supportsEffort(settings.model) ? { output_config: { effort: 'low' } } : {}),
          },
          { signal: req.signal },
        );
        const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
        return { model: msg.model, text: clip(text, 200) };
      } catch (err) {
        throw mapError(err, req.redactor);
      }
    },
  };
}

async function makeClient({ cfg, getSecret, redactor }) {
  const key = (await getSecret?.(SECRET_NAME)) || '';
  if (!key) throw new CopilotError('NO_API_KEY', 'Falta a chave da API da Anthropic.');
  redactor.add(key);
  return new Anthropic({
    apiKey: key,
    ...(cfg.anthropic.baseUrl ? { baseURL: cfg.anthropic.baseUrl } : {}),
    maxRetries: 2,
    timeout: 10 * 60_000,
    // The SDK reports OS, CPU and runtime version by default; the app sends
    // no machine details it doesn't need.
    defaultHeaders: { 'x-stainless-os': null, 'x-stainless-arch': null, 'x-stainless-runtime': null, 'x-stainless-runtime-version': null },
  });
}

function addUsage(total, u) {
  if (!u) return;
  for (const k of Object.keys(total)) if (Number.isFinite(u[k])) total[k] += u[k];
}

function mapError(err, redactor) {
  if (isCopilotError(err)) return err;
  const msg = redactor.redact(clip(err?.message || String(err), 400));
  if (err instanceof sdk.APIUserAbortError) return new CopilotError('CANCELLED', 'Cancelado.');
  if (err instanceof sdk.AuthenticationError) return new CopilotError('AUTH_FAILED', `A Anthropic recusou a chave: ${msg}`, { detail: msg });
  if (err instanceof sdk.PermissionDeniedError) return new CopilotError('AUTH_FAILED', `Sem permissão na Anthropic: ${msg}`, { detail: msg });
  if (err instanceof sdk.RateLimitError) return new CopilotError('RATE_LIMITED', `Limite de uso da Anthropic atingido: ${msg}`, { detail: msg });
  if (err instanceof sdk.NotFoundError) return new CopilotError('BAD_REQUEST', `Modelo ou endpoint não encontrado: ${msg}`, { detail: msg });
  if (err instanceof sdk.BadRequestError) return new CopilotError('BAD_REQUEST', `Pedido recusado pela Anthropic: ${msg}`, { detail: msg });
  if (err instanceof sdk.APIConnectionError) return new CopilotError('NETWORK', `Sem conexão com a Anthropic: ${msg}`, { detail: msg });
  if (err instanceof sdk.APIError) return new CopilotError('PROVIDER_ERROR', `Erro da Anthropic: ${msg}`, { detail: msg });
  return new CopilotError('PROVIDER_ERROR', msg, { detail: msg });
}

function hostOf(url) {
  if (!url) return '';
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

module.exports = { createAnthropicProvider, supportsEffort, FALLBACK_MODELS };
