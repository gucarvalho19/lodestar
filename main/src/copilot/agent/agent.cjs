'use strict';

const { CopilotError, isCopilotError } = require('../errors.cjs');
const { resolveConfig } = require('./config.cjs');
const { createEventChannel } = require('./event-channel.cjs');
const { createConversationStore, cleanMode, DEFAULT_MODE } = require('./conversation-store.cjs');
const { createToolGate, createTurnRecorder } = require('./tool-gate.cjs');
const { selectHistory } = require('./history.cjs');
const { systemPrompt, buildUserText } = require('./system-prompt.cjs');
const { createRedactor } = require('./redact.cjs');
const { fitJson, safeStringify } = require('./truncate.cjs');
const { randomId, conversationIdNew, isValidConversationId, nowIso, clip } = require('./util.cjs');
const { createClaudeCodeProvider } = require('./providers/claude-code.cjs');
const { createAnthropicProvider } = require('./providers/anthropic.cjs');
const { createOpenAICompatibleProvider } = require('./providers/openai-compatible.cjs');

const AUTO_ORDER = ['claude-code', 'anthropic', 'openai-compatible'];
const MAX_TEXT_CHARS = 20_000;
const MAX_STORED_CONTEXT_CHARS = 20_000;
const WIKI_OFF_NOTE =
  'The player turned the wiki lookup off in the copilot settings: search_wiki and get_wiki_page are not available, and neither are the patch-note tools (list_game_patches, get_patch_notes, search_patch_notes), which read the same wiki. Use the local game data only. When it does not cover the question, say so and that the wiki lookup is off (it can be turned on in the copilot settings).';

/** The wiki is off, but the official forum (D37) is on with the player's key: the patch-note tools stay. */
const WIKI_OFF_FORUM_NOTE =
  'The player turned the wiki lookup off in the copilot settings: search_wiki and get_wiki_page are not available. The patch-note tools (list_game_patches, get_patch_notes, search_patch_notes) still work, from the official forum alone (read through Firecrawl with the player\'s key; an official post not saved yet costs the player 1 credit). For mechanics, use the local game data; when it does not cover the question, say so and that the wiki lookup is off (it can be turned on in the copilot settings).';

// The copilot agent: talks to a model, lets it call the copilot tools and
// streams the answer back as events.
//
//   const agent = createAgent({ toolbox, dataDir, getConfig, getSecret, log, notes });
//   for await (const ev of agent.send({ conversationId, text, context })) { ... }
//
// Events: start, text_delta, tool_call, confirm_request, tool_result, then
// exactly one of done | error. See docs/copiloto/agente.md.
//
// notes: the player notes service (main/src/copilot/notes/notes.cjs; default
// toolbox.services.notes). Its block goes in front of every message sent to
// a provider, so every provider sees it without calling a tool.
function createAgent({ toolbox, dataDir, getConfig, getSecret, log, providers: extraProviders = [], serverVersion, notes } = {}) {
  const notesService = notes === undefined ? toolbox?.services?.notes || null : notes;
  const redactor = createRedactor();
  const safeLog = {
    info: (m) => log?.info?.(redactor.redact(m)),
    warn: (m) => log?.warn?.(redactor.redact(m)),
    error: (m) => log?.error?.(redactor.redact(m)),
  };
  const getSecretTracked = async (name) => {
    let v = '';
    try {
      v = (await getSecret?.(name)) || '';
    } catch {
      v = '';
    }
    redactor.add(v);
    return v;
  };

  const store = createConversationStore({ dataDir, log: safeLog });
  const providerMap = new Map();
  for (const p of [
    createClaudeCodeProvider({ serverVersion }),
    createAnthropicProvider(),
    createOpenAICompatibleProvider(),
    ...extraProviders,
  ]) {
    providerMap.set(p.id, p);
  }

  const active = new Map(); // conversationId -> { controller, done: Promise }
  const pending = new Map(); // confirmation id -> { resolve, conversationId }

  // message: the pt-BR sentence, for whoever has no screen (CLI, MCP, logs). details: the same error as fields, for a
  // screen that writes the sentence in its own language from `code`. Always an object in an event made here, so a
  // screen can tell it from an error saved before this field existed.
  function errorEvent(code, message, details) {
    return { type: 'error', code, message: redactor.redact(message), details: errorDetails(details) };
  }

  /** Only the fields a screen uses: reason (a finer code), detail (text from a provider or an exception), numbers. */
  function errorDetails(d) {
    const out = {};
    if (!d || typeof d !== 'object') return out;
    if (typeof d.reason === 'string' && /^[A-Z0-9_]{1,40}$/.test(d.reason)) out.reason = d.reason;
    if (typeof d.detail === 'string' && d.detail) out.detail = redactor.redact(clip(d.detail, 400));
    if (typeof d.provider === 'string' && d.provider) out.provider = clip(d.provider, 60);
    for (const k of ['seconds', 'limit']) if (Number.isFinite(d[k])) out[k] = d[k];
    return out;
  }

  function immediateError(conversationId, code, message, details) {
    const ch = createEventChannel();
    ch.push(errorEvent(code, message, details));
    ch.close();
    const it = ch.iterator;
    it.conversationId = conversationId || null;
    return it;
  }

  async function statusOf(provider, cfg) {
    try {
      return await provider.status({ cfg, getSecret: getSecretTracked });
    } catch (err) {
      return { ready: false, reasonCode: 'STATUS_FAILED', reason: redactor.redact(err?.message || String(err)) };
    }
  }

  async function pickProvider(cfg, wanted) {
    const id = wanted || cfg.provider || 'auto';
    if (id !== 'auto') {
      const p = providerMap.get(id);
      if (!p) throw new CopilotError('UNKNOWN_PROVIDER', `Provedor desconhecido: ${id}`, { provider: String(id) });
      return { provider: p, status: await statusOf(p, cfg) };
    }
    let first = null;
    for (const pid of AUTO_ORDER) {
      const p = providerMap.get(pid);
      if (!p) continue;
      const status = await statusOf(p, cfg);
      if (!first) first = { provider: p, status };
      if (status.ready) return { provider: p, status };
    }
    if (!first) throw new CopilotError('NO_PROVIDER', 'Nenhum provedor de IA disponível.');
    return {
      provider: first.provider,
      status: { ...first.status, ready: false, reasonCode: 'NO_PROVIDER_READY', reason: 'Nenhum provedor de IA está pronto. Instale o Claude Code ou configure uma chave de API.' },
    };
  }

  function requestConfirmationFor(conversationId, emit) {
    return ({ id, name, args, summary, timeoutMs, signal }) =>
      new Promise((resolve) => {
        let settled = false;
        const finish = (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          pending.delete(id);
          resolve(value);
        };
        const onAbort = () => finish(false);
        const timer = setTimeout(() => finish(false), timeoutMs);
        if (signal?.aborted) return finish(false);
        signal?.addEventListener('abort', onAbort, { once: true });
        pending.set(id, { resolve: finish, conversationId });
        emit({ type: 'confirm_request', id, name, args, summary });
      });
  }

  function send({ conversationId, text, context, provider: providerId } = {}) {
    if (conversationId !== undefined && conversationId !== null && !isValidConversationId(conversationId)) {
      return immediateError(null, 'BAD_ID', 'Identificador de conversa inválido.');
    }
    const convId = conversationId || conversationIdNew();
    if (typeof text !== 'string' || !text.trim()) return immediateError(convId, 'BAD_INPUT', 'A mensagem está vazia.', { reason: 'EMPTY' });
    if (text.length > MAX_TEXT_CHARS) return immediateError(convId, 'BAD_INPUT', `A mensagem passa de ${MAX_TEXT_CHARS} caracteres.`, { reason: 'TOO_LONG', limit: MAX_TEXT_CHARS });
    if (active.has(convId)) return immediateError(convId, 'BUSY', 'Essa conversa ainda está respondendo. Espere ou cancele.');

    const controller = new AbortController();
    const channel = createEventChannel({
      onReturn: () => {
        if (!controller.signal.aborted) controller.abort(new CopilotError('CANCELLED', 'Cancelado.'));
      },
    });
    const entry = { controller, done: null };
    active.set(convId, entry);
    const emit = (ev) => channel.push(ev);

    entry.done = runTurn({ convId, text, context, providerId, controller, emit })
      .catch((err) => {
        safeLog.error(`[copilot] turno falhou: ${err?.stack || err}`);
        emit(errorEvent('INTERNAL', `Erro interno: ${err?.message || err}`, { detail: String(err?.message || err) }));
      })
      .finally(() => {
        if (active.get(convId) === entry) active.delete(convId);
        for (const [id, p] of pending) if (p.conversationId === convId) p.resolve(false);
        channel.close();
      });

    const it = channel.iterator;
    it.conversationId = convId;
    return it;
  }

  async function runTurn({ convId, text, context, providerId, controller, emit }) {
    const cfg = await resolveConfig(getConfig);
    const limits = cfg.limits;
    const signal = controller.signal;

    let picked;
    try {
      picked = await pickProvider(cfg, providerId);
    } catch (err) {
      emit(errorEvent(err.code || 'NO_PROVIDER', err.message, err.details));
      return;
    }
    const { provider, status } = picked;
    if (!status.ready) {
      emit(errorEvent(status.reasonCode === 'NO_PROVIDER_READY' ? 'NO_PROVIDER_READY' : 'PROVIDER_NOT_READY', status.reason || 'Provedor não está pronto.', notReadyDetails(status)));
      return;
    }

    let conv = await store.load(convId);
    const createdNew = !conv;
    if (!conv) {
      conv = { id: convId, title: '', createdAt: nowIso(), updatedAt: nowIso(), lastProvider: null, messages: [] };
      // Kept apart from the stored context, which can be cut when it is large.
      conv.mode = cleanMode(context?.mode) || DEFAULT_MODE;
    }
    const prior = conv.messages.slice();
    const userMsg = { id: randomId('m'), role: 'user', text, createdAt: nowIso() };
    const storedContext = storableContext(context);
    if (storedContext !== undefined) userMsg.context = storedContext;
    conv.messages.push(userMsg);
    if (!conv.title) conv.title = clip(text.replace(/\s+/g, ' ').trim(), 80);
    conv.updatedAt = userMsg.createdAt;
    conv.lastProvider = provider.id;
    await store.save(conv);

    // Player notes: read now, sent only with this message, never stored in the conversation. A failure here never
    // stops the turn. The same redaction as everything else that leaves the machine applies.
    let notesBlock = '';
    let notesInfo = null;
    if (notesService && typeof notesService.contextBlock === 'function') {
      try {
        const block = await notesService.contextBlock();
        notesBlock = redactor.redact(String(block?.text || ''));
        notesInfo = block?.info || null;
      } catch (err) {
        safeLog.warn(`[copilot] notas do jogador ilegíveis; o turno segue sem elas: ${err?.message || err}`);
      }
    }

    // PoB2 newer than the checked versions: one line in <app_context> of this message (never stored), so the model
    // can say so when a number or an error looks odd. The engine decides; without an engine there is no line.
    let turnContext = context;
    try {
      const pobNote = toolbox?.services?.engine?.pobVersionNote?.();
      if (typeof pobNote === 'string' && pobNote) {
        turnContext = { ...(context && typeof context === 'object' && !Array.isArray(context) ? context : {}), pob_version_note: pobNote };
      }
    } catch (err) {
      safeLog.warn(`[copilot] aviso de versão do PoB2 indisponível: ${err?.message || err}`);
    }

    // How up to date the knowledge base is (D34): the newest game patch known, the player's PoB2 and the patches that
    // came out after it, as one line in <app_context> of this message (never stored). Read from what is saved: this
    // asks nothing. Without the service, or before the first check, there is no line.
    try {
      const freshNote = toolbox?.services?.freshness?.contextNote?.();
      if (typeof freshNote === 'string' && freshNote) {
        turnContext = { ...(turnContext && typeof turnContext === 'object' && !Array.isArray(turnContext) ? turnContext : {}), knowledge_freshness: freshNote };
      }
    } catch (err) {
      safeLog.warn(`[copilot] estado da base de conhecimento indisponível: ${err?.message || err}`);
    }

    // Wiki lookup turned off in the settings: its two tools are not offered (the toolbox leaves them out), and the
    // static system prompt still names them, so this message says they are not there. The patch-note tools leave with
    // it unless the official forum is on with the player's key (D37).
    try {
      if (toolbox?.services?.wiki?.isEnabled?.() === false) {
        const patchesOn = toolbox?.services?.patches?.isEnabled?.() === true;
        turnContext = { ...(turnContext && typeof turnContext === 'object' && !Array.isArray(turnContext) ? turnContext : {}), wiki_note: patchesOn ? WIKI_OFF_FORUM_NOTE : WIKI_OFF_NOTE };
      }
    } catch (err) {
      safeLog.warn(`[copilot] estado da wiki indisponível: ${err?.message || err}`);
    }

    // How many tool calls this answer may make, for the model to plan with (never stored, like the lines above).
    turnContext = { ...(turnContext && typeof turnContext === 'object' && !Array.isArray(turnContext) ? turnContext : {}), tool_call_limit: limits.maxToolSteps };

    emit({ type: 'start', conversationId: convId, provider: provider.id, model: status.model || null, newConversation: createdNew, ...(notesInfo ? { notes: notesInfo } : {}) });
    safeLog.info(`[copilot] turno ${convId}: provedor ${provider.id}`);

    const recorder = createTurnRecorder(emit);
    const gate = createToolGate({
      toolbox,
      limits,
      writeTools: cfg.writeTools,
      emit,
      recorder,
      requestConfirmation: requestConfirmationFor(convId, emit),
      signal,
      conversationId: convId,
      log: safeLog,
    });

    const started = Date.now();
    const timer = setTimeout(() => {
      if (!signal.aborted) controller.abort(new CopilotError('TIMEOUT', `A resposta passou do tempo limite (${Math.round(limits.turnTimeoutMs / 1000)} s).`, { seconds: Math.round(limits.turnTimeoutMs / 1000) }));
    }, limits.turnTimeoutMs);

    let result = null;
    let failure = null;
    try {
      result = await provider.run({
        cfg,
        system: systemPrompt(),
        selection: selectHistory(prior, limits),
        userText: buildUserText(text, turnContext, { maxContextChars: limits.contextChars, notesBlock }),
        gate,
        recorder,
        signal,
        limits,
        getSecret: getSecretTracked,
        redactor,
        log: safeLog,
      });
    } catch (err) {
      failure = err;
    } finally {
      clearTimeout(timer);
    }

    if (failure && signal.aborted && isCopilotError(signal.reason)) failure = signal.reason;
    else if (!failure && signal.aborted) failure = isCopilotError(signal.reason) ? signal.reason : new CopilotError('CANCELLED', 'Cancelado.');

    const assistantMsg = {
      id: randomId('m'),
      role: 'assistant',
      parts: recorder.parts,
      text: recorder.text(),
      status: failure ? (failure.code === 'CANCELLED' ? 'cancelled' : 'error') : result?.stopReason === 'step_limit' || gate.limitReached ? 'step_limit' : 'complete',
      provider: provider.id,
      model: result?.model || status.model || null,
      usage: result?.usage || null,
      createdAt: nowIso(),
      durationMs: Date.now() - started,
    };
    if (failure) {
      assistantMsg.error = {
        code: isCopilotError(failure) ? failure.code : 'PROVIDER_ERROR',
        message: redactor.redact(clip(failure.message || String(failure), 500)),
        // An exception that is not ours is all detail: there is no sentence of the app in it.
        details: errorDetails(isCopilotError(failure) ? failure.details : { detail: failure.message || String(failure) }),
      };
    }
    conv.messages.push(assistantMsg);
    conv.updatedAt = assistantMsg.createdAt;
    try {
      await store.save(conv);
    } catch (err) {
      safeLog.error(`[copilot] não consegui salvar a conversa ${convId}: ${err?.message}`);
    }

    safeLog.info(
      `[copilot] turno ${convId} ${assistantMsg.status} em ${assistantMsg.durationMs} ms; ferramentas: ${gate.callCount}; tokens: ${safeStringify(assistantMsg.usage)}`,
    );

    if (failure) emit({ type: 'error', ...assistantMsg.error });
    else emit({ type: 'done', message: assistantMsg, usage: assistantMsg.usage });
  }

  function cancel(conversationId) {
    const entry = active.get(conversationId);
    if (!entry) return false;
    if (!entry.controller.signal.aborted) entry.controller.abort(new CopilotError('CANCELLED', 'Cancelado.'));
    return true;
  }

  function confirm(id, approved) {
    const p = pending.get(id);
    if (!p) return false;
    p.resolve(approved === true);
    return true;
  }

  async function listConversations() {
    return store.list();
  }

  async function getConversation(id) {
    if (!isValidConversationId(id)) return null;
    return store.load(id);
  }

  async function deleteConversation(id) {
    if (!isValidConversationId(id)) return false;
    const entry = active.get(id);
    if (entry) {
      cancel(id);
      await entry.done?.catch(() => {});
    }
    return store.remove(id);
  }

  /** The settings as the app gave them, before the defaults (to tell "set by the player" from "default"). */
  async function rawConfig() {
    try {
      const raw = await getConfig?.();
      return raw && typeof raw === 'object' ? raw : {};
    } catch {
      return {};
    }
  }

  function modelInfoOf(provider, cfg, raw) {
    if (typeof provider?.modelInfo !== 'function') return null;
    try {
      const m = provider.modelInfo({ cfg, raw }) || {};
      return { configured: String(m.configured || ''), effective: m.effective ? String(m.effective) : null, source: m.source || null };
    } catch {
      return null;
    }
  }

  /**
   * Which model answers for a provider (default: the chosen one), with no I/O and no model call:
   * { provider, configured, effective, source }. configured '' = the player set none; source says where the effective
   * one comes from: 'settings', 'agent-default' (anthropic), 'cli-default' (claude-code: effective is null until the
   * CLI ran once in this session and said its model) or 'missing' (openai-compatible has no default).
   */
  async function modelInfo(id) {
    const cfg = await resolveConfig(getConfig);
    const pid = id || (cfg.provider && cfg.provider !== 'auto' ? cfg.provider : null);
    const info = pid ? modelInfoOf(providerMap.get(pid), cfg, await rawConfig()) : null;
    return { provider: pid || null, configured: '', effective: null, source: null, ...(info || {}) };
  }

  async function providers() {
    const cfg = await resolveConfig(getConfig);
    const raw = await rawConfig();
    const out = [];
    for (const p of providerMap.values()) {
      const s = await statusOf(p, cfg);
      const info = modelInfoOf(p, cfg, raw);
      out.push({
        id: p.id,
        label: p.label,
        ready: !!s.ready,
        ...(s.ready ? {} : { reasonCode: s.reasonCode || 'NOT_READY', reason: s.reason || '' }),
        model: s.model || null,
        ...(info ? { modelConfigured: info.configured, modelEffective: info.effective, modelSource: info.source } : {}),
        egress: s.egress || '',
        ...(s.details ? { details: s.details } : {}),
        needsSecret: p.secretName || null,
      });
    }
    let chosen = cfg.provider && cfg.provider !== 'auto' ? cfg.provider : null;
    if (!chosen) chosen = AUTO_ORDER.find((id) => out.find((o) => o.id === id)?.ready) || null;
    for (const o of out) o.default = o.id === chosen;
    return out;
  }

  async function testProvider(id) {
    const cfg = await resolveConfig(getConfig);
    const p = providerMap.get(id);
    if (!p) return { ok: false, provider: id, code: 'UNKNOWN_PROVIDER', error: `Provedor desconhecido: ${id}`, details: errorDetails({ provider: String(id) }) };
    const s = await statusOf(p, cfg);
    if (!s.ready) return { ok: false, provider: id, code: s.reasonCode || 'NOT_READY', error: s.reason || 'Provedor não está pronto.', details: errorDetails(notReadyDetails(s)) };
    const started = Date.now();
    const signal = AbortSignal.timeout(120_000);
    const recorder = createTurnRecorder(() => {});
    const gate = createToolGate({
      toolbox: { list: () => [], call: async () => ({ ok: false, code: 'UNAVAILABLE', error: 'no tools in a provider test' }) },
      limits: cfg.limits,
      writeTools: [],
      emit: () => {},
      recorder,
      requestConfirmation: async () => false,
      signal,
      conversationId: 'provider-test',
      log: safeLog,
    });
    try {
      const r = await p.test({
        cfg,
        system: 'You are a connectivity check. Follow the user instruction exactly.',
        selection: { turns: [], digest: null },
        userText: 'Reply with exactly: OK',
        gate,
        recorder,
        signal,
        limits: cfg.limits,
        getSecret: getSecretTracked,
        redactor,
        log: safeLog,
      });
      return { ok: true, provider: id, model: r?.model || s.model || null, latencyMs: Date.now() - started, text: r?.text || '' };
    } catch (err) {
      return {
        ok: false,
        provider: id,
        code: isCopilotError(err) ? err.code : signal.aborted ? 'TIMEOUT' : 'PROVIDER_ERROR',
        error: redactor.redact(clip(err?.message || String(err), 400)),
        details: errorDetails(isCopilotError(err) ? err.details : { detail: err?.message || String(err) }),
        latencyMs: Date.now() - started,
      };
    }
  }

  async function dispose() {
    const waits = [];
    for (const [id, entry] of active) {
      cancel(id);
      if (entry.done) waits.push(entry.done.catch(() => {}));
    }
    for (const p of pending.values()) p.resolve(false);
    await Promise.all(waits);
  }

  return {
    send,
    cancel,
    confirm,
    listConversations,
    getConversation,
    deleteConversation,
    providers,
    modelInfo,
    testProvider,
    dispose,
    get conversationsDir() {
      return store.dir;
    },
  };
}

// Why a provider is not ready, as fields: the provider's own code, and its text only when that text is not a fixed
// sentence of the app (the status check itself failed).
function notReadyDetails(status) {
  return { reason: status.reasonCode, ...(status.reasonCode === 'STATUS_FAILED' && status.reason ? { detail: status.reason } : {}) };
}

// The context is kept with the message for later turns, but not without bound.
function storableContext(context) {
  if (context === undefined || context === null) return undefined;
  const { text, truncated } = fitJson(context, MAX_STORED_CONTEXT_CHARS);
  if (!truncated) return JSON.parse(text);
  try {
    return JSON.parse(text);
  } catch {
    return { _truncated: true, preview: text.slice(0, MAX_STORED_CONTEXT_CHARS) };
  }
}

module.exports = { createAgent };
